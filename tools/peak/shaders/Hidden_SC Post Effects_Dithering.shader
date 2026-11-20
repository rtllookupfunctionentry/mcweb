// Hidden/SC Post Effects/Dithering: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Dithering" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_LUT);
	float4 _Dithering_Coords; // y = pattern size, z = luminance divisor, w = intensity

	float4 FragDithering(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 patternUV = float2(uv.x * (_ScreenParams.x / _ScreenParams.y), uv.y * _ScreenParams.w) * _Dithering_Coords.y * 32.0;
		float pattern = SAMPLE_TEXTURE2D(_LUT, sampler_LinearRepeat, patternUV).r;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float luminance = SCPE_Luminance(SCPE_LinearToSRGB(screenColor.rgb)) / _Dithering_Coords.z;
		float dither = (luminance >= pattern) ? 1.0 : 0.0;
		float3 color = (screenColor.rgb * dither - screenColor.rgb) * (_Dithering_Coords.w * _Dithering_Coords.w) + screenColor.rgb;
		return float4(color, screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Dithering"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragDithering
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
