// Hidden/SC Post Effects/Kaleidoscope: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Kaleidoscope" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex);
	float4 _Params;             // x = segment angle (radians), y = 0: correct for aspect ratio, zw = centre
	float2 _KaleidoscopeSplits;

	float4 FragKaleidoscope(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 p = uv - _Params.zw;
		if (_Params.y == 0.0) p.x *= _ScreenParams.x / _ScreenParams.y;
		p *= _KaleidoscopeSplits.xy;

		float angle = atan2(p.y, p.x);
		float radius = length(p);
		angle = angle - _Params.x * floor(angle / _Params.x);
		angle = min(_Params.x - angle, angle);

		float2 mirrored = float2(cos(angle), sin(angle)) * radius + 0.5;
		mirrored = max(-mirrored, min(2.0 - mirrored, mirrored));
		return SAMPLE_TEXTURE2D(_MainTex, sampler_LinearRepeat, mirrored);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Kaleidoscope"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragKaleidoscope
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
