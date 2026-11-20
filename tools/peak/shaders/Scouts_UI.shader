// "Scouts/UI" (Amplify UI shader), translated from PEAK's D3D11 programs for URP / WebGL 2.
// PEAK's "paper" UI: a stepped, noise-wiggled alpha (noise jumps every 1/_WiggleTime s),
// a screen-space paper texture tinted by _TexColor, an optional scrolling texture, and a
// screen-space overlay texture tinted by _OverlayColor. Premultiplied output.
// Only three of the 16 fragment variants were dumped (none, _R_IS_ALPHA_ON, and
// _USE_MAINTEX_ON + _SCROLLING_ON + _VERTEXCOLORTOSCROLLSPEED_ON), so each keyword's effect is
// read from those. _VERTEXCOLOR_A_IS_CLIP_ON is in no dumped variant: it changes nothing here.
Shader "Scouts/UI" {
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
		_Noise ("Noise", 2D) = "white" {}
		_NoiseScale ("NoiseScale", Float) = 0
		_Step ("Step", Float) = 0
		_StepSmooth ("StepSmooth", Float) = 0
		[Toggle( _R_IS_ALPHA_ON )] _R_IS_ALPHA ("R_IS_ALPHA", Float) = 0
		_WiggleTime ("WiggleTime", Float) = 3
		_TextureSample1 ("Texture Sample 1", 2D) = "white" {}
		_TexScale ("TexScale", Float) = 10
		[Toggle( _USE_MAINTEX_ON )] _USE_MAINTEX ("USE_MAINTEX", Float) = 0
		[HDR] _TexColor ("TexColor", Vector) = (0.9246074,0.9433962,0.8870298,1)
		[HDR] _MainTexTint ("MainTexTint", Vector) = (0,0,0,0)
		_AlphaStrength ("AlphaStrength", Float) = 2
		[Toggle( _SCROLLING_ON )] _SCROLLING ("SCROLLING", Float) = 0
		_ScrollSpeed ("ScrollSpeed", Vector) = (0,0,0,0)
		_Tex ("Tex", 2D) = "white" {}
		[Toggle( _VERTEXCOLOR_A_IS_CLIP_ON )] _VERTEXCOLOR_A_IS_CLIP ("VERTEXCOLOR_A_IS_CLIP", Float) = 0
		[Toggle( _VERTEXCOLORTOSCROLLSPEED_ON )] _VERTEXCOLORTOSCROLLSPEED ("VERTEXCOLORTOSCROLLSPEED", Float) = 0
		_NoiseRemap ("NoiseRemap", Float) = 0
		_OverlayTexture ("OverlayTexture", 2D) = "black" {}
		_OverlayColor ("Overlay Color", Vector) = (1,1,1,0)
		_OverlayScale ("Overlay Scale", Vector) = (1,1,0,0)
		[RemapSliders] _OverlaySmoothstep ("Overlay Smoothstep", Vector) = (0,0,0,0)
		_OverlayMotionAmount ("Overlay Motion Amount", Float) = 0
		[Toggle] _FlipOverlay ("Flip Overlay", Float) = 1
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
			#pragma shader_feature_local _R_IS_ALPHA_ON
			#pragma shader_feature_local _USE_MAINTEX_ON
			#pragma shader_feature_local _SCROLLING_ON
			#pragma shader_feature_local _VERTEXCOLORTOSCROLLSPEED_ON
			#pragma shader_feature_local _VERTEXCOLOR_A_IS_CLIP_ON
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
			#define PEAK_UIH_UI
			#include "Assets/MCWeb/Shaders/PeakUiH.hlsl"

			// $Globals (original order)
			float4 _Color;
			float4 _TexColor;
			float _WiggleTime;
			float4 _TextureSample1_TexelSize;
			float _TexScale;
			float4 _ScrollSpeed;
			float4 _MainTexTint;
			float4 _OverlayColor;
			float _FlipOverlay;
			float2 _OverlaySmoothstep;
			float2 _OverlayScale;
			float _OverlayMotionAmount;
			float _Step;
			float _StepSmooth;
			float _AlphaStrength;
			float _NoiseScale;
			float _NoiseRemap;
			TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
			TEXTURE2D(_TextureSample1); SAMPLER(sampler_TextureSample1);
			TEXTURE2D(_Tex); SAMPLER(sampler_Tex);
			TEXTURE2D(_OverlayTexture); SAMPLER(sampler_OverlayTexture);
			TEXTURE2D(_Noise); SAMPLER(sampler_Noise);

			struct Attributes {
				float4 positionOS : POSITION;
				float4 color : COLOR;
				float2 uv : TEXCOORD0;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float4 color : COLOR;
				float2 uv : TEXCOORD0;
				float4 worldPosition : TEXCOORD1; // object-space vertex (uGUI convention)
				float4 mask : TEXCOORD2;
				float4 screenPos : TEXCOORD3;
				float4 positionWS : TEXCOORD4;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(positionWS);
				o.color = v.color * _Color;
				o.uv = v.uv;
				o.worldPosition = v.positionOS;
				o.mask = PeakUiMaskVS(v.positionOS.xyz, o.positionCS);
				o.screenPos = ComputeScreenPos(o.positionCS);
				o.positionWS = float4(positionWS, 0.0);
				return o;
			}

			float Smooth01(float t) { return t * t * (3.0 - 2.0 * t); }

			half4 frag(Varyings i) : SV_Target
			{
				float wiggle = round(_WiggleTime * _Time.y);
			#if defined(_USE_MAINTEX_ON)
				float wiggleScale = 1.0;
				float2 noisePos = i.uv;
			#else
				float wiggleScale = 326.0;
				float2 noisePos = i.positionWS.xy;
			#endif
				float noise = SAMPLE_TEXTURE2D(_Noise, sampler_Noise, (wiggle * wiggleScale + noisePos) * _NoiseScale).r;
				noise = noise * (1.0 - _NoiseRemap) + _NoiseRemap;

				float4 mainTex = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, i.uv);
				float alpha = mainTex.a * _AlphaStrength + noise;
			#if defined(_R_IS_ALPHA_ON)
				alpha *= mainTex.r;
			#endif
				alpha = Smooth01(saturate((alpha - _Step) / _StepSmooth));
				alpha *= round(i.color.a * 255.0) * (1.0 / 255.0);
			#if defined(UNITY_UI_CLIP_RECT)
				alpha *= PeakUiMaskPS(i.mask);
			#endif
			#if defined(UNITY_UI_ALPHACLIP)
				clip(alpha - 0.001);
			#endif

				float2 screenUV = i.screenPos.xy / i.screenPos.w;
				float2 paperUV = (wiggle * wiggleScale * 0.001 + screenUV) * _ScreenParams.xy * _TextureSample1_TexelSize.xy * _TexScale;
				float3 paper = SAMPLE_TEXTURE2D(_TextureSample1, sampler_TextureSample1, paperUV).rgb;
				float3 color = lerp(1.0, _TexColor.rgb, paper);
			#if defined(_SCROLLING_ON)
				#if defined(_VERTEXCOLORTOSCROLLSPEED_ON)
				float scrollSpeed = i.color.r;
				#else
				float scrollSpeed = 1.0;
				#endif
				float2 scrollUV = (_ScrollSpeed.xy * _Time.y * scrollSpeed + screenUV) * _ScreenParams.xy * _TextureSample1_TexelSize.xy * 20.0;
				color *= SAMPLE_TEXTURE2D(_Tex, sampler_Tex, scrollUV).rgb * _MainTexTint.rgb;
			#else
				#if defined(_R_IS_ALPHA_ON)
				color *= i.color.rgb;
				#else
				color *= mainTex.rgb * i.color.rgb;
				#endif
			#endif

				float4 overlay = SAMPLE_TEXTURE2D(_OverlayTexture, sampler_OverlayTexture, screenUV * _OverlayScale + sin(_Time.y) * _OverlayMotionAmount);
				float s = Smooth01(saturate((overlay.r - _OverlaySmoothstep.x) / (_OverlaySmoothstep.y - _OverlaySmoothstep.x)));
				s = (_FlipOverlay != 0.0) ? 1.0 - s : s;
				s *= _OverlayColor.a * overlay.a;
				color *= lerp(1.0, _OverlayColor.rgb, s);

				return half4(color * alpha, alpha);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
