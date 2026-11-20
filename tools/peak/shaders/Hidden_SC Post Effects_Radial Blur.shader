// Hidden/SC Post Effects/Radial Blur: translated from PEAK's D3D11 programs.
// Difference: the original loop ran while i < _Iterations with no fixed bound;
// here it has a constant bound of RADIAL_BLUR_MAX_ITERATIONS and breaks at
// _Iterations.
Shader "Hidden/SC Post Effects/Radial Blur" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	#define RADIAL_BLUR_MAX_ITERATIONS 64

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float4 _Params; // x = amount, yz = centre, w = angle (degrees)
	float _Iterations;

	float4 FragRadialBlur(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 center = _Params.yz;
		float2 toCenter = center - uv;
		float stepSize = _Params.x / _Iterations;
		float angleStep = _Params.w * (1.0 / _Iterations);

		float4 color = 0.0;
		float2 sampleUV = uv;
		[loop] for (int i = 0; i < RADIAL_BLUR_MAX_ITERATIONS; i++)
		{
			float fi = (float)i;
			if (fi >= _Iterations) break;
			float angle = (_Params.x * 4.0 * (fi / _Iterations)) * angleStep * 0.017453;
			float s = sin(angle);
			float c = cos(angle);
			float2 d = sampleUV - center;
			float2 rotated = saturate(float2(dot(d, float2(c, s)), dot(d, float2(-s, c))) + center);
			sampleUV = toCenter * stepSize + rotated;
			color += SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, sampleUV);
		}
		return color / _Iterations;
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Radial Blur"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragRadialBlur
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
