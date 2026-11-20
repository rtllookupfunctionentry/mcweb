// GD/ScreenVFX: translated from PEAK's D3D11 programs (Shader Graph Unlit,
// alpha clip at 0.01 with alpha to mask). A screen-space scrolling
// distortion offsets the main texture; alpha = texture * vertex alpha
// (optionally * a round particle mask), colour = vertex colour.
// UnityPerMaterial bytes 24..31 are used by no program (padding kept).
Shader "GD/ScreenVFX" {
	Properties {
		_MainTex ("MainTex", 2D) = "white" {}
		_Distortiontex ("Distortion tex", 2D) = "white" {}
		[Toggle] _UseParticleMask ("Use Particle Mask", Float) = 0
		_TexScale ("Tex Scale", Float) = 1
		_DistScale ("Dist Scale", Float) = 1
		_ScrollSpeed ("Scroll Speed", Vector) = (0,0,0,0)
		_DistAmount ("Dist Amount", Float) = 0
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="TransparentCutout" "Queue"="AlphaTest" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

#ifndef MCWEB_ALPHA_CLIP
#define MCWEB_ALPHA_CLIP
// URP AlphaClip() (only defined with _ALPHATEST_ON there); PEAK's graphs always clip.
half MCWebAlphaClip(half alpha, half cutoff)
{
    bool a2c = _AlphaToMaskAvailable != 0.0;
    bool zeroCutoff = (cutoff <= 0.0);
    half dAlpha = fwidth(alpha);
    half a2cAlpha = zeroCutoff ? 1.0 : saturate(((alpha - cutoff - (0.5 * dAlpha)) / max(dAlpha, 0.0001)) + 1.0);
    clip((a2c && !zeroCutoff) ? (a2cAlpha - 0.0001) : (alpha - cutoff));
    return a2c ? a2cAlpha : alpha;
}
#endif

		CBUFFER_START(UnityPerMaterial)
			float2 _ScrollSpeed;
			float _TexScale;
			float _DistScale;
			float _DistAmount;
			float _UseParticleMask;
			float2 _ScreenVFXPad24;   // unused
		CBUFFER_END

		TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
		TEXTURE2D(_Distortiontex); SAMPLER(sampler_Distortiontex);

		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"

		// Alpha before clipping.
		float ScreenVFXAlpha(float4 positionCS, float2 uv, float vertexAlpha)
		{
			float2 screenUV = PeakScreenUV(positionCS);
			float2 distUV = screenUV * _DistScale + _TimeParameters.x * _ScrollSpeed;
			float distortion = SAMPLE_TEXTURE2D(_Distortiontex, sampler_Distortiontex, distUV).r * _DistAmount;
			float tex = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv * _TexScale + distortion).r * vertexAlpha;
			float mask = saturate((1.0 - 2.0 * length(uv - 0.5)) * 1.666667);
			mask = mask * mask * (3.0 - 2.0 * mask);
			mask = (_UseParticleMask != 0.0) ? mask : 1.0;
			return tex * mask;
		}

		// URP Shader Graph alpha clip with alpha to coverage, cutoff 0.01.
		void ScreenVFXAlphaClip(float alpha)
		{
			float dAlpha = abs(ddx(alpha)) + abs(ddy(alpha));
			float clipped = alpha - 0.01;
			float sharpened = saturate((clipped - 0.5 * dAlpha) / max(dAlpha, 0.0001) + 1.0) - 0.0001;
			clip((_AlphaToMaskAvailable != 0.0) ? sharpened : clipped);
		}

		struct ScreenVFXAttributes {
			float4 positionOS : POSITION;
			float3 normalOS : NORMAL;
			float4 color : COLOR;
			float4 uv0 : TEXCOORD0;
			UNITY_VERTEX_INPUT_INSTANCE_ID
		};

		struct ScreenVFXVaryings {
			float4 positionCS : SV_POSITION;
			float3 normalWS : TEXCOORD0;
			float2 uv : TEXCOORD1;
			float4 color : COLOR;
			UNITY_VERTEX_OUTPUT_STEREO
		};

		ScreenVFXVaryings ScreenVFXVert(ScreenVFXAttributes input)
		{
			ScreenVFXVaryings output = (ScreenVFXVaryings)0;
			UNITY_SETUP_INSTANCE_ID(input);
			UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
			output.positionCS = TransformObjectToHClip(input.positionOS.xyz);
			output.normalWS = TransformObjectToWorldNormal(input.normalOS);
			output.uv = input.uv0.xy;
			output.color = input.color;
			return output;
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex ScreenVFXVert
			#pragma fragment frag

			half4 frag(ScreenVFXVaryings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float alpha = ScreenVFXAlpha(input.positionCS, input.uv, input.color.a);
				ScreenVFXAlphaClip(alpha);
				return half4(input.color.xyz, (_AlphaToMaskAvailable != 0.0) ? alpha : 1.0);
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
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW

			ScreenVFXVaryings vert(ScreenVFXAttributes input) {
				ScreenVFXVaryings output = (ScreenVFXVaryings)0;
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
				float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
				output.positionCS = PeakShadowPositionCS(positionWS, TransformObjectToWorldNormal(input.normalOS));
				output.uv = input.uv0.xy;
				output.color = input.color;
				return output;
			}

			half4 frag(ScreenVFXVaryings input) : SV_Target {
				ScreenVFXAlphaClip(ScreenVFXAlpha(input.positionCS, input.uv, input.color.a));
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
			#pragma vertex ScreenVFXVert
			#pragma fragment frag

			half4 frag(ScreenVFXVaryings input) : SV_Target {
				ScreenVFXAlphaClip(ScreenVFXAlpha(input.positionCS, input.uv, input.color.a));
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
			#pragma vertex ScreenVFXVert
			#pragma fragment frag

			half4 frag(ScreenVFXVaryings input) : SV_Target {
				// plain clip here (no alpha to coverage in this program)
				clip(ScreenVFXAlpha(input.positionCS, input.uv, input.color.a) - 0.01);
				return half4(normalize(input.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
