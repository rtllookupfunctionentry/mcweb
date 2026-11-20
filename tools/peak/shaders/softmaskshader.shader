// "UI Extensions/SoftMaskShader", translated from PEAK's D3D11 programs (built-in pipeline uGUI
// shader) for URP / WebGL 2. The mask UV is the object-space vertex position through
// _AlphaMask_ST; outside [0,1] the pixel is hidden unless _NoOuterClip is set.
// _UseAlphaClip, _FlipAlphaMask and _NoOuterClip are integer uniforms in the original (ine/ieq).
Shader "UI Extensions/SoftMaskShader" {
	Properties {
		[PerRendererData] _MainTex ("Sprite Texture", 2D) = "white" {}
		_Color ("Tint", Vector) = (1,1,1,1)
		_StencilComp ("Stencil Comparison", Float) = 8
		_Stencil ("Stencil ID", Float) = 0
		_StencilOp ("Stencil Operation", Float) = 0
		_StencilWriteMask ("Stencil Write Mask", Float) = 255
		_StencilReadMask ("Stencil Read Mask", Float) = 255
		_ColorMask ("Color Mask", Float) = 15
		_AlphaMask ("AlphaMask - Must be Wrapped", 2D) = "white" {}
		_CutOff ("CutOff", Float) = 0
		[MaterialToggle] _HardBlend ("HardBlend", Float) = 0
		_FlipAlphaMask ("Flip Alpha Mask", Float) = 0
		_NoOuterClip ("Outer Clip", Float) = 0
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
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

			// $Globals in the original order
			float4 _Color;
			float4 _TextureSampleAdd;
			int _UseAlphaClip;
			int _FlipAlphaMask;
			float4 _AlphaMask_ST;
			float _CutOff;
			float _HardBlend;
			int _NoOuterClip;
			TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
			TEXTURE2D(_AlphaMask); SAMPLER(sampler_AlphaMask);

			struct Attributes {
				float3 positionOS : POSITION;
				float4 color : COLOR;
				float2 uv : TEXCOORD0;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float4 color : COLOR;
				float4 uv : TEXCOORD0; // xy = sprite uv, zw = mask uv
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionCS = TransformObjectToHClip(v.positionOS);
				o.color = v.color * _Color;
				o.uv = float4(v.uv, v.positionOS.xy * _AlphaMask_ST.xy + _AlphaMask_ST.zw);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				float4 color = (SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, i.uv.xy) + _TextureSampleAdd) * i.color;
				float2 maskUV = i.uv.zw;
				bool inside = all(maskUV >= 0.0) && all(maskUV <= 1.0);
				if (!inside && _NoOuterClip == 0)
				{
					color.a = 0.0;
				}
				else
				{
					float m = SAMPLE_TEXTURE2D(_AlphaMask, sampler_AlphaMask, maskUV).a;
					float v = (_CutOff >= m) ? 0.0 : ((_HardBlend != 0.0) ? 1.0 : m);
					v = (_FlipAlphaMask == 1) ? 1.0 - v : v;
					color.a *= v;
				}
				if (_UseAlphaClip != 0 && color.a - 0.001 < 0.0)
					discard;
				return color;
			}
			ENDHLSL
		}
	}
	Fallback Off
}
