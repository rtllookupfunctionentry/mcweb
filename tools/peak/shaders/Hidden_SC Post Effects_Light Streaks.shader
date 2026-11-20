// Hidden/SC Post Effects/Light Streaks: translated from PEAK's D3D11 programs.
// (Pass names: the dump shows them in single quotes; kept without them.)
Shader "Hidden/SC Post Effects/Light Streaks" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_BloomTex);
	float4 _Params;       // x = threshold, y = intensity
	float4 _BlurOffsets;

	float4 FragLuminanceFilter(Varyings input) : SV_Target
	{
		float4 color = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, input.texcoord);
		float brightness = max(color.r, max(color.g, color.b));
		color.rgb *= max(brightness - _Params.x, 0.0) / max(brightness, 0.001);
		return float4(color.rgb * _Params.y, color.a);
	}

	float4 FragStreakPerformance(Varyings input) : SV_Target
	{
		return SCPE_BoxBlur4(TEXTURE2D_ARGS(_MainTex, sampler_MainTex), input.texcoord, _BlurOffsets.xy);
	}

	float4 FragStreakAppearance(Varyings input) : SV_Target
	{
		return SCPE_GaussianBlur(TEXTURE2D_ARGS(_MainTex, sampler_MainTex), input.texcoord, _BlurOffsets.xy);
	}

	float4 FragComposite(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float3 streaks = SAMPLE_TEXTURE2D(_BloomTex, sampler_LinearClamp, uv).rgb;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		return float4(streaks + screenColor.rgb, screenColor.a);
	}

	float4 FragDebug(Varyings input) : SV_Target
	{
		return SAMPLE_TEXTURE2D(_BloomTex, sampler_LinearClamp, input.texcoord);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Light Streaks: Luminance filter"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragLuminanceFilter
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Light Streaks: Streak (Performance mode)"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragStreakPerformance
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Light Streaks: Streak (Appearance mode)"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragStreakAppearance
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Light Streaks: Composite"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragComposite
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Light Streaks: Debug"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragDebug
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
