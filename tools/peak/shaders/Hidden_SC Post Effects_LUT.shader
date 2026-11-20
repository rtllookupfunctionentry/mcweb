// Hidden/SC Post Effects/LUT: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/LUT" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_LUT_Near); SAMPLER(sampler_LUT_Near);
	TEXTURE2D(_LUT_Far); SAMPLER(sampler_LUT_Far);
	float4 _LUT_Near_TexelSize;
	float4 _LUT_Params;   // x = LUT intensity, y = invert amount
	float4 _FadeParams;   // x = start, y = end (dual LUT: near -> far)
	float4 _Params;       // xyz = vibrance RGB balance, w = vibrance

	// 2D strip LUT lookup (height = slices) of an sRGB colour, as the asm does
	// it: scaleOffset = (1 / width, 1 / height, height - 1).
	float LutCoords(float3 srgb, out float2 uvA, out float2 uvB)
	{
		float3 scaleOffset = float3(_LUT_Near_TexelSize.xy, _LUT_Near_TexelSize.w - 1.0);
		float3 uvw = srgb * scaleOffset.z;
		float shift = floor(uvw.z);
		float2 uv = uvw.xy * scaleOffset.xy + scaleOffset.xy * 0.5;
		uv.x += shift * scaleOffset.y;
		uvA = uv;
		uvB = uv + float2(scaleOffset.y, 0.0);
		return uvw.z - shift;
	}

	float3 SampleLut(TEXTURE2D_PARAM(lut, samplerLut), float2 uvA, float2 uvB, float blend)
	{
		float3 graded = lerp(SAMPLE_TEXTURE2D(lut, samplerLut, uvA).rgb, SAMPLE_TEXTURE2D(lut, samplerLut, uvB).rgb, blend);
		return SCPE_SRGBToLinear(graded);
	}

	// Vibrance and invert, shared by both passes.
	float3 VibranceInvert(float3 color)
	{
		if (_Params.w > 0.0)
		{
			float3 clamped = saturate(color);
			float luminance = SCPE_Luminance(clamped);
			float saturation = max(clamped.b, max(clamped.g, clamped.r)) - min(min(clamped.b, clamped.g), clamped.r);
			float3 vibrance = _Params.w * _Params.xyz;
			float3 coefficient = vibrance * (1.0 - sign(vibrance) * saturation) + 1.0;
			color = lerp(luminance, color, coefficient);
		}
		if (_LUT_Params.y > 0.0)
		{
			float3 inverted = SCPE_SRGBToLinear(1.0 - SCPE_LinearToSRGB(color));
			color = lerp(color, inverted, _LUT_Params.y);
		}
		return color;
	}

	float4 FragLUT(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 color = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		if (_LUT_Params.x > 0.0)
		{
			float2 uvA, uvB;
			float blend = LutCoords(SCPE_LinearToSRGB(saturate(color.rgb)), uvA, uvB);
			float3 graded = SampleLut(TEXTURE2D_ARGS(_LUT_Near, sampler_LUT_Near), uvA, uvB, blend);
			color.rgb = lerp(color.rgb, graded, _LUT_Params.x);
		}
		color.rgb = VibranceInvert(color.rgb);
		return color;
	}

	float4 FragDualLUT(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 color = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		if (_LUT_Params.x > 0.0)
		{
			float rawDepth = SampleSceneDepth(uv);
			float2 uvA, uvB;
			float blend = LutCoords(SCPE_LinearToSRGB(saturate(color.rgb)), uvA, uvB);
			float3 nearGraded = SampleLut(TEXTURE2D_ARGS(_LUT_Near, sampler_LUT_Near), uvA, uvB, blend);
			float3 farGraded = SampleLut(TEXTURE2D_ARGS(_LUT_Far, sampler_LUT_Far), uvA, uvB, blend);
			float fade = SCPE_FadeRange(SCPE_FadeDistance(SCPE_Linear01Depth(rawDepth)), _FadeParams);
			float3 graded = lerp(farGraded, nearGraded, fade);
			color.rgb = lerp(color.rgb, graded, _LUT_Params.x);
		}
		color.rgb = VibranceInvert(color.rgb);
		return color;
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Color Grading LUT"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragLUT
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Dual Color Grading LUT"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragDualLUT
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
