// Hidden/SC Post Effects/Ambient Occlusion 2D: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Ambient Occlusion 2D" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float4 _MainTex_TexelSize;
	TEXTURE2D(_AO);
	float _SampleDistance;
	float _Threshold;
	float _Intensity;
	float4 _BlurOffsets;

	float4 FragLuminanceFilter(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 offset = _MainTex_TexelSize.xy * _SampleDistance;
		float4 sampleA = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + float2(offset.x, -offset.y));
		float4 sampleB = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv - offset);
		float4 center = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float3 diff = center.rgb * 2.0 - sampleB.rgb - sampleA.rgb;
		float3 ao = (_Threshold >= dot(diff, diff)) ? 1.0 : (1.0 - _Intensity);
		return float4(ao, center.a);
	}

	float4 FragBlur(Varyings input) : SV_Target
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

	float4 FragComposite(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float ao = SAMPLE_TEXTURE2D(_AO, sampler_LinearClamp, uv).r;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		return float4(screenColor.rgb * ao, screenColor.a);
	}

	float4 FragDebug(Varyings input) : SV_Target
	{
		return SAMPLE_TEXTURE2D(_AO, sampler_LinearClamp, input.texcoord);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Luminance filtering"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragLuminanceFilter
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Blurring"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragBlur
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Composite"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragComposite
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Debug"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragDebug
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
