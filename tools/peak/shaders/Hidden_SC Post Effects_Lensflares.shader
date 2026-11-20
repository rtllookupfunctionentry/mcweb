// Hidden/SC Post Effects/Lensflares: translated from PEAK's D3D11 programs.
// Difference: the ghost loop ran while i < _Ghosts with no fixed bound; here
// it has a constant bound of LENSFLARES_MAX_GHOSTS and breaks at _Ghosts.
// (Pass names: the dump shows them in single quotes; kept without them.)
Shader "Hidden/SC Post Effects/Lensflares" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	#define LENSFLARES_MAX_GHOSTS 32

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_BloomTex); SAMPLER(sampler_BloomTex);
	TEXTURE2D(_ColorTex);
	TEXTURE2D(_FlaresTex); SAMPLER(sampler_FlaresTex);
	float4 _FlaresTex_TexelSize;
	TEXTURE2D(_MaskTex);
	float _Threshold;
	float _Distance;
	float _Falloff;
	float _Intensity;
	float _Ghosts;
	float _HaloSize;
	float _HaloWidth;
	float _ChromaticAbberation;
	float4 _BlurOffsets;

	float4 FragLuminanceMask(Varyings input) : SV_Target
	{
		float4 color = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, input.texcoord);
		float brightness = max(color.r, max(color.g, color.b));
		color.rgb *= max(brightness - _Threshold, 0.0) / max(brightness, 0.001);
		return float4(color.rgb * _Intensity, color.a);
	}

	float4 FragGhosting(Varyings input) : SV_Target
	{
		float2 uv = 1.0 - input.texcoord;
		float2 centered = uv * 2.0 - 1.0;
		float weight = saturate(1.0 - dot(centered, centered) * _Falloff);
		float2 toCenter = 0.5 - uv;
		float2 ghostVector = toCenter * _Distance;

		float3 color = 0.0;
		[loop] for (int i = 0; i < LENSFLARES_MAX_GHOSTS; i++)
		{
			if ((float)i >= _Ghosts) break;
			float2 offset = frac(uv + ghostVector * (float)i);
			color += SAMPLE_TEXTURE2D(_BloomTex, sampler_BloomTex, offset).rgb * weight;
		}

		// Halo (the asm adds the halo sample's red channel to all three channels)
		float2 haloUV = uv + normalize(toCenter) * _HaloSize;
		float haloShape = 1.0 - length(0.5 - frac(haloUV)) * _HaloWidth;
		float haloWeight = saturate(haloShape * (haloShape * haloShape) * (haloShape * haloShape));
		color += SAMPLE_TEXTURE2D(_BloomTex, sampler_BloomTex, haloUV).r * haloWeight;

		float tintCoord = length(toCenter) * 1.428571;
		float4 tint = SAMPLE_TEXTURE2D(_ColorTex, sampler_LinearClamp, float2(tintCoord, tintCoord));
		return float4(lerp(color, color * tint.rgb, tint.a), 1.0);
	}

	float4 FragBlur(Varyings input) : SV_Target
	{
		return SCPE_GaussianBlur(TEXTURE2D_ARGS(_MainTex, sampler_MainTex), input.texcoord, _BlurOffsets.xy);
	}

	// Flares with chromatic aberration (red pulled in, blue pushed out).
	float3 SampleFlares(float2 uv, bool debugPass)
	{
		float3 flares;
		if (_ChromaticAbberation > 0.0)
		{
			float2 direction = normalize(0.5 - uv);
			float offset = _FlaresTex_TexelSize.x * _ChromaticAbberation;
			flares.r = SAMPLE_TEXTURE2D(_FlaresTex, sampler_LinearClamp, uv - direction * offset).r;
			flares.g = SAMPLE_TEXTURE2D(_FlaresTex, sampler_LinearClamp, uv).g;
			flares.b = SAMPLE_TEXTURE2D(_FlaresTex, sampler_LinearClamp, uv + direction * offset).b;
		}
		else if (debugPass)
		{
			flares = SAMPLE_TEXTURE2D(_FlaresTex, sampler_LinearClamp, uv).rgb;
		}
		else
		{
			flares = SAMPLE_TEXTURE2D(_FlaresTex, sampler_FlaresTex, uv).rgb;
		}
		return flares;
	}

	float4 FragComposite(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float mask = SAMPLE_TEXTURE2D(_MaskTex, sampler_LinearClamp, uv).r;
		return float4(SampleFlares(uv, false) * mask + screenColor.rgb, screenColor.a);
	}

	float4 FragDebug(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float mask = SAMPLE_TEXTURE2D(_MaskTex, sampler_LinearClamp, uv).r;
		return float4(mask * SampleFlares(uv, true), screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Lens flares: Luminance mask"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragLuminanceMask
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Lens flares: Ghosting"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragGhosting
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Lens flares: Blur"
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
			Name "Lens flares: Composite"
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
			Name "Lens flares: Debug"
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
