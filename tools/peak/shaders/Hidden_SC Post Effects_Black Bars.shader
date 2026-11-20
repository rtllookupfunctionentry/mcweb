// Hidden/SC Post Effects/Black Bars: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Black Bars" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float2 _Size;

	// Horizontal bars (top and bottom)
	float4 FragHorizontal(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float mask = (min(1.0 - uv.y, uv.y) >= _Size.y * _Size.x) ? 1.0 : 0.0;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		return float4(screenColor.rgb * mask, screenColor.a);
	}

	// Vertical bars (left and right)
	float4 FragVertical(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float mask = ((1.0 - uv.x) * uv.x >= _Size.x * _Size.y * 0.5) ? 1.0 : 0.0;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		return float4(screenColor.rgb * mask, screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragHorizontal
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragVertical
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
