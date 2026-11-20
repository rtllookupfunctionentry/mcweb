// Hidden/SC Post Effects/Double Vision: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Double Vision" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float _Amount;

	// Full screen: two copies offset left and right
	float4 FragFullScreen(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 offset = float2(_Amount, 0.0);
		float4 color = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv - offset);
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + offset);
		return color * (1.0 / 3.0);
	}

	// Edges: copies pushed outwards, more towards the screen edges
	float4 FragEdges(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 coords = uv * 2.0 - 1.0;
		float2 offset = coords * dot(coords, coords) * _Amount;
		float4 colorA = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv - offset * (1.0 / 3.0));
		float4 colorB = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv - offset * (2.0 / 3.0));
		float4 center = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		return (colorB + (colorA + center)) * (1.0 / 3.0);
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
			#pragma fragment FragFullScreen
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
			#pragma fragment FragEdges
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
