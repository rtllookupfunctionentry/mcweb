// "StarCloak" (Shader Graph Unlit, alpha clipped), translated from PEAK's D3D11 programs for
// URP / WebGL 2. Two slowly rotating star cube-map layers seen along the view direction plus a
// fresnel rim (_FresnelColor, exponent from _Surfacetexture), times _Tint. Alpha is 1 (the clip
// only matters for alpha-to-coverage). _INTERACTABLE_ON adds PEAK's orange outline + stripes
// (stripes from uv0 here, not the planar uv PeakInteractableGlow uses).
Shader "StarCloak" {
	Properties {
		[HideInInspector] _Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
		_Stars ("Stars", Cube) = "white" {}
		_Interactable ("_Interactable", Float) = 0
		[Toggle( _INTERACTABLE_ON )] _INTERACTABLE ("INTERACTABLE", Float) = 0
		[HDR] _FresnelColor ("Fresnel Color", Vector) = (0,0,0,0)
		_Surfacetexture ("Surface texture", 2D) = "white" {}
		[HDR] _Tint ("Tint", Vector) = (1,1,1,1)
		_StarsGlow ("Stars Glow", Float) = 2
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
			float4 _Surfacetexture_ST;
			float4 _FresnelColor;
			float3 _Tint;
			float _Interactable;
			float _StarsGlow;
			float _StarCloakUnused52; // @52, never read
			float _Cutoff;
			float _StarCloakUnused60; // @60, never read
		CBUFFER_END

		TEXTURE2D(_Surfacetexture); SAMPLER(sampler_Surfacetexture);
		TEXTURECUBE(_Stars); SAMPLER(sampler_Stars);

		#define PEAK_NO_FOG
		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"
		float3 SgVertexOS(float3 positionOS, float3 normalOS, float4 color) { return positionOS; }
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
			#pragma shader_feature_local _INTERACTABLE_ON

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float4 uv0 : TEXCOORD3; };

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = v.uv0;
				return o;
			}

		#if defined(_INTERACTABLE_ON)
			float InteractableGlowUV(float2 positionCSxy, float2 uv0)
			{
				float2 uv = GetNormalizedScreenSpaceUV(positionCSxy);
				float c = PeakSceneEyeDepth(uv);
				float d1 = PeakSceneEyeDepth(uv + float2(-0.002, -0.002));
				float d2 = PeakSceneEyeDepth(uv + float2(-0.002, 0.002));
				float d3 = PeakSceneEyeDepth(uv + float2(0.002, -0.002));
				float d4 = PeakSceneEyeDepth(uv + float2(0.002, 0.002));
				float diff = max(max(abs(c - d1), abs(c - d2)), max(abs(c - d3), abs(c - d4)));
				float outline = smoothstep(0.2, 0.4, diff);
				float2 p = uv0 - 0.5;
				p = float2(dot(p, float2(0.707107, 0.707107)), dot(p, float2(-0.707107, 0.707107))) + 0.5;
				p = p * float2(6.0, 1.0) + float2(_TimeParameters.x, 0.0);
				float2 d = abs(frac(p) * 2.0 - 1.0) - float2(0.5, 1.0); // Rectangle node
				d = 1.0 - d / max(abs(ddx(d)) + abs(ddy(d)), 0.00001);
				float stripes = saturate(min(d.x, d.y));
				return max(outline, stripes * 0.015 + 0.005);
			}
		#endif

			half4 frag(Varyings i) : SV_Target
			{
				PeakAlphaClip(1.0, _Cutoff);
				float3 N = normalize(i.normalWS);
				float3 V = PeakViewDirWS(i.positionWS);
				float rimExp = SAMPLE_TEXTURE2D(_Surfacetexture, sampler_Surfacetexture, i.uv0.xy * _Surfacetexture_ST.xy + _Surfacetexture_ST.zw).r + 1.0;
				float NdotV1 = 1.0 - dot(N, V);
				float fresnel = min(pow(NdotV1, rimExp), 1.0);
				float inner = 1.0 - min(pow(NdotV1, 1.66), 1.0);

				// layer 1: view dir rotated about Y by 0.1 * time, nudged by the normal
				float s1, c1;
				sincos(_TimeParameters.x * 0.1, s1, c1);
				float3 dir1 = float3(c1 * V.x + s1 * V.z, V.y, -s1 * V.x + c1 * V.z);
				dir1.x += (N.x + fresnel) * 0.05;
				float star1 = SAMPLE_TEXTURECUBE(_Stars, sampler_Stars, dir1).g;

				// layer 2: view dir rotated by -0.05 * time about the (unnormalised) axis (0.1, 1, 0)
				float s2, c2;
				sincos(_TimeParameters.x * -0.05, s2, c2);
				float oc = 1.0 - c2;
				float3 dir2 = float3(
					dot(float3(0.01 * oc + c2, 0.1 * oc, s2), V),
					dot(float3(0.1 * oc, 1.0, -0.1 * s2), V),
					dot(float3(-s2, 0.1 * s2, c2), V));
				float star2 = SAMPLE_TEXTURECUBE(_Stars, sampler_Stars, dir2).r;

				float3 color = (V * star1 * inner + star2) * _StarsGlow + fresnel * _FresnelColor.rgb;
				color *= _Tint;
			#if defined(_INTERACTABLE_ON)
				color += InteractableGlowUV(i.positionCS.xy, i.uv0.xy) * _Interactable * float3(11.17937, 2.975952, 0.0);
			#endif
				return half4(color, 1.0);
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
				PeakAlphaClip(1.0, _Cutoff);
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
				PeakAlphaClip(1.0, _Cutoff);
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
				clip(1.0 - _Cutoff);
				return half4(normalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
