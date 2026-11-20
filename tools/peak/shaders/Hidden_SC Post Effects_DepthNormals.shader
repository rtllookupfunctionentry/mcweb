// Hidden/SC Post Effects/DepthNormals: translated from PEAK's D3D11 programs.
// View-space normals reconstructed from the depth texture (9 taps: centre and
// 1 and 2 texels left/right/up/down, picking the side that continues the
// surface best), output (normal, Linear01Depth).
Shader "Hidden/SC Post Effects/DepthNormals" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	float SampleEyeDepth(float2 uv)
	{
		return SCPE_EyeDepth(SampleSceneDepth(uv));
	}

	// View position from uv + eye depth (unity_CameraProjection, as URP's SSAO).
	float3 ViewPosition(float2 uv, float eyeDepth)
	{
		float2 p11_22 = float2(unity_CameraProjection._11, unity_CameraProjection._22);
		float2 p13_31 = float2(unity_CameraProjection._13, unity_CameraProjection._23);
		return float3((uv * 2.0 - p13_31 - 1.0) / p11_22 * lerp(eyeDepth, 1.0, unity_OrthoParams.w), eyeDepth);
	}

	float4 FragDepthNormals(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float2 texel = _ScreenParams.zw - 1.0;

		float2 uvL1 = uv - float2(texel.x, 0.0);
		float2 uvR1 = uv + float2(texel.x, 0.0);
		float2 uvD1 = uv - float2(0.0, texel.y);
		float2 uvU1 = uv + float2(0.0, texel.y);

		float dC = SampleEyeDepth(uv);
		float dL1 = SampleEyeDepth(uvL1);
		float dL2 = SampleEyeDepth(uv - float2(texel.x * 2.0, 0.0));
		float dR1 = SampleEyeDepth(uvR1);
		float dR2 = SampleEyeDepth(uv + float2(texel.x * 2.0, 0.0));
		float dD1 = SampleEyeDepth(uvD1);
		float dD2 = SampleEyeDepth(uv - float2(0.0, texel.y * 2.0));
		float dU1 = SampleEyeDepth(uvU1);
		float dU2 = SampleEyeDepth(uv + float2(0.0, texel.y * 2.0));

		bool horizontal = abs(dL1 * 2.0 - dL2 - dC) < abs(dR1 * 2.0 - dR2 - dC);
		bool vertical = abs(dD1 * 2.0 - dD2 - dC) < abs(dU1 * 2.0 - dU2 - dC);

		float3 pC = ViewPosition(uv, dC);
		float3 pL = ViewPosition(uvL1, dL1);
		float3 pR = ViewPosition(uvR1, dR1);
		float3 pD = ViewPosition(uvD1, dD1);
		float3 pU = ViewPosition(uvU1, dU1);

		float3 p1 = vertical ? (horizontal ? pD : pR) : (horizontal ? pL : pU);
		float3 p2 = vertical ? (horizontal ? pL : pD) : (horizontal ? pU : pR);
		float3 normal = normalize(cross(p1 - pC, p2 - pC));

		float linearDepth = SCPE_Linear01Depth(SampleSceneDepth(uv));
		return float4(normal, linearDepth);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Depth Normals reconstruction"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragDepthNormals
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
