// Hidden/SC Post Effects/Sun Shafts: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Sun Shafts" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_SunshaftBuffer);
	float4x4 viewProjection;
	float _BlendMode;
	float4 _SunThreshold;
	float4 _SunColor;
	float _BlurRadius;
	float3 _SunPosition;
	float3 _CameraForwardVector;
	float4 _Params; // x = intensity, y = sun disc size

	// Sun position on screen (ComputeScreenPos of viewProjection * sun, divided by w).
	float2 SunScreenUV()
	{
		float3 clip = mul(viewProjection, float4(_SunPosition, 1.0)).xyw;
		clip.y *= _ProjectionParams.x;
		return (clip.xy * 0.5 + clip.z * 0.5) / clip.z;
	}

	float4 FragSkyMask(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 toSun = SunScreenUV() - uv;
		toSun.x *= _ScreenParams.x / _ScreenParams.y;
		float mask = saturate(_Params.y - length(toSun));

		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		mask *= dot(max(screenColor.rgb - _SunThreshold.rgb, 0.0), 1.0);
		if (!SCPE_IsSky(SampleSceneDepth(uv))) mask = 0.0;

		float facing = saturate(dot(normalize(_WorldSpaceCameraPos.xyz - _SunPosition), _CameraForwardVector));
		return facing * mask;
	}

	float4 FragBlur(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 blurVector = SunScreenUV() - uv;
		float4 color = 0.0;
		float2 sampleUV = uv;
		[unroll] for (int i = 0; i < 12; i++)
		{
			color += SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, sampleUV);
			sampleUV += blurVector * _BlurRadius;
		}
		return color * 0.0909;
	}

	float4 FragComposite(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float3 shafts = SAMPLE_TEXTURE2D(_SunshaftBuffer, sampler_LinearClamp, uv).rgb * _Params.x;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float3 additive = shafts * _SunColor.rgb + screenColor.rgb;
		float3 screenBlend = additive - shafts * _SunColor.rgb * screenColor.rgb;
		float3 color = screenColor.rgb;
		if (_BlendMode == 0.0) color = additive;
		if (_BlendMode == 1.0) color = screenBlend;
		return float4(color, screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Sunshafts sky mask"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragSkyMask
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Sunshafts blur"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragBlur
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Sunshafts composite"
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
	}
	Fallback Off
}
