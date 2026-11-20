// Hidden/SC Post Effects/Danger: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Danger" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_Overlay);
	float4 _Color;
	float4 _Params; // x = intensity, y = size

	float4 FragDanger(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float vignette = saturate(uv.x * uv.y * (1.0 - uv.x) * (1.0 - uv.y) * 16.0);
		float overlay = SAMPLE_TEXTURE2D(_Overlay, sampler_LinearClamp, uv).a;
		float amount = (1.0 - saturate(vignette / (overlay * _Params.y))) * _Color.a * _Params.x;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		return float4(lerp(screenColor.rgb, _Color.rgb, amount), screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Danger"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragDanger
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
