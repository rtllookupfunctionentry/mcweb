// "PeakPortal" (Shader Graph Unlit, alpha clipped), translated from PEAK's D3D11 programs for
// URP / WebGL 2. A swirling cut-out disc showing _FakePeak with view parallax and distortion,
// back faces offset by half the texture; _EdgeGlowColor glows just above the clip edge.
Shader "PeakPortal" {
	Properties {
		_FakePeak ("Fake Peak", 2D) = "white" {}
		_ParallaxDist ("Parallax Dist", Float) = -0.1
		_DistortionTex ("Distortion Tex", 2D) = "white" {}
		_PortalDistortSpeed ("Portal Distort Speed", Float) = 0
		_PortalDistortAmount ("Portal Distort Amount", Float) = 0
		_AlphaClipValue ("Alpha Clip Value", Float) = 0
		[HDR] _EdgeGlowColor ("Edge Glow Color", Vector) = (0,0,0,0)
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[ToggleUI] [HideInInspector] _ReceiveShadows ("Receive Shadows", Float) = 1
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="TransparentCutout" "Queue"="AlphaTest" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _FakePeak_ST;
			float4 _EdgeGlowColor;
			float _ParallaxDist;
			float _PortalDistortSpeed;
			float _PortalDistortAmount;
			float _AlphaClipValue;
			float4 _PeakPortalUnused48; // 16 bytes at @48 the shaders never read (name unknown)
		CBUFFER_END

		TEXTURE2D(_FakePeak); SAMPLER(sampler_FakePeak);
		TEXTURE2D(_DistortionTex); SAMPLER(sampler_DistortionTex);

		#define PEAK_NO_FOG
		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"
		float3 SgVertexOS(float3 positionOS, float3 normalOS, float4 color) { return positionOS; }

		// Swirl: polar uv (2 * radius, angle / 2pi), two counter-scrolling distortion samples;
		// alpha = 1 - noise * smoothstep(0, 1, min(radius * 2.5, 1)). noiseMask returns noise * mask.
		float PortalAlpha(float2 uv, out float noiseMask)
		{
			float2 p = uv - 0.5;
			float r = length(p);
			float2 polar = float2(r * 2.0, atan2(p.x, p.y) * 0.159155);
			float mask = PeakSmooth01(min(r * 2.5, 1.0));
			float t = _TimeParameters.x * _PortalDistortSpeed;
			float2 uvA = polar + t;
			float nA = SAMPLE_TEXTURE2D(_DistortionTex, sampler_DistortionTex, uvA).r;
			float nB = SAMPLE_TEXTURE2D(_DistortionTex, sampler_DistortionTex, uvA * -2.0 + t).r;
			noiseMask = max(nB, nA) * mask;
			return 1.0 - noiseMask;
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes { float4 positionOS : POSITION; float4 uv0 : TEXCOORD0; };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float4 uv0 : TEXCOORD3; };

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.uv0 = v.uv0;
				return o;
			}

			half4 frag(Varyings i, FRONT_FACE_TYPE isFront : FRONT_FACE_SEMANTIC) : SV_Target
			{
				float noiseMask;
				float alpha = PortalAlpha(i.uv0.xy, noiseMask);
				PeakAlphaClip(alpha, _AlphaClipValue);

				float dist = length(i.positionWS - _WorldSpaceCameraPos.xyz);
				float near = saturate((dist - 0.4) / 4.6);
				float distort = noiseMask * _PortalDistortAmount * (2.0 - near * near * (3.0 - 2.0 * near));
				float3 V = PeakViewDirWS(i.positionWS);
				float2 uv = i.uv0.xy * _FakePeak_ST.xy + _FakePeak_ST.zw + V.xy * _ParallaxDist + distort * 3.0;
				float3 front = SAMPLE_TEXTURE2D(_FakePeak, sampler_FakePeak, uv).rgb;
				float3 back = SAMPLE_TEXTURE2D(_FakePeak, sampler_FakePeak, uv + float2(0.0, 0.5)).rgb;
				float3 color = IS_FRONT_VFACE(isFront, true, false) ? front : back;
				float edge = smoothstep(_AlphaClipValue + 0.05, _AlphaClipValue, alpha);
				color += edge * _EdgeGlowColor.rgb;
				return half4(color, (_AlphaToMaskAvailable != 0.0) ? alpha : 1.0);
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode"="ShadowCaster" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
			#define PEAK_UIH_SHADOW
			#include "Assets/MCWeb/Shaders/PeakUiH.hlsl"

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 normalWS : TEXCOORD0;
				float4 uv0 : TEXCOORD1;
				float4 color : COLOR;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				float3 positionWS = TransformObjectToWorld(SgVertexOS(v.positionOS.xyz, v.normalOS, v.color));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.positionCS = PeakShadowPositionCS(positionWS, o.normalWS);
				o.uv0 = v.uv0;
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				float noiseMask;
				PeakAlphaClip(PortalAlpha(i.uv0.xy, noiseMask), _AlphaClipValue);
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode"="DepthOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 normalWS : TEXCOORD0;
				float4 uv0 : TEXCOORD1;
				float4 color : COLOR;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionCS = TransformObjectToHClip(SgVertexOS(v.positionOS.xyz, v.normalOS, v.color));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = v.uv0;
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				float noiseMask;
				PeakAlphaClip(PortalAlpha(i.uv0.xy, noiseMask), _AlphaClipValue);
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 normalWS : TEXCOORD0;
				float4 uv0 : TEXCOORD1;
				float4 color : COLOR;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionCS = TransformObjectToHClip(SgVertexOS(v.positionOS.xyz, v.normalOS, v.color));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = v.uv0;
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				float noiseMask;
				clip(PortalAlpha(i.uv0.xy, noiseMask) - _AlphaClipValue);
				return half4(normalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
