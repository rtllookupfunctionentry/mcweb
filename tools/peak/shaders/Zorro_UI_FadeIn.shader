// "Zorro/UI/FadeIn", translated from PEAK's D3D11 programs (built-in pipeline uGUI shader) for
// URP / WebGL 2. Vertex colour with the sprite's alpha, wiped in diagonally by _FadeTime.
Shader "Zorro/UI/FadeIn" {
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
		_FadeTime ("Fade Time", Float) = 0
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
			Blend SrcAlpha OneMinusSrcAlpha, SrcAlpha OneMinusSrcAlpha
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
			float4 _MainTex_ST;
			float _FadeTime;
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
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				o.color = v.color * _Color;
				o.uv = TRANSFORM_TEX(v.uv, _MainTex);
				o.worldPosition = v.positionOS;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				float alpha = (SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, i.uv).a + _TextureSampleAdd.a) * i.color.a;
			#if defined(UNITY_UI_CLIP_RECT)
				alpha *= PeakUiStepClip(i.worldPosition.xy, _ClipRect);
			#endif
			#if defined(UNITY_UI_ALPHACLIP)
				clip(alpha - 0.001);
			#endif
				float t = saturate(((i.uv.x * i.uv.y) * 0.4 + i.uv.y - (_FadeTime * 1.1 - 0.04)) * 25.0);
				float fade = 1.0 - t * t * (3.0 - 2.0 * t);
				return half4(i.color.rgb, alpha * fade);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
