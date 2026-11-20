// Hidden/SC Post Effects/Kuwahara: translated from PEAK's D3D11 programs.
// Difference: the original loops run from -_Radius to _Radius with no fixed
// bound; WebGL needs a constant bound, so each loop runs to KUWAHARA_MAX_RADIUS
// and breaks past int(_Radius). Radii above KUWAHARA_MAX_RADIUS are clamped.
Shader "Hidden/SC Post Effects/Kuwahara" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	#define KUWAHARA_MAX_RADIUS 16

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float4 _MainTex_TexelSize;
	float _Radius;
	float4 _FadeParams;

	// Sum and sum of squares over one quadrant (x and y from 0 to radius in the
	// given directions).
	void Quadrant(float2 uv, int radius, float2 direction, out float3 sum, out float3 sumSq)
	{
		sum = 0.0;
		sumSq = 0.0;
		[loop] for (int j = 0; j <= KUWAHARA_MAX_RADIUS; j++)
		{
			if (j > radius) break;
			[loop] for (int i = 0; i <= KUWAHARA_MAX_RADIUS; i++)
			{
				if (i > radius) break;
				float2 offset = float2(i, j) * direction * _MainTex_TexelSize.xy;
				float3 c = SAMPLE_TEXTURE2D_LOD(_MainTex, sampler_LinearClamp, uv + offset, 0).rgb;
				sum += c;
				sumSq += c * c;
			}
		}
	}

	// Picks the mean of the quadrant with the lowest variance.
	float3 Kuwahara(float2 uv, float3 screenColor)
	{
		int radius = (int)_Radius;
		float n = (_Radius + 1.0) * (_Radius + 1.0);
		float2 directions[4] = { float2(-1.0, -1.0), float2(1.0, -1.0), float2(1.0, 1.0), float2(-1.0, 1.0) };

		float3 result = screenColor;
		float minSigma = 1000000.0;
		[unroll] for (int k = 0; k < 4; k++)
		{
			float3 sum, sumSq;
			Quadrant(uv, radius, directions[k], sum, sumSq);
			float3 mean = sum / n;
			float3 variance = sumSq / n - mean * mean;
			float sigma = abs(variance.r) + abs(variance.g) + abs(variance.b);
			if (sigma < minSigma)
			{
				minSigma = sigma;
				result = mean;
			}
		}
		return result;
	}

	float4 FragKuwahara(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		return float4(Kuwahara(uv, screenColor.rgb), screenColor.a);
	}

	// Sharp near the camera, painted beyond the _FadeParams range.
	float4 FragKuwaharaDepth(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float fade = SCPE_FadeRange(SCPE_FadeDistance(SCPE_Linear01Depth(SampleSceneDepth(uv))), _FadeParams);
		float4 painted = float4(Kuwahara(uv, screenColor.rgb), screenColor.a);
		return lerp(painted, screenColor, fade);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Kuwahara"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragKuwahara
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Kuwahara (Depth-based)"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragKuwaharaDepth
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
