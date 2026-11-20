// Hidden/SC Post Effects/Scanlines: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Scanlines" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float4 _Params; // x = line amount, y = intensity, z = speed

	float4 FragScanlines(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float lines = uv.y - sin(uv.y * _Params.x + _Time.w * _Params.z) * _Params.x;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		return float4(lerp(screenColor.rgb, screenColor.rgb * lines, _Params.y), screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Scanlines"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragScanlines
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
