// PEAK's LightVolume.Runtime (decompiled from the game's DLL) for the web build:
// the editor-only light baker (Unified Ray Tracing, not built for WebGL) is left out there.
using System;
using System.Collections.Generic;
using System.Linq;
using Peak;
using Unity.Collections;
using Unity.Mathematics;
using UnityEngine;
using UnityEngine.Profiling;
using UnityEngine.Rendering;
#if !UNITY_WEBGL
using UnityEngine.Rendering.UnifiedRayTracing;
#endif
using UnityEngine.SceneManagement;

[ExecuteInEditMode]
public class LightVolume : MonoBehaviour
{
	private struct GpuLight
	{
		public Vector3 Position;

		public float ConeSize;

		public Vector3 Direction;

		public float Radius;

		public Vector3 Color;

		public float Falloff;

		public float ConeFalloff;
	}

	public bool showVolumeGizmos = true;

	public float brightness = 1f;

	public float ambienceStrength = 1f;

	public float ambienceMin = 0.05f;

	public Color skyColor = Color.white;

	public FilterMode filterModeRT = FilterMode.Bilinear;

	public TextureFormat textureFormat = TextureFormat.RGBAHalf;

	public int rayCount = 128;

	public float raySpacing = 1.5f;

	[Tooltip("Renderers matching this mask will be used for light tracing, colliders not matching will be ignored")]
	public LayerMask occluderMask = -1;

	[Tooltip("Radius (in texels) for how much to box blur the output texture")]
	public int blurRadius;

	public uint3 gridRes;

	public Vector3 gridOffset;

	public Vector3 gridCenter;

	public GameObject sceneParent;

	public ComputeShader computeShader;

	public RayTracingShader rayTracingShaderHardware;

	public ComputeShader rayTracingShaderCompute;

#if !UNITY_WEBGL
	private static IRayTracingShader rayTracingShader;
#endif

	public CompressableLightMap lightMapData;

	private static bool isAutomatedBake;

	private Awaitable _runner;

	private static GraphicsFence? bakeFence;

	private static Action disposeAction;

	private static AssetBundle assetBundle;

	private List<MeshFilter> UnreadableMeshes = new List<MeshFilter>();

	private List<MeshFilter> NoVertexAttributeMeshes = new List<MeshFilter>();

	internal static LightVolume instance;

	private bool Running
	{
		get
		{
			if (_runner == null)
			{
				return false;
			}
			if (!_runner.GetAwaiter().IsCompleted)
			{
				return true;
			}
			_runner = null;
			return false;
		}
	}

	private void SetShaderVars()
	{
		Shader.SetGlobalFloat("_Brightness", brightness);
		Shader.SetGlobalFloat("_AmbienceStrength", ambienceStrength);
		Shader.SetGlobalFloat("_AmbienceMin", ambienceMin);
		Shader.SetGlobalVector("_GridRes", new Vector4(gridRes.x, gridRes.y, gridRes.z));
		Shader.SetGlobalFloat("_RaySpacing", Spacing);
		Shader.SetGlobalVector("_GridOffset", gridOffset);
	}

	// MC-Web: the spacing of the cells as loaded (CompressableLightMap.Scale: the
	// browser keeps a half-resolution volume, cells twice as far apart).
	[NonSerialized]
	private float m_spacing;

	private float Spacing => (m_spacing > 0f) ? m_spacing : raySpacing;

	private void LoadLightMapData()
	{
		if (lightMapData.HasCompressedData)
		{
			lightMapData.Decompress();
			gridRes = (uint3)lightMapData.gridRes;
			gridOffset = lightMapData.gridOffset;
			gridCenter = lightMapData.gridCenter;
			m_spacing = raySpacing;
			if (lightMapData.Scale == 2)
			{
				// Cell j is the mean of cells 2j and 2j+1: its centre is half a cell past cell 2j's.
				gridRes = (gridRes + 1u) / 2u;
				gridOffset += Vector3.one * (0.5f * raySpacing);
				m_spacing = raySpacing * 2f;
			}
		}
		else if (lightMapData.Uncompressed == null)
		{
			Debug.LogWarning("No lightmap data to load!");
			return;
		}
		Shader.SetGlobalTexture("_LightMap", lightMapData.Uncompressed);
	}

	private void DumpUncompressedData()
	{
		Shader.SetGlobalTexture("_LightMap", null);
		lightMapData.DumpUncompressedLightmap();
	}

	private void OnDrawGizmosSelected()
	{
		if (showVolumeGizmos)
		{
			Vector3 vector = (float3)gridRes * raySpacing;
			Gizmos.color = Color.black;
			Gizmos.DrawWireCube(gridOffset + vector * 0.5f - Vector3.one * 0.25f, vector);
			Gizmos.color = Color.white;
			Gizmos.DrawWireCube(gridOffset + vector * 0.5f + Vector3.one * 0.25f, vector);
		}
	}

	private void Awake()
	{
	}

	private void OnEnable()
	{
		instance = this;
		// (MC-Web: not in batch mode: a build loading the scene doesn't need the
		// volume unpacked, ~800 MB for map 193.)
		if (!Application.isPlaying && !Application.isBatchMode && lightMapData.HasCompressedData)
		{
			LoadLightMapData();
		}
	}

	private void OnDisable()
	{
		Dispose();
	}

	private void Start()
	{
		if (lightMapData.HasCompressedData)
		{
			LoadLightMapData();
			SetShaderVars();
		}
	}

	public static async void BakeAll()
	{
		if (TryGetInstance(out var lightVolume))
		{
			lightVolume.SetSize();
			await lightVolume.Bake();
		}
	}

	public void BakeButton(bool skipCompression = true)
	{
		SetSize();
		_runner = Bake(skipCompression);
		_runner.GetAwaiter().OnCompleted(delegate
		{
			try
			{
				Awaitable.Awaiter awaiter = _runner.GetAwaiter();
				_runner = null;
				awaiter.GetResult();
			}
			catch (Exception exception)
			{
				Debug.LogException(exception);
			}
		});
	}

	public async Awaitable Bake(bool skipCompression = false)
	{
		Dispose();
#if UNITY_WEBGL
		await Awaitable.NextFrameAsync();
#else
		RayTracingResources rayTracingResources = new RayTracingResources();
		rayTracingResources.LoadFromRenderPipelineResources();
		RayTracingBackend rayTracingBackend = ((!RayTracingContext.IsBackendSupported(RayTracingBackend.Hardware)) ? RayTracingBackend.Compute : RayTracingBackend.Hardware);
		Debug.Log($"Baking light volume with backend {rayTracingBackend} for {SystemInfo.graphicsDeviceType}", this);
		RayTracingContext context = new RayTracingContext(rayTracingBackend, rayTracingResources);
		rayTracingShader = context.CreateRayTracingShader((rayTracingBackend == RayTracingBackend.Hardware) ? ((UnityEngine.Object)rayTracingShaderHardware) : ((UnityEngine.Object)rayTracingShaderCompute));
		RenderTexture rawRT = Create3DTexture(FilterMode.Bilinear, RenderTextureFormat.ARGBHalf, (int3)gridRes);
		await RunBake(context, rawRT);
		RenderTexture toDestroy;
		RenderTexture lightMapRT = RunBlur(rawRT, out toDestroy);
		lightMapRT.name = "LightVolumeRenderTexture";
		SetShaderVars();
		await SaveTex(lightMapRT, skipCompression);
		UnityEngine.Object.DestroyImmediate(lightMapRT);
		if (toDestroy != null)
		{
			UnityEngine.Object.DestroyImmediate(toDestroy);
		}
		LoadLightMapData();
		Dispose();
		context.Dispose();
#endif
	}

	public void SetSize()
	{
		lightMapData.Clear();
		Bounds totalBounds = GetTotalBounds();
		gridOffset = totalBounds.min;
		gridCenter = totalBounds.center;
		gridRes = new uint3(CeilToMultiple(totalBounds.size.x / raySpacing, 4), CeilToMultiple(totalBounds.size.y / raySpacing, 4), CeilToMultiple(totalBounds.size.z / raySpacing, 4));
	}

	private void EncapsulateAndCheck(ref Bounds bounds, Renderer newRenderer)
	{
		string text = ((newRenderer.transform.parent != null) ? newRenderer.transform.parent.name : "");
		if (!(text == "WaterMesh") && !(text == "Water"))
		{
			Bounds bounds2 = bounds;
			bounds2.Encapsulate(newRenderer.bounds);
			float num = 2048f * raySpacing;
			if (bounds2.size.x > num || bounds2.size.y > num || bounds2.size.z > num)
			{
				Debug.LogWarning("Cannot include " + newRenderer.name + " in bounds because it would go over max size", newRenderer);
			}
			else
			{
				bounds = bounds2;
			}
		}
	}

	private Bounds GetTotalBounds()
	{
		Bounds bounds = default(Bounds);
		bounds.SetMinMax(Vector3.positiveInfinity, Vector3.negativeInfinity);
		IterateRenderers(delegate(MeshRenderer meshRenderer)
		{
			EncapsulateAndCheck(ref bounds, meshRenderer);
		});
		return bounds;
	}

#if !UNITY_WEBGL
	private async Awaitable RunBake(RayTracingContext context, RenderTexture target)
	{
		ComputeBuffer lightBuffer;
		int lightCount = BuildLights(out lightBuffer);
		GraphicsBuffer buildScratchBuffer;
		IRayTracingAccelStruct meshes = BuildMeshes(context, lightCount, out buildScratchBuffer);
		uint num = gridRes.x * gridRes.y;
		ulong traceScratchBufferRequiredSizeInBytes = rayTracingShader.GetTraceScratchBufferRequiredSizeInBytes(gridRes.x, gridRes.y, 1u);
		uint sliceInterval = ((traceScratchBufferRequiredSizeInBytes != 0L) ? math.min(3000000 / num, (uint)(int.MaxValue / traceScratchBufferRequiredSizeInBytes)) : gridRes.z);
		GraphicsBuffer traceScratchBuffer = RayTracingHelper.CreateScratchBufferForTrace(rayTracingShader, gridRes.x, gridRes.y, sliceInterval);
		if (traceScratchBuffer != null)
		{
			disposeAction = (Action)Delegate.Combine(disposeAction, new Action(traceScratchBuffer.Dispose));
		}
		if (sliceInterval == 0)
		{
			throw new Exception("Light volume slice size is greater than 2147483648");
		}
		uint remainingSliceCount = gridRes.z;
		while (true)
		{
			CommandBuffer commandBuffer = new CommandBuffer();
			rayTracingShader.SetIntParam(commandBuffer, Shader.PropertyToID("subdivisionOffset"), (int)(gridRes.z - remainingSliceCount));
			rayTracingShader.SetTextureParam(commandBuffer, Shader.PropertyToID("lightMap"), target);
			rayTracingShader.SetFloatParam(commandBuffer, Shader.PropertyToID("texelSize"), raySpacing);
			rayTracingShader.SetVectorParam(commandBuffer, Shader.PropertyToID("originOffset"), gridOffset);
			rayTracingShader.SetVectorParam(commandBuffer, Shader.PropertyToID("skyColor"), skyColor);
			rayTracingShader.SetIntParam(commandBuffer, Shader.PropertyToID("rayCount"), rayCount);
			meshes.Build(commandBuffer, buildScratchBuffer);
			rayTracingShader.SetAccelerationStructure(commandBuffer, "_AccelStruct", meshes);
			rayTracingShader.SetBufferParam(commandBuffer, Shader.PropertyToID("lightBuffer"), lightBuffer);
			rayTracingShader.SetIntParam(commandBuffer, Shader.PropertyToID("lightBufferLength"), lightCount);
			for (int i = 0; i < lightCount + 1; i++)
			{
				rayTracingShader.SetIntParam(commandBuffer, Shader.PropertyToID("doLightIndex"), i);
				rayTracingShader.Dispatch(commandBuffer, traceScratchBuffer, gridRes.x, gridRes.y, math.min(remainingSliceCount, sliceInterval));
			}
			Debug.Log($"Dispatching {math.min(remainingSliceCount, sliceInterval)} slices for {lightCount} lights at offset {(int)(gridRes.z - remainingSliceCount)}");
			Graphics.ExecuteCommandBuffer(commandBuffer);
			disposeAction = (Action)Delegate.Combine(disposeAction, new Action(commandBuffer.Dispose));
			if (remainingSliceCount <= sliceInterval)
			{
				break;
			}
			remainingSliceCount -= sliceInterval;
			if (Application.isPlaying)
			{
				await Awaitable.EndOfFrameAsync();
			}
			else
			{
				await Awaitable.WaitForSecondsAsync(1f / 30f);
			}
			Debug.Log($"Adding {remainingSliceCount} more slices");
		}
		Debug.Log("Bake has been dispatched!");
	}

#endif

	private static RenderTexture Create3DTexture(FilterMode filterMode, RenderTextureFormat format, int3 resolution)
	{
		RenderTexture obj = new RenderTexture(resolution.x, resolution.y, 0)
		{
			enableRandomWrite = true,
			format = format,
			dimension = TextureDimension.Tex3D,
			volumeDepth = resolution.z,
			wrapMode = TextureWrapMode.Clamp,
			filterMode = filterMode,
			hideFlags = HideFlags.DontSave
		};
		if (!obj.Create())
		{
			throw new Exception("Failed to create texture");
		}
		return obj;
	}

	private int BuildLights(out ComputeBuffer lightBuffer)
	{
		List<GpuLight> lights = new List<GpuLight>();
		IterateComponents((BakedVolumeLight light) => light.enabled, delegate(BakedVolumeLight light)
		{
			Vector3 vector = new Vector3(light.color.r, light.color.g, light.color.b);
			float coneSize = light.mode switch
			{
				BakedVolumeLight.LightModes.Spot => light.coneSize * (MathF.PI / 180f), 
				BakedVolumeLight.LightModes.Point => 0f, 
				_ => throw new Exception(), 
			};
			lights.Add(new GpuLight
			{
				Position = light.transform.position,
				ConeSize = coneSize,
				Direction = light.transform.forward,
				Radius = light.radius,
				Color = vector * light.intensity,
				Falloff = light.falloff,
				ConeFalloff = light.coneFalloff
			});
		});
		int count = lights.Count;
		if (count == 0)
		{
			lights.Add(default(GpuLight));
		}
		lightBuffer = new ComputeBuffer(lights.Count, 52);
		lightBuffer.SetData(lights);
		disposeAction = (Action)Delegate.Combine(disposeAction, new Action(lightBuffer.Dispose));
		return count;
	}

#if !UNITY_WEBGL
	private IRayTracingAccelStruct BuildMeshes(RayTracingContext context, int lightCountForDebug, out GraphicsBuffer buildScratchBuffer)
	{
		UnreadableMeshes.Clear();
		NoVertexAttributeMeshes.Clear();
		AccelerationStructureOptions options = new AccelerationStructureOptions
		{
			buildFlags = BuildFlags.MinimizeMemory
		};
		IRayTracingAccelStruct meshes = context.CreateAccelerationStructure(options);
		int numMesh = 0;
		uint numIndicies = 0u;
		int numVerticies = 0;
		List<MeshInstanceDesc> allInstanceDescriptions = new List<MeshInstanceDesc>();
		int numUnreadableMeshes = 0;
		int numFailedArgCheck = 0;
		IterateRenderers(delegate(MeshRenderer renderer)
		{
			MeshFilter component = renderer.GetComponent<MeshFilter>();
			Mesh sharedMesh = component.sharedMesh;
			if (!(sharedMesh == null))
			{
				if (!sharedMesh.isReadable)
				{
					if (!isAutomatedBake)
					{
						UnreadableMeshes.Add(component);
					}
					numUnreadableMeshes++;
				}
				else
				{
					numMesh++;
					numVerticies += sharedMesh.vertexCount;
					int subMeshCount = sharedMesh.subMeshCount;
					allInstanceDescriptions.Clear();
					for (int i = 0; i < subMeshCount; i++)
					{
						numIndicies += sharedMesh.GetIndexCount(i);
						MeshInstanceDesc item = new MeshInstanceDesc(sharedMesh, i)
						{
							localToWorldMatrix = renderer.transform.localToWorldMatrix
						};
						if (!item.mesh.HasVertexAttribute(VertexAttribute.Position))
						{
							numFailedArgCheck++;
							if (!isAutomatedBake)
							{
								NoVertexAttributeMeshes.Add(component);
							}
							break;
						}
						allInstanceDescriptions.Add(item);
					}
					if (allInstanceDescriptions.Count == subMeshCount)
					{
						foreach (MeshInstanceDesc item2 in allInstanceDescriptions)
						{
							meshes.AddInstance(item2);
						}
					}
				}
			}
		});
		buildScratchBuffer = RayTracingHelper.CreateScratchBufferForBuild(meshes);
		if (buildScratchBuffer != null)
		{
			disposeAction = (Action)Delegate.Combine(disposeAction, new Action(buildScratchBuffer.Dispose));
		}
		Debug.Log($"Light Volume Baker found: {lightCountForDebug} lights, {numMesh} meshes, {numIndicies} indices, {numVerticies} vertices. \n" + $"We skipped {numUnreadableMeshes} unreadable meshes and {numFailedArgCheck} for not having a vertex attribute");
		disposeAction = (Action)Delegate.Combine(disposeAction, new Action(meshes.Dispose));
		return meshes;
	}

#endif

	private RenderTexture RunBlur(RenderTexture inputTex, out RenderTexture toDestroy)
	{
		toDestroy = null;
		if (blurRadius <= 0)
		{
			return inputTex;
		}
		computeShader.SetInt("blurRadius", blurRadius);
		int3 resolution = new int3(inputTex.width, inputTex.height, inputTex.volumeDepth);
		RenderTexture renderTexture = Create3DTexture(inputTex.filterMode, inputTex.format, resolution);
		for (int i = 0; i < 3; i++)
		{
			computeShader.SetTexture(1, "blurInputLightMap", inputTex);
			computeShader.SetTexture(1, "lightMap", renderTexture);
			computeShader.SetInt("blurAxis", i);
			uint num = 4u;
			uint num2 = 4u;
			uint num3 = 4u;
			long num4 = (resolution.x + num - 1) / num;
			long num5 = (resolution.y + num2 - 1) / num2;
			long num6 = (resolution.z + num3 - 1) / num3;
			computeShader.Dispatch(1, (int)num4, (int)num5, (int)num6);
			RenderTexture renderTexture2 = inputTex;
			RenderTexture renderTexture3 = renderTexture;
			renderTexture = renderTexture2;
			inputTex = renderTexture3;
		}
		toDestroy = renderTexture;
		Debug.Log("Blur Pass Complete!");
		return inputTex;
	}

	private async Awaitable GetPixelsAsync(RenderTexture renderTexture, NativeArray<byte> pixels)
	{
		AsyncGPUReadbackRequest downloadedData = AsyncGPUReadback.Request(renderTexture);
		downloadedData.forcePlayerLoopUpdate = true;
		Debug.Log("Downloading Light Volume Data from GPU asynchronously (wave the mouse around if you're in Editor or this will never finish)");
		if (!Application.isPlaying)
		{
			downloadedData.WaitForCompletion();
		}
		while (!downloadedData.done)
		{
			if (Application.isPlaying)
			{
				await Awaitable.EndOfFrameAsync();
			}
			else
			{
				await Awaitable.WaitForSecondsAsync(1f / 30f);
			}
		}
		if (downloadedData.hasError)
		{
			Debug.LogError("Downloading data had an error");
			return;
		}
		Debug.Log("GPU LightVolume downloaded. Copying read back data into pixel array!");
		for (int i = 0; i < downloadedData.layerCount; i++)
		{
			NativeArray<byte>.Copy(downloadedData.GetData<byte>(i), 0, pixels, i * downloadedData.layerDataSize, downloadedData.layerDataSize);
		}
	}

	private async Awaitable SaveTex(RenderTexture renderTexture, bool skipCompression)
	{
		int uncompressedBytesPerPixel = CompressableLightMap.UncompressedBytesPerPixel;
		int length = renderTexture.width * renderTexture.height * renderTexture.volumeDepth * uncompressedBytesPerPixel;
		NativeArray<byte> rawData = new NativeArray<byte>(length, Allocator.Persistent);
		if (SystemInfo.supportsAsyncGPUReadback)
		{
			await GetPixelsAsync(renderTexture, rawData);
		}
		else
		{
			AsyncGPUReadback.RequestIntoNativeArray(ref rawData, renderTexture).WaitForCompletion();
		}
		lightMapData = new CompressableLightMap(rawData, renderTexture.format, (int3)gridRes, gridOffset, gridCenter);
		rawData.Dispose();
		if (skipCompression)
		{
			Debug.Log("Memory footprint of lightmap is " + $"{Profiler.GetRuntimeMemorySizeLong(lightMapData.Uncompressed) / 1000000}MB");
			return;
		}
		Debug.Log("Compressing lightmap. This could take a while...");
		if (!isAutomatedBake)
		{
			await Awaitable.WaitForSecondsAsync(0.1f);
		}
		lightMapData.CompressAndSerialize();
	}

	private void Dispose()
	{
		disposeAction?.Invoke();
		disposeAction = null;
	}

	private async Awaitable WaitForFence()
	{
		if (!bakeFence.HasValue)
		{
			Debug.Log("No fence to wait for. Returning");
			return;
		}
		Debug.Log("Starting fence wait.");
		while (true)
		{
			GraphicsFence? graphicsFence = bakeFence;
			if (!graphicsFence.HasValue || graphicsFence.GetValueOrDefault().passed)
			{
				break;
			}
			if (Application.isPlaying)
			{
				await Awaitable.EndOfFrameAsync();
			}
			else
			{
				await Awaitable.WaitForSecondsAsync(0.1f);
			}
		}
		Debug.Log("Finished waiting for fence. Returning.");
		bakeFence = null;
	}

	private static uint CeilToMultiple(float value, int roundTo)
	{
		float num = math.ceil(value);
		float num2 = num % (float)roundTo;
		return (uint)(num + (float)roundTo - num2);
	}

	private bool CheckRendererValid(MeshRenderer meshRenderer)
	{
		if (!meshRenderer.enabled || ((1 << meshRenderer.gameObject.layer) & occluderMask.value) == 0 || meshRenderer.CompareTag("DoNotBake"))
		{
			return false;
		}
		if (!meshRenderer.transform.parent || !meshRenderer.transform.parent.TryGetComponent<LODGroup>(out var component))
		{
			return true;
		}
		LOD[] lODs = component.GetLODs();
		return ((lODs.Length <= 1) ? lODs.FirstOrDefault().renderers?.FirstOrDefault() : lODs[1].renderers?.FirstOrDefault()) == meshRenderer;
	}

	private void IterateComponents<T>(Func<T, bool> isValid, Action<T> action) where T : Component
	{
		if (sceneParent != null)
		{
			IterateChildren(sceneParent);
			return;
		}
		GameObject[] rootGameObjects = SceneManager.GetActiveScene().GetRootGameObjects();
		for (int i = 0; i < rootGameObjects.Length; i++)
		{
			IterateChildren(rootGameObjects[i]);
		}
		void IterateChildren(GameObject parent)
		{
			T[] componentsInChildren = parent.GetComponentsInChildren<T>();
			foreach (T val in componentsInChildren)
			{
				Func<T, bool> func = isValid;
				if (func == null || func(val))
				{
					action(val);
				}
			}
		}
	}

	private void IterateRenderers(Action<MeshRenderer> action)
	{
		IterateComponents(CheckRendererValid, action);
	}

	public static LightVolume Instance()
	{
		if (instance == null)
		{
			instance = UnityEngine.Object.FindAnyObjectByType<LightVolume>();
		}
		return instance;
	}

	public static bool TryGetInstance(out LightVolume lightVolume)
	{
		if (instance == null)
		{
			instance = UnityEngine.Object.FindAnyObjectByType<LightVolume>();
		}
		lightVolume = instance;
		return lightVolume != null;
	}

	public Vector3 WorldPosToLightmapCoords(Vector3 worldPos)
	{
		return (worldPos - gridOffset) / Spacing + 0.5f * Vector3.one;
	}

	public int LightMapCoordsToDataIndex(Vector3 lightMapCoords)
	{
		return (int)lightMapCoords.x + (int)gridRes.x * ((int)lightMapCoords.y + (int)gridRes.y * (int)lightMapCoords.z);
	}

	public Color SamplePosition(Vector3 worldPos, bool printDebug = false)
	{
		Vector3 vector = WorldPosToLightmapCoords(worldPos);
		return lightMapData.Uncompressed.GetPixel((int)vector.x, (int)vector.y, (int)vector.z);
	}

	internal Vector3 OldPositionToMap(Vector3 worldPos)
	{
		worldPos -= gridCenter;
		worldPos += (Vector3)(raySpacing * (float3)gridRes * 0.5f);
		worldPos /= raySpacing;
		return worldPos;
	}

	public float SamplePositionAlpha(Vector3 worldPos, bool printDebug = false)
	{
		return SamplePosition(worldPos, printDebug).a;
	}
}
