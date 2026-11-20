// Hidden/SC Post Effects/Refraction: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Refraction" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_RefractionNormal);
	float4 _Params; // x = amount
	float4 _Tint;

	float4 FragRefraction(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 normalMap = SAMPLE_TEXTURE2D(_RefractionNormal, sampler_LinearClamp, uv);
		float tintAmount = saturate(normalMap.z * 2.0 - 1.0) * _Params.x * _Tint.a;
		float2 normal = float2(normalMap.a * normalMap.r, normalMap.g) * 2.0 - 1.0;
		float strength = length(normal) * _Params.x;
		float2 refractedUV = uv - strength * (normal + (_ScreenParams.zw - 1.0));
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, refractedUV);
		return float4(lerp(screenColor.rgb, _Tint.rgb, tintAmount), screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Refraction by normal map"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragRefraction
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
