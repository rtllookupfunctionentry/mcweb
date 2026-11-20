// Hidden/SC Post Effects/Cloud Shadows: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Cloud Shadows" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_NoiseTex);
	float4 _CloudParams;   // x = size, yz = scroll speed, w = density
	float4 _FadeParams;    // x = start, y = end
	float _ProjectionEnabled;
	float4x4 unity_WorldToLight;

	float4 FragCloudShadows(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float rawDepth = SampleSceneDepth(uv);
		float3 positionWS = SCPE_WorldPosition(uv, rawDepth);

		float2 projection = (_ProjectionEnabled == 1.0) ? mul(unity_WorldToLight, float4(positionWS, 1.0)).xy : positionWS.xz;
		float dist = length(_WorldSpaceCameraPos.xyz - positionWS);
		float clouds = SAMPLE_TEXTURE2D(_NoiseTex, sampler_LinearRepeat, projection * _CloudParams.x + _Time.y * _CloudParams.yz).r;
		float fade = SCPE_FadeRange(dist, _FadeParams);
		float shadow = 1.0 - (1.0 - fade) * _CloudParams.w * clouds;
		if (SCPE_IsSky(rawDepth)) shadow = 1.0;

		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		return float4(screenColor.rgb * shadow, screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Cloud Shadows"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragCloudShadows
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
