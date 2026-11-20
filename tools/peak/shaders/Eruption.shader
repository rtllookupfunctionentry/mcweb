// PEAK "Eruption" (Shader Graph Unlit, transparent), translated from the
// game's D3D11 programs for WebGL 2. A distorted scrolling texture coloured by
// two remaps, shaped into a soft disc and faded at intersections; fogged with
// PEAK's sky fog (PeakParticlesE.hlsl). Vertex colour .r offsets the uvs and
// .a scales the texture.
Shader "Eruption" {
	Properties {
		_Opacity ("Opacity", Range(0, 1)) = 1
		[HDR] _Color1 ("Color 1", Vector) = (0,0,0,0)
		[HDR] _Color2 ("Color 2", Vector) = (0,0,0,0)
		[RemapSliders] _C_Remap ("C_Remap", Vector) = (0,1,0,0)
		[RemapSliders] _C_Remap2 ("C_Remap 2", Vector) = (0,1,0,0)
		_C_Remaps ("C_Remaps", Range(0, 1)) = 0
		_Texture ("Texture", 2D) = "white" {}
		_T_Scale ("T_Scale", Float) = 1
		_T_Scroll ("T_Scroll", Vector) = (0,0,0,0)
		_D_Str ("D_Str", Float) = 0
		_D_Scale ("D_Scale", Float) = 1
		_D_Scroll ("D_Scroll", Vector) = (0,0,0,0)
		_A_Shape ("A_Shape", Range(0, 1)) = 0
		[RemapSliders] _A_Remap ("A_Remap", Vector) = (0,1,0,0)
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Color1;
			float4 _Color2;
			float2 _C_Remap;
			float2 _T_Scroll;
			float2 _D_Scroll;
			float2 _C_Remap2;
			float2 _A_Remap;
			float _T_Scale;
			float _D_Scale;
			float _D_Str;
			float _Opacity;
			float _C_Remaps;
			float _A_Shape;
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
				float t = _TimeParameters.x;
				float3 N = normalize(i.normalWS);
				float3 viewDir = GetWorldSpaceNormalizeViewDir(i.positionWS);
				float4 lv = PeakE_SampleLightVolume(i.positionWS + N * 2.0);
				PeakEFog fog = PeakE_Fog(i.positionWS, N, viewDir, lv, 0.0);

				float depth = min(abs((PeakE_SceneEyeDepth(i.positionCS) - PeakE_FragEyeDepth(i.positionCS)) * 0.2), 1.0);

				float2 uv = i.uv0.xy;
				float distort = SAMPLE_TEXTURE2D(_Texture, sampler_Texture, uv * _D_Scale + t * _D_Scroll + i.color.r).r;
				float2 uvT = distort * _D_Str + (uv * _T_Scale + t * _T_Scroll) + i.color.r;
				float tex = SAMPLE_TEXTURE2D(_Texture, sampler_Texture, uvT).r * i.color.a * _Opacity;
				float v = tex * depth;

				float c1 = PeakE_SS(saturate((v - _C_Remap.x) / (_C_Remap.y - _C_Remap.x)));
				float c2 = PeakE_SS(saturate((v - _C_Remap2.x) / (_C_Remap2.y - _C_Remap2.x)));
				float4 col = lerp(_Color1, _Color2, lerp(c1, c2, _C_Remaps));

				// Soft disc: 1 at the centre of uv0, 0 at its edge.
				float disc = 1.0 - min(length(0.5 - uv) * 2.0, 1.0);
				float a = (_A_Shape * (disc - v) + v) * sqrt(disc);
				a = PeakE_SS(saturate((a - _A_Remap.x) / (_A_Remap.y - _A_Remap.x)));

				return float4(lerp(col.rgb, fog.color, fog.amount), col.a * a);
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
