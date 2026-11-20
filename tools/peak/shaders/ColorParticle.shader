// PEAK "ColorParticle" (Shader Graph Unlit, transparent), translated from the
// game's D3D11 programs for WebGL 2: a flat _HazeColor disc whose alpha is a
// scrolling, self-distorted noise with a soft-particle depth fade.
Shader "ColorParticle" {
	Properties {
		_DistortTex ("Distort Tex", 2D) = "white" {}
		[HDR] _HazeColor ("Haze Color", Vector) = (0,0,0,0)
		_TextureScroll ("Texture Scroll", Vector) = (0,0,0,0)
		_DepthFade ("DepthFade", Float) = 3
		_Scale ("Scale", Float) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _HazeColor;
			float2 _TextureScroll;
			float _DepthFade;
			float _Scale;
		CBUFFER_END

		TEXTURE2D(_DistortTex); SAMPLER(sampler_DistortTex);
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
				float depthFade = min(abs((PeakE_SceneEyeDepth(i.positionCS) - PeakE_FragEyeDepth(i.positionCS)) / _DepthFade), 1.0);
				float circle = 1.0 - min(length(i.uv0.xy - 0.5) * 2.0, 1.0);
				float alpha = depthFade * circle * i.color.a;
				float2 uv = i.uv0.xy * _Scale;
				float n = SAMPLE_TEXTURE2D(_DistortTex, sampler_DistortTex, t * 1.5 * _TextureScroll + uv).r;
				float n2 = SAMPLE_TEXTURE2D(_DistortTex, sampler_DistortTex, t * _TextureScroll + uv + n * 0.1).r;
				return float4(_HazeColor.rgb, saturate(n2 * alpha * _HazeColor.a));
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
