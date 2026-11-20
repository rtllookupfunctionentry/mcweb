// Hidden/SC Post Effects/Pixelize: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Pixelize" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float4 _PixelizeParams; // xy = pixel size, z = scale, w > 0: no half-cell offset

	float4 FragPixelize(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float offset = (_PixelizeParams.w > 0.0) ? 0.0 : 0.5;
		float2 cell = (_PixelizeParams.xy / _ScreenParams.xy) * _PixelizeParams.z;
		float2 pixelUV = cell * round(offset + uv / cell);
		return SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, pixelUV);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Pixelize"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragPixelize
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
