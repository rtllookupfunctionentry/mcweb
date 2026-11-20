// FallPost: translated from PEAK's D3D11 programs (Shader Graph Unlit, transparent).
// Warps the opaque scene with polar-mapped noise around a centre that follows the camera's up vector
// (0.5 - 3 * view matrix column 1), alpha 1. Needs the opaque texture. Drawn on a quad in front of the camera
// (M_FallPost; FallPost.cs fades it in while falling).
Shader "FallPost" {
	Properties {
		_Str ("Str", Float) = 0
		_Noise ("Noise", 2D) = "white" {}
		_Tiling ("Tiling", Vector) = (1,1,0,0)
		_Scroll ("Scroll", Vector) = (0,0,0,0)
		_Distort ("Distort", 2D) = "white" {}
		_DTiling ("DTiling", Vector) = (1,1,0,0)
		_DScroll ("DScroll", Vector) = (0,0,0,0)
		_DStr ("DStr", Float) = 0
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
			float2 _Tiling;
			float2 _Scroll;
			float2 _DTiling;
			float2 _DScroll;
			float _DStr;
			float _Str;
		CBUFFER_END

		TEXTURE2D(_Distort); SAMPLER(sampler_Distort);
		TEXTURE2D(_Noise); SAMPLER(sampler_Noise);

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
				float2 centre = 0.5 - 3.0 * float2(UNITY_MATRIX_V._m01, UNITY_MATRIX_V._m11);
				float2 d = centre - input.uv0.xy;
				float2 polar = float2(atan2(d.x, d.y) * 0.159155, sqrt(length(d)));
				float distort = SAMPLE_TEXTURE2D(_Distort, sampler_Distort, polar * _DTiling + t * _DScroll).r;
				float noise = SAMPLE_TEXTURE2D(_Noise, sampler_Noise, polar * _Tiling + t * _Scroll + _DStr * distort).r;
				float2 screenUV = PSFScreenUV(input.positionCS);
				float3 scene = SampleSceneColor(screenUV + noise * _Str);
				return half4(scene + noise * 0.015, 1.0);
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
