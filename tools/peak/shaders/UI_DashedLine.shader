// "UI_DashedLine" (Amplify UI shader), translated from PEAK's D3D11 programs for URP / WebGL 2.
// Screen-space dashes: x = (screenX * _Skew * aspect + screenY) * _Scale, dash where
// fmod(x, 1) <= _Float2, faded towards the line's edges (uv.y). Premultiplied vertex colour.
Shader "UI_DashedLine" {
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
		_Scale ("Scale", Float) = 1
		_Skew ("Skew", Float) = 0
		_Float2 ("Float 2", Range(0, 1)) = 0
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
			float _Skew;
			float _Scale;
			float _Float2;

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
				float4 screenPos : TEXCOORD3;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				o.color = v.color * _Color;
				o.uv = v.uv;
				o.worldPosition = v.positionOS;
				o.mask = PeakUiMaskVS(v.positionOS.xyz, o.positionCS);
				o.screenPos = ComputeScreenPos(o.positionCS);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				float2 screen = i.screenPos.xy / i.screenPos.w;
				float x = (screen.x * _Skew * (_ScreenParams.x / _ScreenParams.y) + screen.y) * _Scale;
				float dash = step(fmod(x, 1.0), _Float2);
				float alpha = saturate(abs(0.5 - i.uv.y) * -5.0 + 2.0) * dash;
			#if defined(UNITY_UI_CLIP_RECT)
				alpha *= PeakUiMaskPS(i.mask);
			#endif
			#if defined(UNITY_UI_ALPHACLIP)
				clip(alpha - 0.001);
			#endif
				return half4(alpha * i.color.rgb, alpha);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
