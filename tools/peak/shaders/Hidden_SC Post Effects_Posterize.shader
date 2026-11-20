// Hidden/SC Post Effects/Posterize: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Posterize" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float4 _Params; // RGB: w = levels. HSV: x = hue levels, y = saturation levels, z = value levels

	float4 FragRGB(Varyings input) : SV_Target
	{
		float4 color = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, input.texcoord);
		float3 srgb = SCPE_LinearToSRGB(color.rgb);
		srgb = floor(srgb * _Params.w) / (_Params.w - 1.0);
		return float4(SCPE_SRGBToLinear(srgb), color.a);
	}

	float3 SCPE_RgbToHsv(float3 c)
	{
		const float4 K = float4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
		float4 p = lerp(float4(c.bg, K.wz), float4(c.gb, K.xy), step(c.b, c.g));
		float4 q = lerp(float4(p.xyw, c.r), float4(c.r, p.yzx), step(p.x, c.r));
		float d = q.x - min(q.w, q.y);
		const float e = 1.0e-4;
		return float3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
	}

	float4 FragHSV(Varyings input) : SV_Target
	{
		float4 color = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, input.texcoord);
		float3 hsv = SCPE_RgbToHsv(SCPE_LinearToSRGB(saturate(color.rgb)));
		hsv.x = floor(hsv.x * _Params.x) / (_Params.x - 1.0);
		hsv.y = floor(hsv.y * _Params.y) / (_Params.y - 1.0);
		hsv.z = floor(hsv.z * _Params.z) / (_Params.z - 1.0);
		float3 srgb = hsv.z * (hsv.y * (SCPE_HueToRGB(hsv.x) - 1.0) + 1.0);
		return float4(SCPE_SRGBToLinear(srgb), color.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Posterize RGB"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragRGB
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Posterize HSV"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragHSV
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
