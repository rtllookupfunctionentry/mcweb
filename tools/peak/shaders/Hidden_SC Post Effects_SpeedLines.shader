// Hidden/SC Post Effects/SpeedLines: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/SpeedLines" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_NoiseTex);
	float4 _Params; // x = intensity, y = falloff, z = size

	float4 FragSpeedLines(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 centered = uv - 0.5;
		float angle = atan2(centered.x, centered.y) * 0.159155 + 0.5;
		float2 noiseUV = float2(length(centered) * 0.01, angle * _Params.z + frac(_Time.w));
		float lines = SAMPLE_TEXTURE2D(_NoiseTex, sampler_LinearRepeat, noiseUV).r;

		float mask = min(pow(length((0.5 - frac(uv)) * 1.428571), _Params.y), 1.0);
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		return float4(_Params.x * (mask * lines) + screenColor.rgb, screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Speedlines"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragSpeedLines
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
