// Hidden/SC Post Effects/Overlay: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Overlay" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_OverlayTex);
	float4 _Params;   // x = intensity, y = tiling, z = 1: keep aspect ratio, w = blend mode
	float _LuminanceThreshold;

	float4 FragOverlay(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float luminanceMask = smoothstep(0.0, 1.0, saturate((1.0 / (_LuminanceThreshold + 0.01)) * (SCPE_Luminance(screenColor.rgb) + 0.01)));

		float2 overlayUV = float2((_Params.z == 1.0) ? uv.x * (_ScreenParams.x / _ScreenParams.y) : uv.x, uv.y) * _Params.y;
		float4 overlay = SAMPLE_TEXTURE2D(_OverlayTex, sampler_LinearRepeat, overlayUV);
		float amount = luminanceMask * overlay.a * _Params.x;

		float3 color = 0.0;
		if (_Params.w == 0.0)      color = lerp(screenColor.rgb, overlay.rgb, amount);                                                // linear
		else if (_Params.w == 1.0) color = screenColor.rgb + overlay.rgb * amount;                                                   // additive
		else if (_Params.w == 2.0) color = lerp(screenColor.rgb, overlay.rgb * screenColor.rgb, amount);                             // multiply
		else if (_Params.w == 3.0) color = lerp(screenColor.rgb, screenColor.rgb + overlay.rgb - overlay.rgb * screenColor.rgb, amount); // screen
		return float4(color, screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Texture overlay"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragOverlay
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
