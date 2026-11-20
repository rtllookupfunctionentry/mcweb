// Lava Haze: translated from PEAK's D3D11 programs (Shader Graph Unlit,
// transparent). Heat haze: the opaque scene colour sampled with a screen UV
// offset by two counter-scrolling noise taps; alpha 1.
Shader "Lava Haze" {
	Properties {
		_DistortTexture ("Distort Texture", 2D) = "white" {}
		_Distortamount ("Distort amount", Float) = 0
		_DistortSpeed ("Distort Speed", Float) = 0
		_DistortScale ("Distort Scale", Float) = 1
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
			float _DistortSpeed;
			float _DistortScale;
			float _Distortamount;
			float _LavaHazePad0;          // the original buffer is 32 bytes
			float4 _DistortTexture_TexelSize;
		CBUFFER_END

		TEXTURE2D(_DistortTexture); SAMPLER(sampler_DistortTexture);

		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex PeakEnvDForwardVert
			#pragma fragment frag
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareOpaqueTexture.hlsl"

			half4 frag(PeakEnvDForwardVaryings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float2 xz = input.positionWS.xz * _DistortScale;
				float scroll = _TimeParameters.x * _DistortSpeed;
				float a = SAMPLE_TEXTURE2D(_DistortTexture, sampler_DistortTexture, xz + scroll).r;
				float b = SAMPLE_TEXTURE2D(_DistortTexture, sampler_DistortTexture, xz - scroll).r;
				float distort = saturate(b * a) * 2.0 - 1.0;

				float2 screenUV = PeakScreenUV(input.positionCS) + distort * _Distortamount;
				float3 color = SampleSceneColor(screenUV);
				return half4(color, 1.0);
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
			#pragma vertex PeakEnvDShadowVert
			#pragma fragment PeakEnvDNullFrag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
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
			#pragma vertex PeakEnvDDepthVert
			#pragma fragment PeakEnvDNullFrag
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex PeakEnvDDepthVert
			#pragma fragment PeakEnvDDepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
