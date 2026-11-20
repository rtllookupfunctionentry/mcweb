// Hidden/SC Post Effects/Gradient: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Gradient" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_Gradient);
	float _Intensity;
	float _Rotation;   // degrees
	float4 _Color1;
	float4 _Color2;
	float _BlendMode;

	float3 BlendGradient(float3 screenColor, float3 gradient, float amount)
	{
		float3 color = 0.0;
		if (_BlendMode == 0.0)      color = lerp(screenColor, gradient, amount);                                         // linear
		else if (_BlendMode == 1.0) color = screenColor + gradient * amount;                                            // additive
		else if (_BlendMode == 2.0) color = lerp(screenColor, gradient * screenColor, amount);                          // multiply
		else if (_BlendMode == 3.0) color = lerp(screenColor, screenColor + gradient - gradient * screenColor, amount); // screen
		return color;
	}

	float4 FragColors(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float angle = _Rotation * 0.017453;
		float t = saturate(dot(uv - 0.5, float2(sin(-angle), cos(angle))) + 0.5);
		float4 gradient = lerp(_Color2, _Color1, t);
		float amount = gradient.a * _Intensity;
		gradient.rgb = SCPE_SRGBToLinear(gradient.rgb);
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		return float4(BlendGradient(screenColor.rgb, gradient.rgb, amount), screenColor.a);
	}

	float4 FragTexture(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float angle = _Rotation * 0.017453;
		float s = sin(angle);
		float c = cos(angle);
		float2 centered = uv - 0.5;
		float2 gradientUV = saturate(float2(dot(centered, float2(c, s)), dot(centered, float2(-s, c))) + 0.5);
		float4 gradient = SAMPLE_TEXTURE2D(_Gradient, sampler_LinearClamp, gradientUV);
		float amount = gradient.a * _Intensity;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		return float4(BlendGradient(screenColor.rgb, gradient.rgb, amount), screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Gradient by colors"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragColors
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Gradient by texture"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragTexture
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
