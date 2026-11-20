// Hidden/SC Post Effects/Sharpen: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Sharpen" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float4 _Params; // x = amount, y = radius, z = contrast (contrast adaptive)

	float3 SampleRGB(float2 uv)
	{
		return SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv).rgb;
	}

	float4 FragLuminanceEnhancement(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 o = (1.0 / _ScreenParams.xy) * _Params.y;
		float3 a = SampleRGB(uv + float2(o.x, -o.y));
		float3 b = SampleRGB(uv + float2(-o.x, o.y));
		float3 c = SampleRGB(uv + o);
		float3 d = SampleRGB(uv - o);
		float3 blurred = c + (b + (a + d));
		float4 center = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		return float4((center.rgb - blurred * 0.25) * _Params.x + center.rgb, center.a);
	}

	// AMD FidelityFX CAS-style contrast adaptive sharpening (3x3).
	float4 FragContrastAdaptive(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 o = (1.0 / _ScreenParams.xy) * _Params.y;
		// a b c
		// d e f
		// g h i
		float3 a = SampleRGB(uv - o);
		float3 c = SampleRGB(uv + float2(o.x, -o.y));
		float3 i = SampleRGB(uv + o);
		float3 g = SampleRGB(uv + float2(-o.x, o.y));
		float3 f = SampleRGB(uv + float2(o.x, 0.0));
		float3 h = SampleRGB(uv + float2(0.0, o.y));
		float3 b = SampleRGB(uv + float2(0.0, -o.y));
		float3 d = SampleRGB(uv + float2(-o.x, 0.0));
		float4 e = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);

		float3 minCorner = min(min(a, c), min(i, g));
		float3 maxCorner = max(max(a, c), max(i, g));
		float3 minCross = min(h, min(min(f, b), min(d, e.rgb)));
		float3 maxCross = max(h, max(max(f, b), max(d, e.rgb)));
		float3 minRGB = min(minCorner, minCross) + minCross;
		float3 maxRGB = max(maxCorner, maxCross) + maxCross;

		float3 amp = saturate(min(minRGB, 2.0 - maxRGB) * (1.0 / maxRGB));
		float peak = 8.0 - _Params.z * 3.75;
		float3 w = 1.0 / (rsqrt(amp) * peak);
		float3 crossSum = (h + f) + (d + b);
		float3 sharpened = (e.rgb - crossSum * w) * (1.0 / (1.0 - 4.0 * w));
		return float4(lerp(e.rgb, sharpened, _Params.x), e.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Sharpen (Luminance Enhancement)"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragLuminanceEnhancement
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Sharpen (Contrast Adaptive)"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragContrastAdaptive
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
