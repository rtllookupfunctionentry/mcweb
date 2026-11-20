// Shader Graphs/FogFeature: translated from PEAK's D3D11 programs (Shader Graph Fullscreen).
// Heat-haze: offsets the image by sky-mapped scrolling noise, only for far pixels (Distance Range on the
// scene eye depth), fading out near the screen edges and looking up/down; strength from the global
// _GlobalHazeAmount. Drawn by a FullScreenPassRendererFeature.
// Shader Graph Fullscreen target: pass 0 "DrawProcedural" (what FullScreenPassRendererFeature draws),
// pass 1 "Blit"; both run the same graph. The colour input is the URP Sample Buffer node (BlitSource).
Shader "Shader Graphs/FogFeature" {
	Properties {
		[NoScaleOffset] _Noise_Texture ("Noise Texture", 2D) = "white" {}
		_Noise_Distort_Amount ("Noise Distort Amount", Float) = 0
		_Distance_Range ("Distance Range", Vector) = (0,0,0,0)
		_Haze_Speed ("Haze Speed", Vector) = (0,0,0,0)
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
			float4 _Noise_Texture_TexelSize;
			float _Noise_Distort_Amount;
			float2 _Distance_Range;
			float _FogFeaturePad28;   // unused
			float2 _Haze_Speed;
			float2 _FogFeaturePad40;  // unused
			UNITY_TEXTURE_STREAMING_DEBUG_VARS;
		CBUFFER_END

		TEXTURE2D(_Noise_Texture); SAMPLER(sampler_Noise_Texture);

		float _GlobalHazeAmount;

		#define PSF_FULLSCREEN
		#include "Assets/MCWeb/Shaders/PeakScreenF.hlsl"

		float4 FullscreenColor(PSFFullscreenVaryings input)
		{
			float2 uv = input.texCoord0.xy;
			float3 V = normalize(input.texCoord1.xyz);
			float edge = smoothstep(0.0, 1.0, saturate((1.0 - uv.x) * uv.x * (1.0 - uv.y) * uv.y * 100.0));
			float2 skyUV = float2(atan2(V.x, V.z) * 0.63662, V.y) + _TimeParameters.x * _Haze_Speed;
			float noise = (SAMPLE_TEXTURE2D(_Noise_Texture, sampler_Noise_Texture, skyUV).r * 2.0 - 1.0) * _Noise_Distort_Amount;
			noise *= 1.0 - smoothstep(0.1, 0.2, min(abs(V.y), 1.0));
			noise *= min(smoothstep(_Distance_Range.x, _Distance_Range.y, PSFSceneEyeDepthSG(uv)), 1.0) * edge;
			float2 probeUV = uv + noise * _GlobalHazeAmount;
			float2 finalUV = uv + noise * _GlobalHazeAmount * min(smoothstep(_Distance_Range.x, _Distance_Range.y, PSFSceneEyeDepthSG(probeUV)), 1.0);
			return float4(PSFBlitSource(finalUV).rgb, 1.0);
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
