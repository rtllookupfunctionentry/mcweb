// PEAK "BulletTrail" (Shader Graph Unlit, transparent), translated from the
// game's D3D11 programs for WebGL 2. A trail texture tinted by the vertex
// colour, faded across the trail's width and at its start.
Shader "BulletTrail" {
	Properties {
		_Texture ("Texture", 2D) = "white" {}
		[HDR] _Color ("Color", Vector) = (0,0,0,0)
		_TextureInfluence ("TextureInfluence", Range(0, 1)) = 1
		[RemapSliders] _AlphaRemap ("AlphaRemap", Vector) = (0,0,0,0)
		_TextureAlpha ("TextureAlpha", Float) = 0
		_Opacity ("Opacity", Range(0, 1)) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[ToggleUI] [HideInInspector] _ReceiveShadows ("Receive Shadows", Float) = 1
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Color;
			float4 _Texture_ST;
			float2 _AlphaRemap;
			float _TextureInfluence;
			float _TextureAlpha;
			float _Opacity;
		CBUFFER_END

		TEXTURE2D(_Texture); SAMPLER(sampler_Texture);
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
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
				float4 uv0        : TEXCOORD0;
				float4 color      : COLOR;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS   : TEXCOORD1;
				float4 uv0        : TEXCOORD3;
				float4 color      : COLOR;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xy, 0, 0);
				o.color = v.color;
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				float2 uv = i.uv0.xy;
				float band = (1.0 - abs(0.5 - uv.y) * 2.0) * saturate(uv.x);
				float4 tex = SAMPLE_TEXTURE2D(_Texture, sampler_Texture, uv * _Texture_ST.xy + _Texture_ST.zw);
				float4 col = lerp(1.0, tex, _TextureInfluence) * (i.color * _Color);
				float a = col.a * band + tex.r * _TextureAlpha;
				a = PeakE_SS(saturate((a - _AlphaRemap.x) / (_AlphaRemap.y - _AlphaRemap.x)));
				return float4(col.rgb, saturate(a * _Opacity));
			}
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
			#pragma vertex PeakE_ShadowVert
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
