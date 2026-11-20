// "UI_Eye" (Amplify UI shader), translated from PEAK's D3D11 programs for URP / WebGL 2.
// Draws an eye from the sprite's channels with anti-aliased edges (value / fwidth):
// green < 0.5 = dark blue iris, green < 0.2 = cream white, blue > 0.5 = bright highlight,
// alpha = saturate(blue mask + red). Premultiplied output. The vertex colour is not used.
// Colour constants are the 6-decimal values printed by the disassembler.
Shader "UI_Eye" {
	Properties {
		[PerRendererData] _MainTex ("Sprite Texture", 2D) = "white" {}
		_Color ("Tint", Vector) = (1,1,1,1)
		_StencilComp ("Stencil Comparison", Float) = 8
		_Stencil ("Stencil ID", Float) = 0
		_StencilOp ("Stencil Operation", Float) = 0
		_StencilWriteMask ("Stencil Write Mask", Float) = 255
		_StencilReadMask ("Stencil Read Mask", Float) = 255
		_ColorMask ("Color Mask", Float) = 15
		[Toggle(UNITY_UI_ALPHACLIP)] _UseUIAlphaClip ("Use Alpha Clip", Float) = 0
	}
	SubShader {
		Tags { "Queue"="Transparent" "IgnoreProjector"="True" "RenderType"="Transparent" "PreviewType"="Plane" "CanUseSpriteAtlas"="True" }
		LOD 0

		Pass {
			Name "Default"
			Stencil {
				Ref [_Stencil]
				Comp [_StencilComp]
				Pass [_StencilOp]
				ReadMask [_StencilReadMask]
				WriteMask [_StencilWriteMask]
			}
			Blend One OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest [unity_GUIZTestMode]
			Cull Off
			ColorMask [_ColorMask]

			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_local _ UNITY_UI_CLIP_RECT
			#pragma multi_compile_local _ UNITY_UI_ALPHACLIP
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
			#define PEAK_UIH_UI
			#include "Assets/MCWeb/Shaders/PeakUiH.hlsl"

			float4 _Color;
			TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);

			struct Attributes {
				float4 positionOS : POSITION;
				float4 color : COLOR;
				float2 uv : TEXCOORD0;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float4 color : COLOR;
				float2 uv : TEXCOORD0;
				float4 worldPosition : TEXCOORD1;
				float4 mask : TEXCOORD2;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				o.color = v.color * _Color;
				o.uv = v.uv;
				o.worldPosition = v.positionOS;
				o.mask = PeakUiMaskVS(v.positionOS.xyz, o.positionCS);
				return o;
			}

			// anti-aliased step: saturate(x / fwidth(x))
			float AAStep(float x) { return saturate(x / fwidth(x)); }

			half4 frag(Varyings i) : SV_Target
			{
				float4 tex = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, i.uv);
				float iris = AAStep(0.5 - tex.g);
				float white = AAStep(0.2 - tex.g);
				float3 color = iris * float3(0.137285, 0.158806, 0.195784) + float3(0.003553, 0.003883, 0.045394);
				color = lerp(color, float3(1.0, 0.905607, 0.752408), white);
				float highlight = AAStep(tex.b - 0.5);
				float shape = AAStep(tex.b - 0.001);
				color = lerp(color, highlight * 4.594794, shape);
				float alpha = saturate(shape + tex.r);
			#if defined(UNITY_UI_CLIP_RECT)
				alpha *= PeakUiMaskPS(i.mask);
			#endif
			#if defined(UNITY_UI_ALPHACLIP)
				clip(alpha - 0.001);
			#endif
				return half4(color * alpha, alpha);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
