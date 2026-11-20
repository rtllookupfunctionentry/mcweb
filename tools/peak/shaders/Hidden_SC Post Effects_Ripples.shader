// Hidden/SC Post Effects/Ripples: translated from PEAK's D3D11 programs.
// (Pass names: the dump shows them in single quotes; kept without them.)
Shader "Hidden/SC Post Effects/Ripples" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float _Strength;
	float _Distance;
	float _Speed;
	float2 _Size;

	float4 FragRadial(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 d = (0.5 - uv) * _Size;
		float wave = sin((_Time.x * _Speed - dot(d, d)) / _Distance) * _Strength;
		return SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + wave * 0.5);
	}

	float4 FragOmnidirectional(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float3 position = float3(uv * (_Distance * 100.0), _Time.y * _Speed * 0.25);
		float noiseValue = SCPE_SimplexNoise(position) * 0.5 + 0.5;
		return SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + noiseValue * _Strength);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Ripples: Radial"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragRadial
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Ripples: Omnidirectional"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragOmnidirectional
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
