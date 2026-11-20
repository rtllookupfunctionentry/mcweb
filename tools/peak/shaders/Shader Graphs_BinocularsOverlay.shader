// Shader Graphs/BinocularsOverlay: translated from PEAK's D3D11 programs (Shader Graph Fullscreen).
// Binocular mask (black outside the lenses) with noise/edge warping of the image, tinted slightly by the
// ambient sky colour. Drawn by the "Binoculars Overlay" FullScreenPassRendererFeature.
// Shader Graph Fullscreen target: pass 0 "DrawProcedural" (what FullScreenPassRendererFeature draws),
// pass 1 "Blit"; both run the same graph. The colour input is the URP Sample Buffer node (BlitSource).
Shader "Shader Graphs/BinocularsOverlay" {
	Properties {
		[NoScaleOffset] _Binoc_Mask ("Binoc Mask", 2D) = "white" {}
		[NoScaleOffset] _Noise_Tex ("Noise Tex", 2D) = "white" {}
		_Noise_Distort_Amount ("Noise Distort Amount", Float) = 0
		_Noise_Smoothstep ("Noise Smoothstep", Vector) = (0,0,0,0)
		[ToggleUI] _Flip_NoiseTex ("Flip NoiseTex", Float) = 0
		_Edge_Warp ("Edge Warp", Float) = 0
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
			float4 _Binoc_Mask_TexelSize;
			float4 _Noise_Tex_TexelSize;
			float _Noise_Distort_Amount;
			float2 _Noise_Smoothstep;
			float _Flip_NoiseTex;
			float _Edge_Warp;
			float3 _BinocPad52;   // unused
			UNITY_TEXTURE_STREAMING_DEBUG_VARS;
		CBUFFER_END

		TEXTURE2D(_Binoc_Mask); SAMPLER(sampler_Binoc_Mask);
		TEXTURE2D(_Noise_Tex); SAMPLER(sampler_Noise_Tex);

		#define PSF_FULLSCREEN
		#include "Assets/MCWeb/Shaders/PeakScreenF.hlsl"

		float4 FullscreenColor(PSFFullscreenVaryings input)
		{
			float2 uv = input.texCoord0.xy;
			float3 V = normalize(input.texCoord1.xyz);
			float noise = SAMPLE_TEXTURE2D(_Noise_Tex, sampler_Noise_Tex, uv).r;
			float stepped = smoothstep(_Noise_Smoothstep.x, _Noise_Smoothstep.y, noise);
			float mask = SAMPLE_TEXTURE2D(_Binoc_Mask, sampler_Binoc_Mask, uv).a;
			float warp = lerp(stepped, 1.0 - stepped, _Flip_NoiseTex) * _Noise_Distort_Amount + mask * _Edge_Warp;
			float2 warpedUV = uv + warp - _Noise_Distort_Amount * 0.5 - _Edge_Warp * 0.5;
			float3 scene = PSFBlitSource(warpedUV).rgb;
			float3 col = lerp(scene, dot(V, -_MainLightPosition.xyz) * unity_AmbientSky.rgb, noise * 0.1);
			float visible = (mask - 0.15 >= stepped) ? 0.0 : (1.0 - smoothstep(0.0, 0.5, mask));
			return float4(visible * col, 1.0);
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
