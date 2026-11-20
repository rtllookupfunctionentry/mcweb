// PEAK "Laser" (Shader Graph Unlit, transparent), translated from the game's
// D3D11 programs for WebGL 2. A scrolling texture plus a band across uv0.y,
// stepped at _Step into a hard-edged beam; colour from _Color2 at the edges
// to _Color at the centre. Vertex colour .r scales the alpha.
Shader "Laser" {
	Properties {
		[HDR] _Color ("Color", Vector) = (0,0,0,1)
		_TextureSample0 ("Texture Sample 0", 2D) = "white" {}
		_Step ("Step", Float) = 0
		_1 ("1", Float) = 0
		_Tiling ("Tiling", Float) = 0
		[RemapSliders] _TexRemap ("TexRemap", Vector) = (0,0,0,0)
		_Color2 ("Color2", Vector) = (0,0,0,1)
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
			float3 _Color2;
			float3 _Color;
			float2 _TexRemap;
			float _Step;
			float _Tiling;
			float _1;
		CBUFFER_END

		TEXTURE2D(_TextureSample0); SAMPLER(sampler_TextureSample0);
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
				// _1 is the scroll speed along x.
				float tex = SAMPLE_TEXTURE2D(_TextureSample0, sampler_TextureSample0, uv * _Tiling + float2(_TimeParameters.x * _1, 0.0)).r;
				tex = lerp(_TexRemap.x, _TexRemap.y, tex);
				float band = 1.0 - abs(0.5 - uv.y) * 2.0;
				float a = ((tex + band) >= _Step) ? 1.0 : 0.0;
				float b2 = band * band;
				float3 col = lerp(_Color2, _Color, b2 * b2 * band);
				return float4(col, a * i.color.r);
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
