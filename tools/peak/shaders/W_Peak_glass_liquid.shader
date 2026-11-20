// W/Peak_glass_liquid: translated from PEAK's D3D11 programs (Shader Graph, Unlit target).
// Liquid inside a bottle: mesh pushed 0.1 inward along the normal, a wobbling fill line
// (world-space noise), bubbles, back faces = _TopColor, then PEAK's sky fog subgraph.
// Differences from the original:
//  - DBuffer decals (_DBUFFER_MRT3) left out, as are DOTS variants.
//  - MotionVectors pass left out.
Shader "W/Peak_glass_liquid" {
	Properties {
		_WiggleScale ("Wiggle Scale", Float) = 0.1
		_WiggleSpeed ("Wiggle Speed", Float) = 0.1
		_WiggleAmount ("Wiggle Amount", Float) = 0.1
		_Interactable ("_Interactable", Float) = 0
		[Toggle( _INTERACTABLE_ON )] _INTERACTABLE ("INTERACTABLE", Float) = 0
		_NoiseTexture ("Noise Texture", 2D) = "white" {}
		_BubbleTexture ("Bubble Texture", 2D) = "black" {}
		[HDR] _Color ("Color", Vector) = (1,0,0,0)
		[HDR] _baseColor ("base Color", Vector) = (1,0,0,0)
		[HDR] _EdgeColor ("Edge Color", Vector) = (1,0,0,0)
		[HDR] _TopColor ("Top Color", Vector) = (1,0,0,0)
		_FillLine ("Fill Line", Float) = 0
		_Tint ("Tint", Vector) = (1,1,1,1)
		_edgetightness ("edge tightness", Range(0, 1)) = 0
		_BubbleScroll ("Bubble Scroll", Vector) = (0,0,0,0)
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry" "UniversalMaterialType" = "Unlit" }

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _baseColor;
			float4 _Color;
			float4 _BubbleTexture_ST;
			float4 _EdgeColor;
			float4 _TopColor;
			float4 _Tint;
			float2 _BubbleScroll;
			float _FillLine;
			float _WiggleScale;
			float _WiggleSpeed;
			float _WiggleAmount;
			float _edgetightness;
			float _Interactable;
		CBUFFER_END

		TEXTURE2D(_NoiseTexture); SAMPLER(sampler_NoiseTexture);
		TEXTURE2D(_BubbleTexture); SAMPLER(sampler_BubbleTexture);

		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
		#include "Assets/MCWeb/Shaders/PeakSurfaceB.hlsl"

		float3 LiquidShrink(float3 positionOS, float3 normalOS)
		{
			return positionOS - normalOS * 0.1;
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForwardOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma shader_feature_local_fragment _INTERACTABLE_ON

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 uv0 : TEXCOORD2;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(LiquidShrink(v.positionOS.xyz, v.normalOS));
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xyz, 0);
				return o;
			}

			float4 frag(Varyings i, FRONT_FACE_TYPE face : FRONT_FACE_SEMANTIC) : SV_Target {
				// bubbles
				float2 buv = i.uv0.xy * _BubbleTexture_ST.xy + _BubbleTexture_ST.zw + _Time.y * _BubbleScroll;
				float bubbles = SAMPLE_TEXTURE2D(_BubbleTexture, sampler_BubbleTexture, buv).r
					* SAMPLE_TEXTURE2D(_BubbleTexture, sampler_BubbleTexture, buv * 0.5).r;

				// fill line with a noise wobble
				float h = i.positionWS.y - UNITY_MATRIX_M._m13 + _FillLine;
				float noise = SAMPLE_TEXTURE2D(_NoiseTexture, sampler_NoiseTexture,
					i.positionWS.xz * _WiggleScale + _TimeParameters.x * _WiggleSpeed).r;
				h = noise * (noise * _WiggleAmount * 1.1 + h);
				float fill = saturate(h * 4.0 + 0.5);
				float edge = PeakB_Smooth01(saturate((h * 4.0 + 1.0 - _edgetightness) / (1.0 - _edgetightness)));

				float3 col = lerp(_baseColor.rgb, _Color.rgb, fill) + (edge + bubbles) * _EdgeColor.rgb;
				col = IS_FRONT_VFACE(face, true, false) ? col : _TopColor.rgb;
				float3 rgb = col * _Tint.rgb;

				float3 n = normalize(i.normalWS);
			#if defined(_INTERACTABLE_ON)
				rgb += PeakB_InteractableGlow(i.positionCS, i.positionWS, n) * _Interactable * PeakB_InteractableColor;
			#endif

				float3 viewDir = GetWorldSpaceNormalizeViewDir(i.positionWS);
				float4 lv = PeakB_LightVolume(i.positionWS, n);
				PeakBFog fog = PeakB_Fog(i.positionWS, n, viewDir, lv, true, 0.0);
				rgb = lerp(rgb, fog.color, fog.amount);
				return float4(rgb, 1.0);
			}
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode" = "DepthOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; };
			struct Varyings { float4 positionCS : SV_POSITION; };

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionCS = TransformObjectToHClip(LiquidShrink(v.positionOS.xyz, v.normalOS));
				return o;
			}
			float4 frag(Varyings i) : SV_Target {
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode" = "DepthNormalsOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; };
			struct Varyings { float4 positionCS : SV_POSITION; float3 normalWS : TEXCOORD0; };

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionCS = TransformObjectToHClip(LiquidShrink(v.positionOS.xyz, v.normalOS));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				return o;
			}
			float4 frag(Varyings i) : SV_Target {
				return float4(normalize(i.normalWS), 0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
