using System;
using System.Collections.Generic;
using UnityEngine;

namespace UnityEngine.PostProcessing
{
	// Browser build: the original stack (bloom, AA, blur, grading) is replaced by one
	// pass (MCWebGrade.shader) that applies the profile's colour grading through a 32^3
	// LUT baked on the CPU, and dithers. The camera draws into 4x MSAA for smooth edges
	// (set here, not in the project, so the browser canvas itself isn't multisampled).
	// The grading maths follows Post Processing v1 (exposure, ACEScc contrast/saturation,
	// tonemap).
	//
	// The game has three cameras. The level editor's screenshot camera drew the whole map
	// every frame under the main camera, which paints over it; it is now only drawn when
	// ScreenshotHandler renders it by hand. The pause camera (clears depth only) drew its
	// closed menus every frame and graded the whole picture a second time; it now runs
	// only while one of its menus is open or moving, and meanwhile the main camera's LUT
	// carries both gradings, so the picture is the same with one pass instead of three.
	[RequireComponent(typeof(Camera))]
	[DisallowMultipleComponent]
	public class PostProcessingBehaviour : MonoBehaviour
	{
		public PostProcessingProfile profile;

		public Func<Vector2, Matrix4x4> jitteredMatrixFunc;

		private const int Size = 32;

		private const float MenuLinger = 0.1f;

		private static readonly Dictionary<(PostProcessingProfile, PostProcessingProfile), Texture2D> luts = new Dictionary<(PostProcessingProfile, PostProcessingProfile), Texture2D>();

		private static Material material;

		private static PostProcessingBehaviour overlay;

		private static readonly int LutId = Shader.PropertyToID("_Lut");

		private static readonly int ParamsId = Shader.PropertyToID("_LutParams");

		private Camera cam;

		private CodeStateAnimation[] menus;

		private float closedFor;

		private void OnEnable()
		{
			cam = GetComponent<Camera>();
			cam.allowHDR = false;
			cam.allowMSAA = false;
			cam.depthTextureMode = DepthTextureMode.None;
			if (name == "ScreenshotCamera")
			{
				cam.enabled = false;
			}
			else if (cam.clearFlags == CameraClearFlags.Depth)
			{
				overlay = this;
			}
			if (material == null)
			{
				Shader shader = Resources.Load<Shader>("MCWebGrade");
				if (shader != null && shader.isSupported)
				{
					material = new Material(shader);
					material.hideFlags = HideFlags.DontSave;
				}
			}
		}

		private void OnDisable()
		{
			if (overlay == this)
			{
				overlay = null;
				cam.enabled = true;
			}
		}

		private void Start()
		{
			if (overlay != this)
			{
				return;
			}
			List<CodeStateAnimation> list = new List<CodeStateAnimation>();
			foreach (CodeStateAnimation menu in FindObjectsOfType<CodeStateAnimation>())
			{
				if ((cam.cullingMask & (1 << menu.gameObject.layer)) != 0)
				{
					list.Add(menu);
				}
			}
			menus = list.ToArray();
		}

		private void LateUpdate()
		{
			if (menus == null)
			{
				return;
			}
			bool open = false;
			for (int i = 0; i < menus.Length; i++)
			{
				if (menus[i] != null && (!menus[i].state1 || menus[i].isAnimating))
				{
					open = true;
					break;
				}
			}
			closedFor = open ? 0f : closedFor + Time.unscaledDeltaTime;
			bool on = closedFor < MenuLinger;
			if (cam.enabled != on)
			{
				cam.enabled = on;
			}
		}

		private void OnRenderImage(RenderTexture source, RenderTexture destination)
		{
			PostProcessingProfile then = (overlay != null && overlay != this && !overlay.cam.enabled) ? Graded(overlay.profile) : null;
			Texture2D lut = (material != null) ? Lut(Graded(profile), then) : null;
			if (lut == null)
			{
				Graphics.Blit(source, destination);
				return;
			}
			material.SetTexture(LutId, lut);
			material.SetVector(ParamsId, new Vector4(1f / (Size * Size), 1f / Size, Size - 1, 0f));
			Graphics.Blit(source, destination, material);
		}

		private static PostProcessingProfile Graded(PostProcessingProfile p)
		{
			return (p != null && p.colorGrading.enabled) ? p : null;
		}

		private static Texture2D Lut(PostProcessingProfile first, PostProcessingProfile then)
		{
			if (first == null)
			{
				first = then;
				then = null;
			}
			if (first == null)
			{
				return null;
			}
			Texture2D value;
			if (luts.TryGetValue((first, then), out value) && value != null)
			{
				return value;
			}
			value = Bake(new Grade(first.colorGrading.settings), (then != null) ? new Grade(then.colorGrading.settings) : (Grade?)null);
			luts[(first, then)] = value;
			return value;
		}

		private static Texture2D Bake(Grade first, Grade? then)
		{
			Color32[] pixels = new Color32[Size * Size * Size];
			for (int b = 0; b < Size; b++)
			{
				for (int g = 0; g < Size; g++)
				{
					for (int r = 0; r < Size; r++)
					{
						Vector3 c = first.Apply(new Vector3(r, g, b) / (Size - 1));
						if (then.HasValue)
						{
							c = then.Value.Apply(c);
						}
						pixels[b * Size + g * Size * Size + r] = new Color32(Byte(c.x), Byte(c.y), Byte(c.z), byte.MaxValue);
					}
				}
			}
			Texture2D texture = new Texture2D(Size * Size, Size, TextureFormat.RGBA32, false, true);
			texture.name = "MCWebGradeLut";
			texture.hideFlags = HideFlags.DontSave;
			texture.wrapMode = TextureWrapMode.Clamp;
			texture.filterMode = FilterMode.Bilinear;
			texture.anisoLevel = 0;
			texture.SetPixels32(pixels);
			texture.Apply(false, true);
			return texture;
		}

		private static byte Byte(float gamma)
		{
			return (byte)Mathf.RoundToInt(gamma * 255f);
		}

		// One profile's grading, gamma colour in, gamma colour (0-1) out.
		private struct Grade
		{
			private float exposure;

			private float contrast;

			private float saturation;

			private ColorGradingModel.Tonemapper tonemapper;

			private float nb;

			private float nc;

			private float nd;

			private float whiteScale;

			private float whiteClip;

			public Grade(ColorGradingModel.Settings s)
			{
				exposure = Mathf.Pow(2f, s.basic.postExposure);
				contrast = s.basic.contrast;
				saturation = s.basic.saturation;
				ColorGradingModel.TonemappingSettings t = s.tonemapping;
				tonemapper = t.tonemapper;
				float inBlack = t.neutralBlackIn * 20f + 1f;
				float outBlack = t.neutralBlackOut * 10f + 1f;
				float inWhite = t.neutralWhiteIn / 20f;
				float outWhite = 1f - t.neutralWhiteOut / 20f;
				float blackRatio = inBlack / outBlack;
				float whiteRatio = inWhite / outWhite;
				nb = Mathf.Max(0f, Mathf.LerpUnclamped(0.57f, 0.37f, blackRatio));
				nc = Mathf.LerpUnclamped(0.01f, 0.24f, whiteRatio);
				nd = Mathf.Max(0f, Mathf.LerpUnclamped(0.02f, 0.2f, blackRatio));
				whiteScale = 1f / Neutral(t.neutralWhiteLevel, nb, nc, nd);
				whiteClip = t.neutralWhiteClip / 10f;
			}

			public Vector3 Apply(Vector3 gamma)
			{
				Vector3 c = new Vector3(Mathf.GammaToLinearSpace(gamma.x), Mathf.GammaToLinearSpace(gamma.y), Mathf.GammaToLinearSpace(gamma.z)) * exposure;
				// ACES2065-1 -> ACEScc, contrast and saturation in log space, back to linear sRGB
				Vector3 aces = Mul(c, 0.439701f, 0.382978f, 0.177335f, 0.0897923f, 0.813423f, 0.0967616f, 0.017544f, 0.111544f, 0.870704f);
				Vector3 cc = new Vector3(ToCc(aces.x), ToCc(aces.y), ToCc(aces.z));
				float luma = cc.x * 0.272229f + cc.y * 0.674082f + cc.z * 0.0536895f;
				cc = new Vector3(luma, luma, luma) + saturation * (cc - new Vector3(luma, luma, luma));
				cc = (cc - new Vector3(0.4135884f, 0.4135884f, 0.4135884f)) * contrast + new Vector3(0.4135884f, 0.4135884f, 0.4135884f);
				aces = new Vector3(FromCc(cc.x), FromCc(cc.y), FromCc(cc.z));
				Vector3 cg = Mul(aces, 1.4514393f, -0.23651075f, -0.21492857f, -0.07655377f, 1.1762297f, -0.09967593f, 0.00831615f, -0.00603245f, 0.9977163f);
				c = Mul(cg, 1.70505f, -0.62179f, -0.08326f, -0.13026f, 1.1408f, -0.01055f, -0.024f, -0.12897f, 1.15297f);
				c = Vector3.Max(c, Vector3.zero);
				if (tonemapper == ColorGradingModel.Tonemapper.Neutral)
				{
					c.x = Neutral(c.x * whiteScale, nb, nc, nd) * whiteScale / whiteClip;
					c.y = Neutral(c.y * whiteScale, nb, nc, nd) * whiteScale / whiteClip;
					c.z = Neutral(c.z * whiteScale, nb, nc, nd) * whiteScale / whiteClip;
				}
				else if (tonemapper == ColorGradingModel.Tonemapper.ACES)
				{
					c.x = Aces(c.x);
					c.y = Aces(c.y);
					c.z = Aces(c.z);
				}
				return new Vector3(ToGamma(c.x), ToGamma(c.y), ToGamma(c.z));
			}

			private static float ToGamma(float linear)
			{
				return Mathf.Clamp01(Mathf.LinearToGammaSpace(Mathf.Clamp01(linear)));
			}
		}

		private static Vector3 Mul(Vector3 v, float m00, float m01, float m02, float m10, float m11, float m12, float m20, float m21, float m22)
		{
			return new Vector3(m00 * v.x + m01 * v.y + m02 * v.z, m10 * v.x + m11 * v.y + m12 * v.z, m20 * v.x + m21 * v.y + m22 * v.z);
		}

		private static float ToCc(float x)
		{
			if (x <= 0f)
			{
				return -0.35828683f;
			}
			if (x < 3.0517578E-05f)
			{
				return (Mathf.Log(1.5258789E-05f + x * 0.5f, 2f) + 9.72f) / 17.52f;
			}
			return (Mathf.Log(x, 2f) + 9.72f) / 17.52f;
		}

		private static float FromCc(float x)
		{
			if (x < -0.3013699f)
			{
				return (Mathf.Pow(2f, x * 17.52f - 9.72f) - 1.5258789E-05f) * 2f;
			}
			return Mathf.Min(Mathf.Pow(2f, x * 17.52f - 9.72f), 65504f);
		}

		private static float Neutral(float x, float b, float c, float d)
		{
			return (x * (0.2f * x + c * b) + d * 0.02f) / (x * (0.2f * x + b) + d * 0.3f) - 0.0666667f;
		}

		private static float Aces(float x)
		{
			return (x * (2.51f * x + 0.03f)) / (x * (2.43f * x + 0.59f) + 0.14f);
		}
	}
}
