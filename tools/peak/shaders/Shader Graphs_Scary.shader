// Shader Graphs/Scary: translated from PEAK's D3D11 programs (Shader Graph Fullscreen).
// Film grain (re-seeded 24 times a second) and distance darkening, then a gamma, 4x4 ordered dither to
// 6 levels and back; mixed with the image by _Strength. Drawn by FullScreenPassRendererFeature_0.
// Shader Graph Fullscreen target: pass 0 "DrawProcedural" (what FullScreenPassRendererFeature draws),
// pass 1 "Blit"; both run the same graph. The colour input is the URP Sample Buffer node (BlitSource).
Shader "Shader Graphs/Scary" {
	Properties {
		[NoScaleOffset] _Grain ("Grain", 2D) = "white" {}
		_Strength ("Strength", Range(0, 1)) = 1
		_GrainMult ("GrainMult", Float) = 0
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "ShaderGraphShader"="true" "ShaderGraphTargetId"="UniversalFullscreenSubTarget" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
		#include "Packages/com.unity.render-pipelines.core/ShaderLibrary/DebugMipmapStreamingMacros.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Grain_TexelSize;
			float _Strength;
			float _GrainMult;
			float2 _ScaryPad24;   // unused
			UNITY_TEXTURE_STREAMING_DEBUG_VARS;
		CBUFFER_END

		TEXTURE2D(_Grain); SAMPLER(sampler_Grain);

		#define PSF_FULLSCREEN
		#include "Assets/MCWeb/Shaders/PeakScreenF.hlsl"

		float4 FullscreenColor(PSFFullscreenVaryings input)
		{
			float2 uv = input.texCoord0.xy;
			float3 V = normalize(input.texCoord1.xyz);
			float3 scene = PSFBlitSource(uv).rgb;

			// Random Range node seeded with round(time * 24)
			float seed = round(_TimeParameters.x * 24.0);
			float rnd = frac(sin(dot(float2(seed, seed), float2(12.9898, 78.233))) * 43758.5453);
			float2 grainUV = float2(uv.x, uv.y * _ScreenParams.y / _ScreenParams.x) * 2.0 + rnd;
			float grain = _GrainMult * (SAMPLE_TEXTURE2D(_Grain, sampler_Grain, grainUV).r - 0.5) + 0.5;

			// distance along the view ray
			float dist = PSFSceneEyeDepthSG(uv) / dot(PSFCameraForwardWS(), -V);
			float fade = pow(lerp(saturate(1.0 - 0.002 * dist), saturate(1.0 - 0.01 * dist), 0.2), 5.0);
			float3 col = pow((grain * 1.9 + 0.1) * fade * scene + grain * 0.06, 0.3);

			// Dither node (4x4 Bayer)
			static const float DITHER[16] = {
			1.0 / 17.0,  9.0 / 17.0,  3.0 / 17.0, 11.0 / 17.0,
			13.0 / 17.0, 5.0 / 17.0, 15.0 / 17.0,  7.0 / 17.0,
			4.0 / 17.0, 12.0 / 17.0,  2.0 / 17.0, 10.0 / 17.0,
			16.0 / 17.0, 8.0 / 17.0, 14.0 / 17.0,  6.0 / 17.0 };
			uint2 px = uint2(uv * _ScreenParams.xy);
			float threshold = DITHER[(px.x % 4) * 4 + px.y % 4];
			col = pow(round(col * 6.0 + (1.0 - threshold) * 0.3) / 6.0, 3.333333);
			return float4(lerp(scene, col, _Strength), 1.0);
		}
		ENDHLSL

		Pass {
			Name "DrawProcedural"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Off
			Cull Off

			HLSLPROGRAM
			#pragma vertex PSFFullscreenVertDrawProcedural
			#pragma fragment frag

			half4 frag(PSFFullscreenVaryings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				return half4(FullscreenColor(input));
			}
			ENDHLSL
		}

		Pass {
			Name "Blit"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Off
			Cull Off

			HLSLPROGRAM
			#pragma vertex PSFFullscreenVertBlit
			#pragma fragment frag

			half4 frag(PSFFullscreenVaryings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				return half4(FullscreenColor(input));
			}
			ENDHLSL
		}
	}
	Fallback Off
}
