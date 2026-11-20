// Hidden/SC Post Effects/Blur: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Blur" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_BlurredTex); SAMPLER(sampler_BlurredTex);
	float4 _FadeParams;
	float4 _BlurOffsets;

	float4 FragBlend(Varyings input) : SV_Target
	{
		return SAMPLE_TEXTURE2D(_BlurredTex, sampler_BlurredTex, input.texcoord);
	}

	// Sharp near the camera, blurred beyond the _FadeParams range.
	float4 FragDepthFade(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float dist = SCPE_FadeDistance(SCPE_Linear01Depth(SampleSceneDepth(uv)));
		float fade = SCPE_FadeRange(dist, _FadeParams);
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float4 blurred = SAMPLE_TEXTURE2D(_BlurredTex, sampler_BlurredTex, uv);
		return float4(lerp(blurred.rgb, screenColor.rgb, fade), screenColor.a);
	}

	float4 FragGaussian(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 o = _BlurOffsets.xy;
		float4 color = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + o) * 0.15;
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv) * 0.4;
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv - o) * 0.15;
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + o * 2.0) * 0.1;
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv - o * 2.0) * 0.1;
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + o * 6.0) * 0.05;
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv - o * 6.0) * 0.055;
		return color;
	}

	float4 FragBox(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 o = _BlurOffsets.xy;
		float4 color = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + float2(-o.x, 0.0));
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + float2(o.x, 0.0));
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + float2(0.0, o.y));
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + float2(0.0, -o.y));
		return color * 0.25;
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Blur Blend"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragBlend
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Blur Depth Fade"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragDepthFade
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Gaussian Blur"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragGaussian
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Box Blur"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragBox
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
