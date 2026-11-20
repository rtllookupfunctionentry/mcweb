// "Scouts/UI_Rope" (Amplify UI shader), translated from PEAK's D3D11 programs for URP / WebGL 2.
// Samples _TextureSample3 along the rope; without _ENDCAP_ON the vertex alpha (in 1/255 steps)
// scrolls the texture along u. _RADIAL_ON wraps the texture around the centre (10 repeats,
// v from the radius remapped by _UV_X_Remap). The global "Invert" blends to (1 - 2c.rgb, c.a).
// The _ENDCAP_ON + _RADIAL_ON combination was not in the dumped variants; it is composed from
// the two (radial uv without the vertex-alpha offset).
Shader "Scouts/UI_Rope" {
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
		_TextureSample3 ("Texture Sample 3", 2D) = "white" {}
		_UV_X_Remap ("UV_X_Remap", Vector) = (0,0,0,0)
		[Toggle( _RADIAL_ON )] _Radial ("Radial", Float) = 0
		[Toggle( _ENDCAP_ON )] _Endcap ("Endcap", Float) = 0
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
			#pragma shader_feature_local _RADIAL_ON
			#pragma shader_feature_local _ENDCAP_ON
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
			#define PEAK_UIH_UI
			#include "Assets/MCWeb/Shaders/PeakUiH.hlsl"

			float4 _Color;
			float4 _UV_X_Remap;
			float Invert;
			TEXTURE2D(_TextureSample3); SAMPLER(sampler_TextureSample3);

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

			half4 frag(Varyings i) : SV_Target
			{
			#if defined(_RADIAL_ON)
				float2 p = i.uv * 2.0 - 1.0;
				float u = frac((atan2(p.x, p.y) * 0.159155 + 0.5) * 10.0);
				float v = saturate((length(p) - _UV_X_Remap.x) * (_UV_X_Remap.w - _UV_X_Remap.z) / (_UV_X_Remap.y - _UV_X_Remap.x) + _UV_X_Remap.z);
			#else
				float u = i.uv.x;
				float v = i.uv.y;
			#endif
			#if !defined(_ENDCAP_ON)
				u += round(i.color.a * 255.0) * (1.0 / 255.0);
			#endif
				float4 c = SAMPLE_TEXTURE2D(_TextureSample3, sampler_TextureSample3, float2(u, v)) * float4(i.color.rgb, 1.0);
				float4 color = lerp(c, float4(1.0 - 2.0 * c.rgb, c.a), Invert);
			#if defined(UNITY_UI_CLIP_RECT)
				color.a *= PeakUiMaskPS(i.mask);
			#endif
			#if defined(UNITY_UI_ALPHACLIP)
				clip(color.a - 0.001);
			#endif
				return half4(color.rgb * color.a, color.a);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
