// Hidden/SC Post Effects/Sketch: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Sketch" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	TEXTURE2D(_Strokes);
	float4 _Params;      // y = blend mode, z = intensity, w = stroke tiling
	float2 _Brightness;  // x = dark strokes offset, y = light strokes brightness

	// Hatching from one strokes sample (r = dark strokes, g = light strokes).
	float Hatch(float2 strokes, float luminance, float inverted)
	{
		// smoothstep(inverted, 0, r) and smoothstep(0, inverted, g), written out
		// (the first has edge0 > edge1, which GLSL's smoothstep leaves undefined)
		float t0 = saturate((strokes.r - inverted) * (1.0 / -inverted));
		float t1 = saturate(strokes.g * (1.0 / inverted));
		float dark = t0 * t0 * (3.0 - 2.0 * t0) + _Brightness.x;
		float light = t1 * t1 * (3.0 - 2.0 * t1);
		return saturate(luminance * (light * _Brightness.y - dark) + dark);
	}

	float3 BlendSketch(float3 screenColor, float sketch)
	{
		float3 color = screenColor;
		if (_Params.y == 0.0) color = lerp(screenColor, sketch, _Params.z);
		if (_Params.y == 1.0) color = lerp(screenColor, screenColor * sketch, _Params.z);
		if (_Params.y == 2.0) color = _Params.z * sketch + screenColor;
		return color;
	}

	// World-space strokes (three planar projections)
	float4 FragWorldSpace(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float rawDepth = SampleSceneDepth(uv);
		float3 p = SCPE_WorldPosition(uv, rawDepth) * _Params.w * 0.01;

		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float luminance = SCPE_SRGBToLinear(SCPE_Luminance(screenColor.rgb).xxx).x;
		float inverted = saturate(1.0 - luminance);

		float2 strokesYZ = SAMPLE_TEXTURE2D(_Strokes, sampler_LinearRepeat, p.yz).rg;
		float2 strokesXZ = SAMPLE_TEXTURE2D(_Strokes, sampler_LinearRepeat, p.xz).rg;
		float2 strokesXY = SAMPLE_TEXTURE2D(_Strokes, sampler_LinearRepeat, p.xy).rg;
		float sketch = (Hatch(strokesXY, luminance, inverted) + (Hatch(strokesXZ, luminance, inverted) + Hatch(strokesYZ, luminance, inverted))) * 0.33;
		if (SCPE_IsSky(rawDepth)) sketch = 1.0;

		return float4(BlendSketch(screenColor.rgb, sketch), screenColor.a);
	}

	// Screen-space strokes
	float4 FragScreenSpace(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 strokesUV = float2(uv.x * (_ScreenParams.x / _ScreenParams.y), uv.y) * _Params.w;
		float2 strokes = SAMPLE_TEXTURE2D(_Strokes, sampler_LinearRepeat, strokesUV).rg;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float luminance = SCPE_SRGBToLinear(SCPE_Luminance(screenColor.rgb).xxx).x;
		float inverted = saturate(1.0 - luminance);
		float sketch = Hatch(strokes, luminance, inverted);
		return float4(BlendSketch(screenColor.rgb, sketch), screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragWorldSpace
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragScreenSpace
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
