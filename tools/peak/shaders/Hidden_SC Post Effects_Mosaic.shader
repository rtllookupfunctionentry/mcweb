// Hidden/SC Post Effects/Mosaic: translated from PEAK's D3D11 programs.
// (Pass names: the dump shows them in single quotes; kept without them.)
Shader "Hidden/SC Post Effects/Mosaic" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float4 _Params; // x = size (cells; hex: cell width), y = hex cell height

	float4 FragTriangles(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float size = _Params.x;
		float2 cell = floor(uv * size) / size;
		float2 f = (uv - cell) * size;
		float2 offset;
		offset.x = ((f.x >= 1.0 - f.y) ? 1.0 : 0.0) / size;
		offset.y = ((f.y >= f.x) ? 1.0 : 0.0) / size;
		return SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, cell + offset);
	}

	float4 FragHex(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float sx = _Params.x;
		float sy = _Params.y;

		float cx = floor(uv.x / sx);
		float ys = uv.y - fmod(cx, 2.0) * sy * 0.5;
		float cy = floor(ys * (1.0 / sy));

		float cx2 = (float)((int)cx - 1);
		float localY = ys - cy * sy;
		float upper = (sy * 0.5 < localY) ? 1.0 : 0.0;
		float cy2 = cy - fmod(cx2, 2.0) + upper;

		float edge = abs(0.5 - localY / sy) * (sx * 0.666667);
		float localX = uv.x - cx * sx;
		float2 hexCell = (edge < localX) ? float2(cx, cy) : float2(cx2, cy2);

		float yShift = fmod(hexCell.x, 2.0) * sy * 0.5;
		float2 hexUV = float2(hexCell.x * sx, trunc(hexCell.y) * sy + yShift);
		return SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, hexUV);
	}

	float4 FragCircle(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 aspect = float2(_ScreenParams.y / _ScreenParams.x, _ScreenParams.x / _ScreenParams.y);
		float2 p = float2(uv.x / aspect.x, uv.y);
		float size = _Params.x;
		float2 center = floor(p * size) * (1.0 / size) + (1.0 / size) * 0.5;
		float d = length(p - center) * size;
		float4 color = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, float2(center.x / aspect.y, center.y));
		return (0.45 < d) ? 0.0 : color;
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Mosaic: Triangles"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragTriangles
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Mosaic: Hex"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragHex
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Mosaic: Circle"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragCircle
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
