// PEAK "FuckassAdditive" (Shader Graph Unlit, additive), translated from the
// game's D3D11 programs for WebGL 2: texture * vertex colour * _Color, an
// optional fresnel, a soft-particle fade, faded out by PEAK's sky fog amount.
Shader "FuckassAdditive" {
	Properties {
		_Tex ("Tex", 2D) = "white" {}
		[HDR] _Color ("Color", Vector) = (0,0,0,0)
		[Toggle] _Fresnel ("Fresnel", Float) = 0
		[RemapSliders] _FresnelRange ("Fresnel Range", Vector) = (0,1,0,0)
		_FogDistanceOffset ("Fog Distance Offset", Float) = 0
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[ToggleUI] [HideInInspector] _AddPrecomputedVelocity ("Add Precomputed Velocity", Float) = 1
		[HideInInspector] _XRMotionVectorsPass ("_XRMotionVectorsPass", Float) = 1
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Tex_ST;
			float4 _Color;
			float2 _FresnelRange;
			float _Fresnel;
			float _FogDistanceOffset;
		CBUFFER_END

		TEXTURE2D(_Tex); SAMPLER(sampler_Tex);
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend One One, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS   : NORMAL;
				float4 tangentOS  : TANGENT;
				float4 color      : COLOR;
				float4 uv0        : TEXCOORD0;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS   : TEXCOORD1;
				float4 color      : COLOR;
				float4 uv0        : TEXCOORD3;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.color = v.color;
				o.uv0 = float4(v.uv0.xyz, 0);
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				float3 N = normalize(i.normalWS);
				float3 viewDir = GetWorldSpaceNormalizeViewDir(i.positionWS);
				PeakEFog fog = PeakE_Fog(i.positionWS, N, viewDir, float4(0, 0, 0, 0), _FogDistanceOffset);

				float fresnel = min(pow(1.0 - dot(N, viewDir), 2.42), 1.0);
				fresnel = (_Fresnel != 0.0) ? lerp(_FresnelRange.x, _FresnelRange.y, fresnel) : 1.0;
				float3 tex = SAMPLE_TEXTURE2D(_Tex, sampler_Tex, i.uv0.xy * _Tex_ST.xy + _Tex_ST.zw).rgb;
				float3 color = fresnel * (tex * i.color.rgb * _Color.rgb * i.color.a);
				float depthFade = saturate((PeakE_SceneEyeDepth(i.positionCS) - PeakE_FragEyeDepth(i.positionCS)) * 2.0);
				color = color * depthFade * 0.5;
				return float4((1.0 - fog.amount) * color, 1.0);
			}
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
			#pragma vertex PeakE_DepthVert
			#pragma fragment PeakE_ZeroFrag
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
			#pragma vertex PeakE_DepthVert
			#pragma fragment PeakE_DepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
