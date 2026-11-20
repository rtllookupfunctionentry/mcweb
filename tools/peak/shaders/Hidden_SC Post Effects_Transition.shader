// Hidden/SC Post Effects/Transition: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Transition" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_Gradient); SAMPLER(sampler_Gradient);
	float4 _Params;          // x = progress, y = invert gradient (> 0)
	float4 _TransitionColor; // a = opacity

	float4 FragTransition(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float gradient = SAMPLE_TEXTURE2D(_Gradient, sampler_Gradient, uv).r;
		if (_Params.y > 0.0) gradient = 1.0 - gradient;
		// smoothstep(gradient, _Params.x, 1.01), written out
		float t = saturate((1.01 - gradient) * (1.0 / (_Params.x - gradient)));
		float amount = t * t * (3.0 - 2.0 * t) * _TransitionColor.a;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		return float4(lerp(screenColor.rgb, _TransitionColor.rgb, amount), screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Transition"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragTransition
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
