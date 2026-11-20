// Hidden/SC Post Effects/Tube Distortion: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Tube Distortion" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float _Amount;

	float4 FragBuldge(Varyings input) : SV_Target
	{
		float2 p = input.texcoord - 0.5;
		float r2 = dot(p, p);
		float scale = (r2 * (sqrt(r2) * _Amount) + 1.0) * (1.0 - _Amount * 0.25);
		return SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, scale * p + 0.5);
	}

	float4 FragPinch(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 p = uv * 2.0 - 1.0;
		float2 k = abs(p.yx) * _Amount;
		float2 q = (k * k) * p + p;
		float2 distortedUV = q * 0.5 + 0.5;
		// Outside-the-screen mask, kept exactly as the original computes it
		float2 edge = (q * 0.5 - 0.5) * (distortedUV / uv);
		float2 inside = 1.0 - ceil(edge * 0.001);
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, distortedUV);
		return float4(inside.x * inside.y * screenColor.rgb, screenColor.a);
	}

	float4 FragBevel(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 d = min(abs(uv - 0.5) * 2.0, 1.0);
		d *= d; d *= d; d *= d;
		float f = max(1.0 - dot(d, d), 0.0);
		float2 bevelUV = _Amount * (uv * f - uv) + uv;
		return SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, bevelUV);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Tube Distortion: Buldge"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragBuldge
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Tube Distortion: Pinch"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragPinch
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Tube Distortion: Bevel"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragBevel
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
