// Hidden/SC Post Effects/3D Hue Shift: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/3D Hue Shift" {
	Properties {
	}
	HLSLINCLUDE
	#define SCPE_NORMALS
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_GradientTex);
	float4 _Params; // x = speed, y = size, z = geometry (normals) influence, w = intensity

	// Hue: 3D simplex noise over (screen uv + scene normals, time) plus a radial wave.
	float HueValue(float2 uv)
	{
		float2 normals = SCPE_SampleNormals(uv).xy * 2.0 - 1.0;
		float3 position = float3(normals * _Params.z + uv * _Params.y, _Time.y * _Params.x);
		float noiseValue = SCPE_SimplexNoise(position) * 0.5 + 0.5;

		float2 center = uv * 0.5 - 0.25;
		float softplus = log(exp(length(center)) + 1.0);
		float wave = sin((_Time.x * _Params.x * 3.0 - _Params.y * softplus) * 6.283);
		return wave + noiseValue;
	}

	float4 FragHue(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float3 hueColor = SCPE_HueToRGB(HueValue(uv));
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float4 blended = float4(SCPE_Overlay(hueColor, screenColor.rgb), screenColor.a);
		return lerp(screenColor, blended, _Params.w);
	}

	float4 FragGradient(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 gradient = SAMPLE_TEXTURE2D(_GradientTex, sampler_LinearRepeat, float2(HueValue(uv), 0.0));
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float4 blended = float4(SCPE_Overlay(gradient.rgb, screenColor.rgb), screenColor.a);
		return lerp(screenColor, blended, gradient.a * _Params.w);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragHue
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			#pragma multi_compile_fragment _ _RECONSTRUCT_NORMAL
			ENDHLSL
		}
		Pass {
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragGradient
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			#pragma multi_compile_fragment _ _RECONSTRUCT_NORMAL
			ENDHLSL
		}
	}
	Fallback Off
}
