// Shader Graphs/EyeBlink: translated from PEAK's D3D11 programs (Shader Graph Fullscreen).
// Closing-eyelid mask (noise-wobbled ellipse that shrinks as _EyeOpen goes to 0) over a 3-tap rotational blur;
// fully open (_EyeOpen 0.9..1) fades back to the plain image. Drawn by the "Eye Blink" FullScreenPassRendererFeature;
// EyeBlinkController.cs sets _EyeOpen. _Blur is used by no program.
// Shader Graph Fullscreen target: pass 0 "DrawProcedural" (what FullScreenPassRendererFeature draws),
// pass 1 "Blit"; both run the same graph. The colour input is the URP Sample Buffer node (BlitSource).
Shader "Shader Graphs/EyeBlink" {
	Properties {
		_Blur ("Blur", Float) = 0
		_EyeOpen ("Eye Open", Range(0, 1)) = 0
		[NoScaleOffset] _Texture2D ("Texture2D", 2D) = "white" {}
		_Noise_Intensity ("Noise Intensity", Float) = 0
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
			float _Blur;
			float _EyeOpen;
			float2 _EyeBlinkPad8;      // unused
			float4 _Texture2D_TexelSize;
			float _Noise_Intensity;
			float3 _EyeBlinkPad36;     // unused
			UNITY_TEXTURE_STREAMING_DEBUG_VARS;
		CBUFFER_END

		TEXTURE2D(_Texture2D); SAMPLER(sampler_Texture2D);

		#define PSF_FULLSCREEN
		#include "Assets/MCWeb/Shaders/PeakScreenF.hlsl"

		// Shader Graph Rotate node (radians) around 0.5.
		float2 EyeBlinkRotate(float2 uv, float radians)
		{
		float s = sin(radians);
		float c = cos(radians);
		float2 p = uv - 0.5;
		return float2(dot(p, float2(c, s)), dot(p, float2(-s, c))) + 0.5;
		}

		float4 FullscreenColor(PSFFullscreenVaryings input)
		{
			float2 uv = input.texCoord0.xy;
			float t = _TimeParameters.x;
			float n1 = SAMPLE_TEXTURE2D(_Texture2D, sampler_Texture2D, EyeBlinkRotate(uv, t * 0.2)).r;
			float n2 = SAMPLE_TEXTURE2D(_Texture2D, sampler_Texture2D, EyeBlinkRotate(uv, t * -0.2)).r;
			float closed = 1.0 - _EyeOpen;
			float2 q = (n1 * n2 * _Noise_Intensity * closed + uv) * 2.0 - 1.0;
			float v = q.x * q.x * 0.2 + pow(abs(q.y), 1.5);
			float mask = smoothstep(0.0, 1.0, saturate((v - (_EyeOpen * 2.5 - 0.5) - 0.5) * -2.0));
			float3 centre = PSFBlitSource(uv).rgb;
			float3 blur = (PSFBlitSource(EyeBlinkRotate(uv, closed * -0.02)).rgb
			+ PSFBlitSource(EyeBlinkRotate(uv, closed * 0.02)).rgb
			+ centre) * 0.333333;
			float open = smoothstep(0.9, 1.0, _EyeOpen);
			return float4(lerp(blur * mask, centre, open), 1.0);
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
