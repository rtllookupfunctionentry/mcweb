// "UI/Procedural UI Image", translated from PEAK's D3D11 programs (built-in pipeline uGUI shader)
// for URP / WebGL 2. Rounded-rectangle / outline mask from per-vertex data:
// TEXCOORD1 = width/height, TEXCOORD2 = 4 corner radii packed two per float (16 bit each),
// TEXCOORD3 = x line weight, y pixel-world scale.
Shader "UI/Procedural UI Image" {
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
			TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);

			struct Attributes {
				float4 positionOS : POSITION;
				float4 color : COLOR;
				float2 uv0 : TEXCOORD0;
				float2 uv1 : TEXCOORD1; // width, height
				float2 uv2 : TEXCOORD2; // packed radii
				float2 uv3 : TEXCOORD3; // line weight, pixel world scale
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float4 color : COLOR;
				float4 worldPosition : TEXCOORD0;
				float4 radius : TEXCOORD1;
				float4 uvWH : TEXCOORD2; // xy = uv, zw = width/height
				float2 lineScale : TEXCOORD4; // x = line weight, y = pixel world scale
			};

			float2 DecodeFloatToVector2(float v)
			{
				float2 f = frac(v * float2(1.0, 65535.0));
				f.x -= f.y * (1.0 / 65535.0);
				return f;
			}

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				o.color = v.color * _Color;
				o.worldPosition = v.positionOS;
				float minSide = min(v.uv1.x, v.uv1.y);
				o.radius = float4(DecodeFloatToVector2(v.uv2.x), DecodeFloatToVector2(v.uv2.y)) * minSide;
				o.uvWH = float4(TRANSFORM_TEX(v.uv0, _MainTex), v.uv1);
				o.lineScale = float2(v.uv3.x * minSide * 0.5, clamp(v.uv3.y, 0.0, 2048.0));
				return o;
			}

			// Distance to the rounded rectangle's edge.
			float Visible(float2 pos, float4 r, float2 wh)
			{
				float4 p = float4(pos, wh.x - pos.x, wh.y - pos.y);
				float v = min(min(min(p.x, p.y), p.z), p.w);
				bool4 b = bool4(all(p.xw < r.x), all(p.zw < r.y), all(p.zy < r.z), all(p.xy < r.w));
				float4 vis = r - float4(length(p.xw - r.x), length(p.zw - r.y), length(p.zy - r.z), length(p.xy - r.w));
				float4 fb = float4(b);
				float4 foo = min(fb * max(vis, 0.0), v) + (1.0 - fb) * v;
				float anyB = any(b) ? 1.0 : 0.0;
				return anyB * min(min(min(foo.x, foo.y), foo.z), foo.w) + v * (1.0 - anyB);
			}

			half4 frag(Varyings i) : SV_Target
			{
				float4 color = (SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, i.uvWH.xy) + _TextureSampleAdd) * i.color;
			#if defined(UNITY_UI_CLIP_RECT)
				color.a *= PeakUiStepClip(i.worldPosition.xy, _ClipRect);
			#endif
			#if defined(UNITY_UI_ALPHACLIP)
				clip(color.a - 0.001);
			#endif
				float lineWeight = i.lineScale.x;
				float pixelWorldScale = i.lineScale.y;
				float l = (lineWeight + 1.0 / pixelWorldScale) * 0.5;
				float d = Visible(i.uvWH.xy * i.uvWH.zw, i.radius, i.uvWH.zw);
				color.a *= saturate((l - abs(l - d)) * pixelWorldScale);
				if (color.a <= 0.0)
					discard;
				return color;
			}
			ENDHLSL
		}
	}
	Fallback Off
}
