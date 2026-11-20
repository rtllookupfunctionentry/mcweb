// GD/DustLine: translated from PEAK's D3D11 programs (Shader Graph Unlit,
// transparent). Scrolling dust texture faded to the strip's edges, a moving
// wave mask, a soft intersection with the scene depth and half-strength
// main light shadows on the alpha; colour + glow fading along uv.x.
// UnityPerMaterial bytes 68..79 are used by no program (padding kept).
Shader "GD/DustLine" {
	Properties {
		[HideInInspector] _AlphaCutoff ("Alpha Cutoff ", Range(0, 1)) = 0.5
		[HideInInspector] _EmissionColor ("Emission Color", Vector) = (1,1,1,1)
		_DustTex ("Dust Tex", 2D) = "white" {}
		_TextureScroll ("Texture Scroll", Vector) = (0,0,0,0)
		[RemapSliders] _FinalSmoothStep ("Final SmoothStep", Vector) = (0,0,0,0)
		[RemapSliders] _WaveSmoothStep ("Wave SmoothStep", Vector) = (0,0,0,0)
		_waveSpeed ("wave Speed", Float) = 0
		_waveSize ("wave Size", Float) = 0
		[HDR] _Color ("Color", Vector) = (1,1,1,0)
		_glowamount ("glow amount", Float) = 0
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[ToggleOff] [HideInInspector] _ReceiveShadows ("Receive Shadows", Float) = 1
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Color;
			float4 _DustTex_ST;
			float2 _WaveSmoothStep;
			float2 _FinalSmoothStep;
			float2 _TextureScroll;
			float _glowamount;
			float _waveSpeed;
			float _waveSize;
			float3 _DustLinePad68;   // unused
		CBUFFER_END

		TEXTURE2D(_DustTex); SAMPLER(sampler_DustTex);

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
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

			struct Attributes {
				float4 positionOS : POSITION;
				float4 uv0 : TEXCOORD0;
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float2 uv : TEXCOORD1;
				UNITY_VERTEX_OUTPUT_STEREO
			};

			Varyings vert(Attributes input) {
				Varyings output = (Varyings)0;
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
				float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
				output.positionCS = TransformWorldToHClip(positionWS);
				output.positionWS = positionWS;
				output.uv = input.uv0.xy;
				return output;
			}

			half4 frag(Varyings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float2 uv = input.uv;

				float2 dustUV = (uv * _DustTex_ST.xy + _DustTex_ST.zw) + _TimeParameters.x * _TextureScroll;
				float dust = SAMPLE_TEXTURE2D(_DustTex, sampler_DustTex, dustUV).r;
				float edge = 1.0 - abs(1.0 - 2.0 * uv.y);
				float shape = smoothstep(_FinalSmoothStep.x, _FinalSmoothStep.y, dust * edge);

				float waveU = (_TimeParameters.x * _waveSpeed + uv.x) * _waveSize;
				float wave = SAMPLE_TEXTURE2D(_DustTex, sampler_DustTex, float2(waveU, waveU)).r;
				shape *= smoothstep(_WaveSmoothStep.x, _WaveSmoothStep.y, wave);

				// soft intersection with the scene
				float2 screenUV = PeakScreenUV(input.positionCS);
				float depthDiff = PeakSceneEyeDepth(screenUV) - PeakFragmentEyeDepth(input.positionCS);
				shape *= min(abs(depthDiff), 1.0);

				Light mainLight = GetMainLight(TransformWorldToShadowCoord(input.positionWS));
				float shadow = mainLight.shadowAttenuation * mainLight.distanceAttenuation;
				float alpha = (shadow * 0.5 + 0.5) * shape;

				float3 color = (1.0 - saturate(uv.x)) * _glowamount + _Color.xyz;
				return half4(color, alpha);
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
