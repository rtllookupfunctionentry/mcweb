// PEAK "GD/ParticleGeneric" (Shader Graph Unlit, additive, two-sided),
// translated from the game's D3D11 programs for WebGL 2: vertex colour *
// vertex alpha * uv.y.
Shader "GD/ParticleGeneric" {
	Properties {
		[HideInInspector] _AlphaCutoff ("Alpha Cutoff ", Range(0, 1)) = 0.5
		[HideInInspector] _EmissionColor ("Emission Color", Vector) = (1,1,1,1)
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[ToggleOff] [HideInInspector] _ReceiveShadows ("Receive Shadows", Float) = 1
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend One One, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS   : NORMAL;
				float4 uv0        : TEXCOORD0;
				float4 uv1        : TEXCOORD1;
				float4 uv2        : TEXCOORD2;
				float4 color      : COLOR;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float4 color      : COLOR;
				float4 uv0        : TEXCOORD5;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				o.color = v.color;
				o.uv0 = float4(v.uv0.xy, 0, 0);
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				return float4(i.color.a * i.color.rgb * i.uv0.y, 1.0);
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode"="ShadowCaster" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex PeakE_ShadowVertW
			#pragma fragment PeakE_ZeroFrag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode"="DepthOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off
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
			Cull Off

			HLSLPROGRAM
			#pragma vertex PeakE_DepthVert
			#pragma fragment PeakE_DepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
