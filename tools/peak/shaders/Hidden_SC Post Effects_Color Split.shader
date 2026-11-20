// Hidden/SC Post Effects/Color Split: translated from PEAK's D3D11 programs.
// (Pass names: the dump shows them in single quotes, 'Color Split: Horizontal';
// kept without the quotes. The passes are drawn by index.)
Shader "Hidden/SC Post Effects/Color Split" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float4 _Params; // x = offset, y = edge masking, z = luminance threshold

	// Split strength: edge mask (stronger towards the screen corners) times a
	// luminance mask.
	float SplitMask(float2 uv, float3 screenColor)
	{
		float2 edge = min(abs(uv - 0.5) * 2.5, 1.0);
		edge *= edge;
		float vignette = min(dot(edge, edge), 1.0);
		float edgeMask = _Params.y * (vignette * vignette - 1.0) + 1.0;
		float luminance = smoothstep(0.0, 1.0, saturate((1.0 / _Params.z) * SCPE_Luminance(screenColor)));
		return saturate((_Params.z + 1.0) * luminance * edgeMask);
	}

	float4 FragHorizontal(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float mask = SplitMask(uv, screenColor.rgb);
		float2 offset = float2(mask * _Params.x, 0.0);
		float red = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv - offset).r;
		float blue = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + offset).b;
		float3 split = float3(red, screenColor.g, blue);
		return float4(lerp(screenColor.rgb, split, mask), screenColor.a);
	}

	float4 FragHorizontalVertical(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float mask = SplitMask(uv, screenColor.rgb);
		float o = mask * _Params.x;
		float redH = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv - float2(o, 0.0)).r;
		float redV = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv - float2(0.0, o)).r;
		float blueH = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + float2(o, 0.0)).b;
		float blueV = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + float2(0.0, o)).b;
		float3 split = float3(redV + redH, screenColor.g, blueV + blueH) * float3(0.5, 1.0, 0.5);
		return float4(lerp(screenColor.rgb, split, mask), screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Color Split: Horizontal"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragHorizontal
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Color Split: Horizontal + Vertical"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragHorizontalVertical
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
