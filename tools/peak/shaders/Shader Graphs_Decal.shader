// Shader Graphs/Decal: translated from PEAK's D3D11 programs (Shader Graph Decal, URP DecalRendererFeature;
// used by ShadowDecal.mat). Base colour/alpha from Base_Map, normal from Normal_Map with normal alpha
// Base_Map.a * Normal_Blend; affects albedo + normal (normal blend on), not MAOS or emission.
// The vertex/fragment structure follows URP's ShaderPassDecal.hlsl / DecalPass.template.
//
// Differences from the original:
// - The shipped shader has only the DBufferProjector and DBufferMesh passes (kept first, same indices).
//   URP refuses the DBuffer technique on OpenGL/WebGL, so the Screen Space passes the same graph
//   generates (DecalScreenSpaceProjector, DecalScreenSpaceMesh) are added after them. They only draw
//   when the renderer's DecalRendererFeature technique is Screen Space (or Automatic).
// - _DBUFFER_MRT1/2/3 are left out (SHADERS.md), so the DBuffer passes write the one-target layout
//   (base colour only). They never run on WebGL.
// - _DECAL_LAYERS and LOD crossfade are left out. UnityPerMaterial: offsets 32..51 as in the original;
//   _DrawOrder's slot (36) is inferred (no program reads it).
Shader "Shader Graphs/Decal" {
	Properties {
		[NoScaleOffset] Base_Map ("Base Map", 2D) = "white" {}
		[NoScaleOffset] [Normal] Normal_Map ("Normal Map", 2D) = "bump" {}
		Normal_Blend ("Normal Blend", Float) = 0.5
		[HideInInspector] _DrawOrder ("Draw Order", Range(-50, 50)) = 0
		[Enum(Default, 0, Depth Bias, 0, View Bias, 1)] [HideInInspector] _DecalMeshBiasType ("DecalMesh BiasType", Float) = 0
		[HideInInspector] _DecalMeshDepthBias ("DecalMesh DepthBias", Float) = 0
		[HideInInspector] _DecalMeshViewBias ("DecalMesh ViewBias", Float) = 0
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "PreviewType"="Plane" "DisableBatching"="False" "ShaderGraphShader"="true" "ShaderGraphTargetId"="UniversalDecalSubTarget" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
		#include "Packages/com.unity.render-pipelines.core/ShaderLibrary/DebugMipmapStreamingMacros.hlsl"
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DBuffer.hlsl"
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/NormalReconstruction.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 Base_Map_TexelSize;
			float4 Normal_Map_TexelSize;
			float Normal_Blend;
			float _DrawOrder;
			float _DecalMeshBiasType;
			float _DecalMeshDepthBias;
			float _DecalMeshViewBias;
			float3 _DecalPad52;   // unused
			UNITY_TEXTURE_STREAMING_DEBUG_VARS;
		CBUFFER_END

		TEXTURE2D(Base_Map); SAMPLER(samplerBase_Map);
		TEXTURE2D(Normal_Map); SAMPLER(samplerNormal_Map);

		// URP's per-decal data (ShaderVariablesDecal.hlsl)
		UNITY_INSTANCING_BUFFER_START(Decal)
			UNITY_DEFINE_INSTANCED_PROP(half4x4, _NormalToWorld)
		UNITY_INSTANCING_BUFFER_END(Decal)

		struct DecalAttributes
		{
			float4 positionOS : POSITION;
			float3 normalOS : NORMAL;
			float4 tangentOS : TANGENT;
			float4 uv0 : TEXCOORD0;
			UNITY_VERTEX_INPUT_INSTANCE_ID
		};

		struct DecalVaryings
		{
			float4 positionCS : SV_POSITION;
			float3 positionWS : TEXCOORD0;
			float3 normalWS : TEXCOORD1;
			float4 tangentWS : TEXCOORD2;
			float4 uv0 : TEXCOORD3;
			UNITY_VERTEX_INPUT_INSTANCE_ID
			UNITY_VERTEX_OUTPUT_STEREO
		};

		DecalVaryings DecalBuildVaryings(DecalAttributes input)
		{
			DecalVaryings output = (DecalVaryings)0;
			UNITY_SETUP_INSTANCE_ID(input);
			UNITY_TRANSFER_INSTANCE_ID(input, output);
			UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
			output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
			output.normalWS = TransformObjectToWorldNormal(input.normalOS);
			output.tangentWS = float4(TransformObjectToWorldDir(input.tangentOS.xyz), input.tangentOS.w * GetOddNegativeScale());
			output.uv0 = input.uv0;
			output.positionCS = TransformWorldToHClip(output.positionWS);
			return output;
		}

		// Projector: the decal box drawn as a cube.
		DecalVaryings DecalProjectorVert(DecalAttributes input)
		{
			return DecalBuildVaryings(input);
		}

		// Mesh decal: view bias (type 1) or depth bias (type 0).
		DecalVaryings DecalMeshVert(DecalAttributes input)
		{
			if (_DecalMeshBiasType == 1.0)
				input.positionOS.xyz += GetObjectSpaceNormalizeViewDir(input.positionOS.xyz) * _DecalMeshViewBias;
			DecalVaryings output = DecalBuildVaryings(input);
			if (_DecalMeshBiasType == 0.0)
			{
			#if UNITY_REVERSED_Z
				output.positionCS.z -= _DecalMeshDepthBias;
			#else
				output.positionCS.z += _DecalMeshDepthBias;
			#endif
			}
			return output;
		}

		// The graph: BaseColor = Base_Map.rgb, Alpha = Base_Map.a, NormalTS = Normal_Map (normal),
		// NormalAlpha = Base_Map.a * Normal_Blend.
		void DecalGraph(float2 uv, out float4 baseColor, out float3 normalTS, out float normalAlpha)
		{
			baseColor = SAMPLE_TEXTURE2D(Base_Map, samplerBase_Map, uv);
			normalTS = UnpackNormal(SAMPLE_TEXTURE2D(Normal_Map, samplerNormal_Map, uv));
			normalAlpha = baseColor.a * Normal_Blend;
		}

		DecalSurfaceData DecalDefaultSurface()
		{
			DecalSurfaceData surfaceData;
			ZERO_INITIALIZE(DecalSurfaceData, surfaceData);
			surfaceData.occlusion = half(1.0);
			surfaceData.smoothness = half(0.0);
			return surfaceData;
		}

		// Projector pixel: rebuild the scene position, clip to the box, UV from the box XZ.
		// pixelCoords: the pixel to load the depth from (flipped for the screen-space passes).
		DecalSurfaceData DecalProjectorSurface(DecalVaryings input, float2 pixelCoords, out float3 positionWS)
		{
			float depth = LoadSceneDepth(uint2(pixelCoords));
		#if !UNITY_REVERSED_Z
			depth = lerp(UNITY_NEAR_CLIP_VALUE, 1.0, depth);
		#endif
			float2 positionSS = input.positionCS.xy * _ScreenSize.zw;
			positionWS = ComputeWorldSpacePosition(positionSS, depth, UNITY_MATRIX_I_VP);

			float3 positionDS = TransformWorldToObject(positionWS) * float3(1.0, -1.0, 1.0);
			clip(0.5 - Max3(abs(positionDS.x), abs(positionDS.y), abs(positionDS.z)));

			half4x4 normalToWorld = UNITY_ACCESS_INSTANCED_PROP(Decal, _NormalToWorld);
			half fadeFactor = clamp(normalToWorld[0][3], 0.0, 1.0);
			float2 uv = (positionDS.xz + 0.5) * float2(normalToWorld[3][0], normalToWorld[3][1])
				+ float2(normalToWorld[3][2], normalToWorld[3][3]);

			float4 baseColor; float3 normalTS; float normalAlpha;
			DecalGraph(uv, baseColor, normalTS, normalAlpha);

			DecalSurfaceData surfaceData = DecalDefaultSurface();
			surfaceData.baseColor = half4(baseColor.rgb, baseColor.a * fadeFactor);
			surfaceData.normalWS = half4(normalize(mul((half3x3)normalToWorld, normalTS)), normalAlpha * fadeFactor);
			return surfaceData;
		}

		DecalSurfaceData DecalMeshSurface(DecalVaryings input)
		{
			float4 baseColor; float3 normalTS; float normalAlpha;
			DecalGraph(input.uv0.xy, baseColor, normalTS, normalAlpha);

			float3 bitangent = input.tangentWS.w * cross(input.normalWS.xyz, input.tangentWS.xyz);
			half3x3 tangentToWorld = half3x3(input.tangentWS.xyz, bitangent, input.normalWS.xyz);

			DecalSurfaceData surfaceData = DecalDefaultSurface();
			surfaceData.baseColor = half4(baseColor.rgb, baseColor.a);
			surfaceData.normalWS = half4(normalize(TransformTangentToWorld(normalTS, tangentToWorld)), normalAlpha);
			return surfaceData;
		}

		// Screen-space decal lighting (ShaderPassDecal.hlsl, DECAL_SCREEN_SPACE with DECAL_RECONSTRUCT_NORMAL).
		half4 DecalScreenSpaceColor(DecalVaryings input, DecalSurfaceData surfaceData, float3 positionWS, float2 pixelCoords)
		{
		#if defined(_DECAL_NORMAL_BLEND_HIGH)
			half3 normalWS = half3(ReconstructNormalTap9(pixelCoords));
		#elif defined(_DECAL_NORMAL_BLEND_MEDIUM)
			half3 normalWS = half3(ReconstructNormalTap5(pixelCoords));
		#else
			half3 normalWS = half3(ReconstructNormalDerivative(input.positionCS.xy));
		#endif
			surfaceData.normalWS.xyz = normalize(lerp(normalWS.xyz, surfaceData.normalWS.xyz, surfaceData.normalWS.w));

			InputData inputData = (InputData)0;
			inputData.positionWS = positionWS;
			inputData.normalWS = surfaceData.normalWS.xyz;
			inputData.viewDirectionWS = GetWorldSpaceNormalizeViewDir(positionWS);
			inputData.shadowCoord = TransformWorldToShadowCoord(positionWS);
			inputData.bakedGI = SampleSH(inputData.normalWS);
			inputData.shadowMask = half4(1.0, 1.0, 1.0, 1.0);
			inputData.normalizedScreenSpaceUV = GetNormalizedScreenSpaceUV(input.positionCS);

			SurfaceData surface = (SurfaceData)0;
			surface.albedo = surfaceData.baseColor.rgb;
			surface.metallic = saturate(surfaceData.metallic);
			surface.specular = half3(0.0, 0.0, 0.0);
			surface.smoothness = saturate(surfaceData.smoothness);
			surface.occlusion = surfaceData.occlusion;
			surface.emission = surfaceData.emissive;
			surface.alpha = saturate(surfaceData.baseColor.w);
			surface.clearCoatMask = 0.0;
			surface.clearCoatSmoothness = 1.0;
			return UniversalFragmentPBR(inputData, surface);
		}
		ENDHLSL

		Pass {
			Name "DBufferProjector"
			Tags { "LightMode"="DBufferProjector" }
			Blend 0 SrcAlpha OneMinusSrcAlpha, Zero OneMinusSrcAlpha
			Blend 1 SrcAlpha OneMinusSrcAlpha, Zero OneMinusSrcAlpha
			Blend 2 SrcAlpha OneMinusSrcAlpha, Zero OneMinusSrcAlpha
			ZWrite Off
			ZTest Greater
			Cull Front
			ColorMask RGBA
			ColorMask RGBA 1
			ColorMask 0 2

			HLSLPROGRAM
			#pragma vertex DecalProjectorVert
			#pragma fragment frag
			#pragma multi_compile_instancing

			void frag(DecalVaryings input, OUTPUT_DBUFFER(outDBuffer))
			{
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float3 positionWS;
				DecalSurfaceData surfaceData = DecalProjectorSurface(input, input.positionCS.xy, positionWS);
				ENCODE_INTO_DBUFFER(surfaceData, outDBuffer);
			}
			ENDHLSL
		}

		Pass {
			Name "DBufferMesh"
			Tags { "LightMode"="DBufferMesh" }
			Blend 0 SrcAlpha OneMinusSrcAlpha, Zero OneMinusSrcAlpha
			Blend 1 SrcAlpha OneMinusSrcAlpha, Zero OneMinusSrcAlpha
			Blend 2 SrcAlpha OneMinusSrcAlpha, Zero OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Back
			ColorMask RGBA
			ColorMask RGBA 1
			ColorMask 0 2

			HLSLPROGRAM
			#pragma vertex DecalMeshVert
			#pragma fragment frag
			#pragma multi_compile_instancing

			void frag(DecalVaryings input, OUTPUT_DBUFFER(outDBuffer))
			{
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				DecalSurfaceData surfaceData = DecalMeshSurface(input);
				ENCODE_INTO_DBUFFER(surfaceData, outDBuffer);
			}
			ENDHLSL
		}

		Pass {
			Name "DecalScreenSpaceProjector"
			Tags { "LightMode"="DecalScreenSpaceProjector" }
			Blend SrcAlpha OneMinusSrcAlpha
			ZWrite Off
			ZTest Greater
			Cull Front

			HLSLPROGRAM
			#pragma vertex DecalProjectorVert
			#pragma fragment frag
			#pragma multi_compile_instancing
			#pragma editor_sync_compilation
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile _ _ADDITIONAL_LIGHTS
			#pragma multi_compile_fragment _ _ADDITIONAL_LIGHT_SHADOWS
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#pragma multi_compile_fragment _DECAL_NORMAL_BLEND_LOW _DECAL_NORMAL_BLEND_MEDIUM _DECAL_NORMAL_BLEND_HIGH

			half4 frag(DecalVaryings input) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float2 pixelCoords = input.positionCS.xy;
				TransformScreenUV(pixelCoords, _ScreenSize.y);
				float3 positionWS;
				DecalSurfaceData surfaceData = DecalProjectorSurface(input, pixelCoords, positionWS);
				return DecalScreenSpaceColor(input, surfaceData, positionWS, pixelCoords);
			}
			ENDHLSL
		}

		Pass {
			Name "DecalScreenSpaceMesh"
			Tags { "LightMode"="DecalScreenSpaceMesh" }
			Blend SrcAlpha OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual

			HLSLPROGRAM
			#pragma vertex DecalMeshVert
			#pragma fragment frag
			#pragma multi_compile_instancing
			#pragma editor_sync_compilation
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile _ _ADDITIONAL_LIGHTS
			#pragma multi_compile_fragment _ _ADDITIONAL_LIGHT_SHADOWS
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#pragma multi_compile_fragment _DECAL_NORMAL_BLEND_LOW _DECAL_NORMAL_BLEND_MEDIUM _DECAL_NORMAL_BLEND_HIGH

			half4 frag(DecalVaryings input) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float2 pixelCoords = input.positionCS.xy;
				TransformScreenUV(pixelCoords, _ScreenSize.y);
				DecalSurfaceData surfaceData = DecalMeshSurface(input);
				return DecalScreenSpaceColor(input, surfaceData, input.positionWS, pixelCoords);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
