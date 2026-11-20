// Hidden/SC Post Effects/Colorize: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Colorize" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_ColorRamp); SAMPLER(sampler_ColorRamp);
	float _Intensity;
	float _BlendMode;

	float4 FragColorize(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float4 ramp = SAMPLE_TEXTURE2D(_ColorRamp, sampler_ColorRamp, float2(SCPE_Luminance(screenColor.rgb), 0.0));
		float amount = ramp.a * _Intensity;

		float3 color = 0.0;
		if (_BlendMode == 0.0)      color = lerp(screenColor.rgb, ramp.rgb, amount);                                  // linear
		else if (_BlendMode == 1.0) color = screenColor.rgb + ramp.rgb * amount;                                     // additive
		else if (_BlendMode == 2.0) color = lerp(screenColor.rgb, ramp.rgb * screenColor.rgb, _Intensity);           // multiply
		else if (_BlendMode == 3.0) color = lerp(screenColor.rgb, screenColor.rgb + ramp.rgb - ramp.rgb * screenColor.rgb, amount); // screen
		return float4(color, screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Colorize"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragColorize
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
