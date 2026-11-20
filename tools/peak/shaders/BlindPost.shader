// BlindPost: translated from PEAK's D3D11 programs (Shader Graph Unlit, transparent).
// Swirling polar-mapped noise (distorted by a second texture) coloured between _Color1 and _Color2, with a
// vignette; alpha grows with the distance between the quad and the scene behind it (depth fog).
// Drawn on a quad in front of the camera.
Shader "BlindPost" {
	Properties {
		_Tiling ("Tiling", Vector) = (1,1,0,0)
		_Texture ("Texture", 2D) = "white" {}
		_Scale ("Scale", Float) = 1
		_Scroll ("Scroll", Vector) = (0,0,0,0)
		[HDR] _Color2 ("Color2", Vector) = (0,0,0,0)
		[HDR] _Color1 ("Color", Vector) = (0,0,0,0)
		[RemapSliders] _ColorRemap ("ColorRemap", Vector) = (0,1,0,0)
		_DTexture ("DTexture", 2D) = "white" {}
		_DScale ("DScale", Float) = 1
		_DStr ("DStr", Float) = 0
		_DScroll ("DScroll", Vector) = (0,0,0,0)
		_Alpha ("Alpha", Range(0, 1)) = 0
		_MinFog ("MinFog", Range(0, 1)) = 0
		_FogDistance ("FogDistance", Float) = 20
		_FogPow ("FogPow", Float) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Color1;
			float4 _Color2;
			float2 _Tiling;
			float2 _DScroll;
			float2 _Scroll;
			float2 _ColorRemap;
			float _Scale;
			float _DScale;
			float _DStr;
			float _FogDistance;
			float _MinFog;
			float _FogPow;
			float _Alpha;
			float _BlindPad92;   // unused
			float4 _BlindPad96;  // unused
		CBUFFER_END

		TEXTURE2D(_DTexture); SAMPLER(sampler_DTexture);
		TEXTURE2D(_Texture); SAMPLER(sampler_Texture);

		#include "Assets/MCWeb/Shaders/PeakScreenF.hlsl"
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex PSFVert
			#pragma fragment frag

			half4 frag(PSFVaryings input) : SV_Target {
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float t = _TimeParameters.x;
				float2 uv = input.uv0.xy;
				float2 q = (0.5 - uv) * float2(1.0, _ScaledScreenParams.y / _ScaledScreenParams.x);
				float vignette = max(1.0 - 1.3 * length(0.5 - uv), 0.0);
				float2 polar = float2(atan2(q.x, q.y) * _Tiling.x / PI, pow(length(q), 0.2) * _Tiling.y);
				float distort = SAMPLE_TEXTURE2D_LOD(_DTexture, sampler_DTexture, polar * _DScale + _DScroll * t, 0).r;
				float tex = SAMPLE_TEXTURE2D_LOD(_Texture, sampler_Texture, distort * _DStr + polar * _Scale + _Scroll * t, 0).r;
				float c = saturate((tex - _ColorRemap.x) / (_ColorRemap.y - _ColorRemap.x));
				float3 rgb = vignette * lerp(_Color1, _Color2, c).rgb;
				// depth fade: scene eye depth - this fragment's eye depth
				float2 screenUV = PSFScreenUV(input.positionCS);
				float diff = LinearEyeDepth(SampleSceneDepth(screenUV), _ZBufferParams) - LinearEyeDepth(input.positionCS.z, _ZBufferParams);
				float fog = saturate((abs(diff / _FogDistance) - _MinFog) / (1.0 - _MinFog));
				return half4(rgb, pow(fog, _FogPow) * _Alpha);
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode"="ShadowCaster" }
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex PSFShadowVert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW

			half4 frag(PSFVaryings input) : SV_Target {
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode"="DepthOnly" }
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex PSFVert
			#pragma fragment frag

			half4 frag(PSFVaryings input) : SV_Target {
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex PSFVert
			#pragma fragment frag

			half4 frag(PSFVaryings input) : SV_Target {
				return half4(normalize(input.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
