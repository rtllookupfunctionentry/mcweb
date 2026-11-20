// PEAK's LightVolume.Runtime (decompiled from the game's DLL) for the web build:
// the editor-only light baker (Unified Ray Tracing, not built for WebGL) is left out there.
using System;
using System.Linq;
using Unity.Collections;
using Unity.Mathematics;
using UnityEngine;
using UnityEngine.Experimental.Rendering;

namespace Peak
{

[Serializable]
public struct CompressableLightMap
{
	private const TextureFormat EditorRgbCompressionFormat = TextureFormat.BC6H;

	private const TextureFormat EditorAlphaCompressionFormat = TextureFormat.BC4;

	private const TextureFormat UncompressedFormat = TextureFormat.RGBAHalf;

	private const TextureFormat AlphaChannelFormat = TextureFormat.R8;

	private const RenderTextureFormat ExpectedRenderTextureFormat = RenderTextureFormat.ARGBHalf;

	[SerializeField]
	[HideInInspector]
	private float hdrDecompressScalar;

	[SerializeField]
	private Texture2D[] rgbMapSlices;

	[SerializeField]
	private Texture2D[] alphaChannelSlices;

	[field: SerializeField]
	public int3 gridRes { get; private set; }

	[field: SerializeField]
	public Vector3 gridOffset { get; private set; }

	[field: SerializeField]
	public Vector3 gridCenter { get; private set; }

	public bool HasCompressedData
	{
		get
		{
			Texture2D[] array = rgbMapSlices;
			if (array != null && array.Length != 0)
			{
				Texture2D[] array2 = alphaChannelSlices;
				if (array2 == null)
				{
					return false;
				}
				return array2.Length != 0;
			}
			return false;
		}
	}

	public Texture3D Uncompressed { get; private set; }

	public static int UncompressedBytesPerPixel => (int)CalculateBytesPerPixel(TextureFormat.RGBAHalf);

	public CompressableLightMap(NativeArray<byte> rawData, RenderTextureFormat format, int3 gridRes, Vector3 gridOffset, Vector3 gridCenter)
	{
		Scale = 1;
		this.gridRes = gridRes;
		this.gridOffset = gridOffset;
		this.gridCenter = gridCenter;
		hdrDecompressScalar = 1f;
		rgbMapSlices = Array.Empty<Texture2D>();
		alphaChannelSlices = Array.Empty<Texture2D>();
		Uncompressed = null;
		Uncompressed = ConstructUncompressedLightMap();
		Uncompressed.SetPixelData(rawData, 0);
		Uncompressed.Apply();
		Shader.SetGlobalTexture("_LightMap", Uncompressed);
	}

	public void CompressAndSerialize()
	{
		rgbMapSlices = new Texture2D[gridRes.z];
		alphaChannelSlices = new Texture2D[gridRes.z];
		int num = gridRes.x * gridRes.y;
		_ = gridRes;
		long num2 = 0L;
		Color[] pixels = Uncompressed.GetPixels(0);
		for (int i = 0; i < gridRes.z; i++)
		{
			int num3 = i * num;
			Color[] subArray = pixels[num3..(num3 + num)];
			Texture2D texture2D = new Texture2D(gridRes.x, gridRes.y, TextureFormat.RGBAHalf, mipChain: false);
			Compress(texture2D, subArray);
			rgbMapSlices[i] = texture2D;
			Texture2D texture2D2 = new Texture2D(gridRes.x, gridRes.y, TextureFormat.R8, mipChain: false);
			Color[] colors = subArray.Select((Color pixel) => new Color(pixel.a, 0f, 0f, 0f)).ToArray();
			Compress(texture2D2, colors);
			alphaChannelSlices[i] = texture2D2;
			num2 += TextureUtil.GetSizeOnDisk(texture2D) + TextureUtil.GetSizeOnDisk(texture2D2);
		}
	}

	private void Compress(Texture2D tex, Color[] colors)
	{
		tex.SetPixels(colors);
		tex.Apply();
		tex.Compress(highQuality: true);
	}

	// MC-Web: in the browser the light volume is kept at half resolution on each
	// axis (1/8 of the memory: map 193's 196x276x612 is 265 MB at full size, plus
	// the CPU copy SamplePosition reads and a 530 MB Color[] while unpacking).
	// Each cell is the mean of its 2x2x2 cells; LightVolume shifts _GridOffset and
	// _RaySpacing to match (Scale).
	[NonSerialized]
	public int Scale;

	private void DecompressHalf()
	{
		bool flag = rgbMapSlices[0].format != TextureFormat.BC6H;
		int gx = gridRes.x, gy = gridRes.y, gz = rgbMapSlices.Length;
		int hx = (gx + 1) / 2, hy = (gy + 1) / 2, hz = (gz + 1) / 2;
		Color[] sum = new Color[hx * hy * hz];
		for (int z = 0; z < gz; z++)
		{
			Color[] rgb = rgbMapSlices[z].GetPixels();
			Color[] alpha = alphaChannelSlices[z].GetPixels();
			int oz = (z >> 1) * hx * hy;
			for (int y = 0; y < gy; y++)
			{
				int row = y * gx, orow = oz + (y >> 1) * hx;
				for (int x = 0; x < gx; x++)
				{
					Color c = rgb[row + x];
					c.a = alpha[row + x].r;
					int o = orow + (x >> 1);
					sum[o].r += c.r; sum[o].g += c.g; sum[o].b += c.b; sum[o].a += c.a;
				}
			}
		}
		float scale = flag ? hdrDecompressScalar : 1f;
		for (int z = 0; z < hz; z++)
			for (int y = 0; y < hy; y++)
				for (int x = 0; x < hx; x++)
				{
					int o = (z * hy + y) * hx + x;
					float n = Math.Min(2, gx - 2 * x) * Math.Min(2, gy - 2 * y) * Math.Min(2, gz - 2 * z);
					Color c = sum[o];
					sum[o] = new Color(c.r * scale / n, c.g * scale / n, c.b * scale / n, c.a / n);
				}
		Uncompressed = new Texture3D(hx, hy, hz, TextureFormat.RGBAHalf, mipChain: false)
		{
			name = "LightVolumeBakeTexture",
			wrapMode = TextureWrapMode.Clamp,
			filterMode = FilterMode.Bilinear
		};
		Uncompressed.SetPixels(sum);
		Uncompressed.Apply(updateMipmaps: false);
		Scale = 2;
	}

	public void Decompress()
	{
		DestroyLastLightMap();
#if UNITY_WEBGL && !UNITY_EDITOR
		DecompressHalf();
		if (Scale == 2) return;
#endif
		Scale = 1;
		bool flag = rgbMapSlices[0].format != TextureFormat.BC6H;
		int num = gridRes.x * gridRes.y;
		Color[] array = new Color[num * gridRes.z];
		for (int i = 0; i < rgbMapSlices.Length; i++)
		{
			Color[] pixels = rgbMapSlices[i].GetPixels();
			Color[] pixels2 = alphaChannelSlices[i].GetPixels();
			for (int j = 0; j < pixels.Length; j++)
			{
				pixels[j].a = pixels2[j].r;
				if (flag)
				{
					pixels[j].r *= hdrDecompressScalar;
					pixels[j].g *= hdrDecompressScalar;
					pixels[j].b *= hdrDecompressScalar;
				}
				array[i * num + j] = pixels[j];
			}
		}
		Uncompressed = ConstructUncompressedLightMap();
		Uncompressed.SetPixels(array);
		Uncompressed.Apply();
	}

	public void DumpUncompressedLightmap()
	{
		DestroyLastLightMap();
	}

	private Texture3D ConstructUncompressedLightMap()
	{
		return new Texture3D(gridRes.x, gridRes.y, gridRes.z, TextureFormat.RGBAHalf, mipChain: false)
		{
			name = "LightVolumeBakeTexture",
			wrapMode = TextureWrapMode.Clamp,
			filterMode = FilterMode.Bilinear
		};
	}

	private static uint CalculateBytesPerPixel(TextureFormat textureFormat)
	{
		GraphicsFormat graphicsFormat = GraphicsFormatUtility.GetGraphicsFormat(textureFormat, isSRGB: false);
		uint blockSize = GraphicsFormatUtility.GetBlockSize(graphicsFormat);
		uint blockWidth = GraphicsFormatUtility.GetBlockWidth(graphicsFormat);
		uint blockHeight = GraphicsFormatUtility.GetBlockHeight(graphicsFormat);
		if (blockWidth > 1 || blockHeight > 1)
		{
			return blockSize / (blockWidth * blockHeight);
		}
		return blockSize;
	}

	private void DestroyLastLightMap()
	{
		if (Uncompressed != null)
		{
			UnityEngine.Object.DestroyImmediate(Uncompressed);
		}
		Texture globalTexture = Shader.GetGlobalTexture("_LightMap");
		if ((bool)globalTexture)
		{
			Debug.Log("Old texture set as global lightmap, destroying that as well.");
			UnityEngine.Object.DestroyImmediate(globalTexture);
		}
		Shader.SetGlobalTexture("_LightMap", null);
	}

	internal void Clear()
	{
		rgbMapSlices = null;
		alphaChannelSlices = null;
	}
}
}
