// PEAK "BalloonRope" (Shader Graph Unlit, opaque, alpha clip), translated from
// the game's D3D11 programs for WebGL 2. A flat _Color, dithered away (4x4
// Bayer, Shader Graph's Dither node) close to the camera between _FadeOffset
// and _FadeOffset + _FadeLength past the near plane. The clip was compiled
// into every shipped variant, so it is always on here.
Shader "BalloonRope" {
	Properties {
		_Color ("Color", Vector) = (1,1,1,1)
		_FadeOffset ("FadeOffset", Float) = 0
		_FadeLength ("FadeLength", Float) = 0
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Opaque" "Queue"="Geometry" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Color;
			float _FadeLength;
			float _FadeOffset;
		CBUFFER_END

		// 1 where the pixel survives the distance dither, else 0.
		float BalloonRopeDither(float4 positionCS, float eyeDepth) {
			static const float thresholds[16] = { 1, 9, 3, 11, 13, 5, 15, 7, 4, 12, 2, 10, 16, 8, 14, 6 };
			float2 p = GetNormalizedScreenSpaceUV(positionCS) * _ScaledScreenParams.xy * 0.25;
			float2 f = frac(abs(p));
			f = (p >= -p) ? f : -f;
			uint ix = (uint)max(f.x * 4.0, 0.0);
			uint iy = (uint)max(f.y * 4.0, 0.0);
			float thr = thresholds[min(ix + iy * 4u, 15u)] * 0.0625;
			float fade = saturate((eyeDepth - _ProjectionParams.y - _FadeOffset) / _FadeLength * 1.00001);
			return (fade >= thr) ? 1.0 : 0.0;
		}

		// Shader Graph's alpha clip of the dither (+-0.5), sharpened when
		// alpha-to-coverage is on.
		void BalloonRopeClip(float keep) {
			float x = keep > 0.5 ? 0.5 : -0.5;
			float w = abs(ddx(keep)) + abs(ddy(keep));
			float sharp = saturate((x - w * 0.5) / max(w, 0.0001) + 1.0) - 0.0001;
			clip((_AlphaToMaskAvailable != 0.0) ? sharp : x);
		}

		struct BalloonRopeAttributes {
			float4 positionOS : POSITION;
			float3 normalOS   : NORMAL;
			float4 tangentOS  : TANGENT;
		};

		struct BalloonRopeVaryings {
			float4 positionCS : SV_POSITION;
			float3 normalWS   : TEXCOORD0;
			float  eyeDepth   : TEXCOORD1;
		};

		BalloonRopeVaryings BalloonRopeVert(BalloonRopeAttributes v) {
			BalloonRopeVaryings o;
			float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
			o.positionCS = TransformWorldToHClip(positionWS);
			o.normalWS = TransformObjectToWorldNormal(v.normalOS);
			o.eyeDepth = -TransformWorldToView(positionWS).z;
			return o;
		}

		BalloonRopeVaryings BalloonRopeShadowVert(BalloonRopeAttributes v) {
			BalloonRopeVaryings o = BalloonRopeVert(v);
			float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
			float4 positionCS = PeakE_ShadowBiasedHClip(positionWS, o.normalWS);
		#if UNITY_REVERSED_Z
			positionCS.z = min(positionCS.z, UNITY_NEAR_CLIP_VALUE);
		#else
			positionCS.z = max(positionCS.z, UNITY_NEAR_CLIP_VALUE);
		#endif
			o.positionCS = positionCS;
			return o;
		}

		half4 BalloonRopeFrag(BalloonRopeVaryings i) : SV_Target {
			float keep = BalloonRopeDither(i.positionCS, i.eyeDepth);
			BalloonRopeClip(keep);
			return half4(_Color.rgb, (_AlphaToMaskAvailable != 0.0) ? keep : 1.0);
		}

		half4 BalloonRopeZeroFrag(BalloonRopeVaryings i) : SV_Target {
			BalloonRopeClip(BalloonRopeDither(i.positionCS, i.eyeDepth));
			return 0;
		}

		half4 BalloonRopeDepthNormalsFrag(BalloonRopeVaryings i) : SV_Target {
			clip(BalloonRopeDither(i.positionCS, i.eyeDepth) - 0.5);
			return half4(normalize(i.normalWS), 0.0);
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex BalloonRopeVert
			#pragma fragment BalloonRopeFrag
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode"="ShadowCaster" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex BalloonRopeShadowVert
			#pragma fragment BalloonRopeZeroFrag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode"="DepthOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex BalloonRopeVert
			#pragma fragment BalloonRopeZeroFrag
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex BalloonRopeVert
			#pragma fragment BalloonRopeDepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
