// Hidden/SC Post Effects/Edge Detection: translated from PEAK's D3D11 programs.
// (Pass names: the dump shows them in single quotes, 'Edge Detection: ...';
// kept without the quotes. The passes are drawn by index.)
Shader "Hidden/SC Post Effects/Edge Detection" {
	Properties {
	}
	HLSLINCLUDE
	#define SCPE_NORMALS
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float4 _MainTex_TexelSize;
	float4 _Sensitivity;     // x = depth, y = normals
	float _BackgroundFade;
	float _EdgeSize;
	float4 _EdgeColor;
	float _EdgeOpacity;
	float _Exponent;
	float _Threshold;
	float4 _FadeParams;      // x = start, y = end, z = 1: invert, w = enabled
	float4 _SobelParams;     // x = 1: thin edges (max with the centre depth)

	// Depth as compared by the depth-normals passes: Linear01Depth, scaled by
	// 1/255 when the normals come from the normals texture (the D3D11 code
	// does this; the _RECONSTRUCT_NORMAL variant compares unscaled depth).
	float EdgeDepth(float2 uv)
	{
		float linearDepth = SCPE_Linear01Depth(SampleSceneDepth(uv));
#if defined(_RECONSTRUCT_NORMAL)
		return linearDepth;
#else
		return linearDepth * (1.0 / 255.0);
#endif
	}

	// 1 when normals and depth of the two samples are similar enough.
	float CheckSame(float2 centerNormal, float centerDepth, float2 sampleNormal, float sampleDepth)
	{
		float2 diff = abs(centerNormal - sampleNormal) * _Sensitivity.y;
		float sameNormal = ((diff.x + diff.y) * _Sensitivity.y < 0.1) ? 1.0 : 0.0;
		float sameDepth = (abs(centerDepth - sampleDepth) * _Sensitivity.x < 0.09 * centerDepth) ? 1.0 : 0.0;
		return sameNormal * sameDepth;
	}

	float DistanceFade(float linearDepth)
	{
		float fade = SCPE_FadeRange(SCPE_FadeDistance(linearDepth), _FadeParams);
		if (_FadeParams.z == 1.0) fade = 1.0 - fade;
		return (_FadeParams.w != 0.0) ? fade : 1.0;
	}

	float4 FragDepthNormals(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float2 offset = _MainTex_TexelSize.xy * _EdgeSize;
		float2 uvA = uv - offset;
		float2 uvB = uv + float2(offset.x, -offset.y);

		float2 normalC = SCPE_SampleNormals(uv).xy * 2.0 - 1.0;
		float depthC = EdgeDepth(uv);
		float2 normalA = SCPE_SampleNormals(uvA).xy * 2.0 - 1.0;
		float depthA = EdgeDepth(uvA);
		float2 normalB = SCPE_SampleNormals(uvB).xy * 2.0 - 1.0;
		float depthB = EdgeDepth(uvB);

		float edge = 1.0 - CheckSame(normalC, depthC, normalA, depthA) * CheckSame(normalC, depthC, normalB, depthB);

		screenColor = lerp(screenColor, 1.0, _BackgroundFade);
		float amount = DistanceFade(depthC) * _EdgeOpacity;
		float3 edgeColor = saturate(lerp(screenColor.rgb, _EdgeColor.rgb, amount));
		return float4(lerp(screenColor.rgb, edgeColor, edge), screenColor.a);
	}

	// Roberts cross over normals + depth
	float4 FragCrossDepthNormals(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float2 offset = _MainTex_TexelSize.xy * _EdgeSize;
		float2 uvA = uv + offset;
		float2 uvB = uv - offset;
		float2 uvC = uv + float2(-offset.x, offset.y);
		float2 uvD = uv + float2(offset.x, -offset.y);

		float2 normalA = SCPE_SampleNormals(uvA).xy * 2.0 - 1.0;
		float depthA = EdgeDepth(uvA);
		float2 normalB = SCPE_SampleNormals(uvB).xy * 2.0 - 1.0;
		float depthB = EdgeDepth(uvB);
		float2 normalC = SCPE_SampleNormals(uvC).xy * 2.0 - 1.0;
		float depthC = EdgeDepth(uvC);
		float2 normalD = SCPE_SampleNormals(uvD).xy * 2.0 - 1.0;
		float depthD = EdgeDepth(uvD);

		float edge = 1.0 - CheckSame(normalA, depthA, normalB, depthB) * CheckSame(normalC, depthC, normalD, depthD);

		screenColor = lerp(screenColor, 1.0, _BackgroundFade);
		float amount = DistanceFade(depthA) * _EdgeOpacity;
		return float4(screenColor.rgb + edge * (amount * (_EdgeColor.rgb - screenColor.rgb)), screenColor.a);
	}

	float SobelDepth(float2 uv)
	{
		return SCPE_Linear01Depth(SampleSceneDepth(uv));
	}

	float4 FragSobel(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 o = _MainTex_TexelSize.xy * _EdgeSize;
		float center = SobelDepth(uv);
		float4 crossDepth = float4(SobelDepth(uv + float2(0.0, o.y)), SobelDepth(uv - float2(o.x, 0.0)),
			SobelDepth(uv + float2(o.x, 0.0)), SobelDepth(uv - float2(0.0, o.y)));
		float4 diagonalDepth = float4(SobelDepth(uv + o), SobelDepth(uv + float2(-o.x, o.y)),
			SobelDepth(uv + float2(o.x, -o.y)), SobelDepth(uv - o));
		if (_SobelParams.x == 1.0)
		{
			crossDepth = (center < crossDepth) ? crossDepth : center;
			diagonalDepth = (center < diagonalDepth) ? diagonalDepth : center;
		}
		crossDepth /= center;
		diagonalDepth -= center;

		float gx = dot(diagonalDepth * float4(1.0, 1.0, -1.0, -1.0) + crossDepth * float4(1.0, 0.0, 0.0, -1.0), 1.0);
		float gy = dot(diagonalDepth * float4(-1.0, 1.0, -1.0, 1.0) + crossDepth * float4(0.0, 1.0, -1.0, 0.0), 1.0);
		float edge = 1.0 - (1.0 - pow(min(sqrt(gx * gx + gy * gy), 1.0), _Exponent));
		if (unity_OrthoParams.w != 0.0) edge = 1.0 - edge;

		float amount = DistanceFade(center) * _EdgeOpacity;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		screenColor = lerp(screenColor, 1.0, _BackgroundFade);
		return float4(screenColor.rgb + edge * (amount * (_EdgeColor.rgb - screenColor.rgb)), screenColor.a);
	}

	float4 FragLuminance(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float amount = DistanceFade(SCPE_Linear01Depth(SampleSceneDepth(uv))) * _EdgeOpacity;
		float4 original = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
		float4 screenColor = lerp(original, 1.0, _BackgroundFade);
		float3 edgeColor = saturate(lerp(screenColor.rgb, _EdgeColor.rgb, amount)) - screenColor.rgb;

		float2 offset = _MainTex_TexelSize.xy * _EdgeSize;
		float3 sampleA = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv - offset).rgb;
		float3 sampleB = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + float2(offset.x, -offset.y)).rgb;
		float3 diff = original.rgb * 2.0 - sampleA - sampleB;
		float edge = (_Threshold >= dot(diff, diff)) ? 0.0 : 1.0;
		return float4(edge * edgeColor + screenColor.rgb, screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Edge Detection: Depth Normals"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragDepthNormals
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			#pragma multi_compile_fragment _ _RECONSTRUCT_NORMAL
			ENDHLSL
		}
		Pass {
			Name "Edge Detection: Cross Depth Normals"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragCrossDepthNormals
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			#pragma multi_compile_fragment _ _RECONSTRUCT_NORMAL
			ENDHLSL
		}
		Pass {
			Name "Edge Detection: Sobel"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragSobel
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Edge Detection: Luminance"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragLuminance
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
