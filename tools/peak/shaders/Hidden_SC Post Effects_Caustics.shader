// Hidden/SC Post Effects/Caustics: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Caustics" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_CausticsTex); SAMPLER(sampler_CausticsTex);
	float4 _FadeParams;      // x = start, y = end, w = enabled
	float4 _CausticsParams;  // x = size, y = speed, z = 1: project with unity_WorldToLight, w = intensity
	float4 _HeightParams;    // x = min height, y = min falloff, z = max height, w = max falloff
	float _LuminanceThreshold;
	float4x4 unity_WorldToLight;

	float4 FragCaustics(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float rawDepth = SampleSceneDepth(uv);
		float3 positionWS = SCPE_WorldPosition(uv, rawDepth);

		float2 projection = (_CausticsParams.z == 1.0) ? mul(unity_WorldToLight, float4(positionWS, 1.0)).xy : positionWS.xz;
		float time = _Time.y * _CausticsParams.y;
		float3 causticsA = SAMPLE_TEXTURE2D_LOD(_CausticsTex, sampler_CausticsTex, projection * _CausticsParams.x + time, 0).rgb;
		float3 causticsB = SAMPLE_TEXTURE2D_LOD(_CausticsTex, sampler_CausticsTex, projection * _CausticsParams.x * 0.8 - time, 0).rgb;
		float3 caustics = min(causticsB, causticsA) * _CausticsParams.w;

		// Height band
		float minFalloff = _HeightParams.y - 0.01;
		float maxFalloff = _HeightParams.w + 0.01;
		float heightMin = saturate(((_HeightParams.x - minFalloff) - (positionWS.y - _HeightParams.x)) / -minFalloff);
		float heightMax = saturate(((maxFalloff + _HeightParams.z) - (positionWS.y - _HeightParams.z)) / maxFalloff);

		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float luminanceMask = smoothstep(0.0, 1.0, saturate(SCPE_Luminance(screenColor.rgb) * (1.0 / _LuminanceThreshold)));
		caustics *= heightMin * heightMax * luminanceMask;
		if (SCPE_IsSky(rawDepth)) caustics = 0.0;

		float dist = length(_WorldSpaceCameraPos.xyz - positionWS);
		float fade = (_FadeParams.w != 0.0) ? SCPE_FadeRange(dist, _FadeParams) : 1.0;
		return float4(caustics * fade + screenColor.rgb, screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Caustics"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragCaustics
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
