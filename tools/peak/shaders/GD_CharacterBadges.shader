// GD/CharacterBadges: translated from PEAK's D3D11 programs (Shader Graph, Unlit target with
// PEAK's own lighting). Badge picked from _BadgeArray by TEXCOORD1.y (slice = y - 1), randomly
// rotated (_RandomRotTex at y), hidden unless BadgeUnlockTexture's texel for that badge is >= 0.9;
// near-camera 4x4 dither ghost (_VertexGhost), alpha clip at 0.6; toon main light + light volume.
// Differences from the original:
//  - DBuffer decals (_DBUFFER_MRT3) left out, as are Forward+ / DOTS variants.
//  - Additional lights: the original loops the Forward+ light lists; here the same per-light
//    math runs over URP's per-object lights under _ADDITIONAL_LIGHTS.
//  - LOD_FADE_CROSSFADE uses URP's LODFadeCrossFade.
//  - MotionVectors pass left out.
Shader "GD/CharacterBadges" {
	Properties {
		_AddSpecular ("Add Specular", Float) = 0
		_Smoothness ("Smoothness", Range(0, 1)) = 0
		_BadgeArray ("Badge Array", 2DArray) = "white" {}
		_RandomRotationAmount ("Random Rotation Amount", Float) = 0
		_RandomRotTex ("Random Rot Tex", 2D) = "white" {}
		BadgeUnlockTexture ("BadgeUnlockTexture", 2D) = "black" {}
		_VertexGhost ("VertexGhost", Float) = 0
		_Opacity ("Opacity", Range(0, 1)) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry" "UniversalMaterialType" = "Unlit" }

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float _RandomRotationAmount;
			float _Smoothness;
			float _AddSpecular;
			float _VertexGhost;
			float _Opacity;
		CBUFFER_END

		TEXTURE2D_ARRAY(_BadgeArray); SAMPLER(sampler_BadgeArray);
		TEXTURE2D(_RandomRotTex); SAMPLER(sampler_RandomRotTex);
		TEXTURE2D(BadgeUnlockTexture); SAMPLER(samplerBadgeUnlockTexture);

		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
		#if defined(LOD_FADE_CROSSFADE)
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/LODCrossFade.hlsl"
		#endif
		#include "Assets/MCWeb/Shaders/PeakSurfaceB.hlsl"

		void BadgeLODFade(float4 positionCS)
		{
		#if defined(LOD_FADE_CROSSFADE)
			LODFadeCrossFade(positionCS);
		#endif
		}

		// uv0 = TEXCOORD0, id = TEXCOORD1.y. Returns the badge texel; .a = alpha before _Opacity.
		float4 BadgeSample(float2 uv0, float id, float3 positionWS, float4 positionCS)
		{
			float d = length(_WorldSpaceCameraPos.xz - positionWS.xz);
			float g = min(PeakB_Smooth01(saturate((d - 1.0) * 4.999999)) * 1.00001, 1.0);
			float dith = (g >= PeakB_DitherThreshold(PeakB_ScreenPixel(positionCS))) ? 1.0 : 0.0;

			float rot = (SAMPLE_TEXTURE2D(_RandomRotTex, sampler_RandomRotTex, id.xx).r * 2.0 - 1.0) * _RandomRotationAmount;
			float s, c;
			sincos(rot, s, c);
			float2 p = uv0 - 0.5;
			float2 uv = float2(p.x * c + p.y * s, -p.x * s + p.y * c) + 0.5;
			float4 tex = SAMPLE_TEXTURE2D_ARRAY_BIAS(_BadgeArray, sampler_BadgeArray, uv, id - 1.0, _GlobalMipBias.x);
			float unlocked = (SAMPLE_TEXTURE2D(BadgeUnlockTexture, samplerBadgeUnlockTexture, float2(id * 0.015625 - 0.014625, 0.1)).r >= 0.9) ? 1.0 : 0.0;
			float a = tex.a * unlocked;
			tex.a = lerp(a, dith * a, _VertexGhost);
			return tex;
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForwardOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile _ _ADDITIONAL_LIGHTS
			#pragma multi_compile_fragment _ _ADDITIONAL_LIGHT_SHADOWS
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#pragma multi_compile_fragment _ LOD_FADE_CROSSFADE

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				float4 uv1 : TEXCOORD1;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 uv : TEXCOORD2; // xy = TEXCOORD0, zw = TEXCOORD1
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv = float4(v.uv0.xy, v.uv1.xy);
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				BadgeLODFade(i.positionCS);
				float4 tex = BadgeSample(i.uv.xy, i.uv.w, i.positionWS, i.positionCS);
				float outAlpha = PeakB_AlphaClipOpaque(tex.a * _Opacity, 0.6);

				float3 n = normalize(i.normalWS);
				float3 viewDir = GetWorldSpaceNormalizeViewDir(i.positionWS);
				float rough = 1.0 - _Smoothness;
				rough = clamp(rough * rough, 0.001, 1.0);
				float Dp;
				float3 light = PeakB_MainLight(i.positionWS, n, viewDir, rough, 0.0, 1.0, _AddSpecular, 0.0, Dp);
				light += PeakB_AdditionalLights(i.positionWS, n, _Smoothness);
				light += PeakB_LightVolume(i.positionWS, n).rgb;
				return float4(light * tex.rgb, outAlpha);
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode" = "ShadowCaster" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			#pragma multi_compile_fragment _ LOD_FADE_CROSSFADE

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 uv1 : TEXCOORD1; };
			struct Varyings { float4 positionCS : SV_POSITION; float4 uv : TEXCOORD0; float3 positionWS : TEXCOORD1; };

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = PeakB_ShadowPositionCS(o.positionWS, TransformObjectToWorldDir(v.normalOS)); // the graph uses the object-to-world matrix for the normal here
				o.uv = float4(v.uv0.xy, v.uv1.xy);
				return o;
			}
			float4 frag(Varyings i) : SV_Target {
				BadgeLODFade(i.positionCS);
				PeakB_AlphaClip(BadgeSample(i.uv.xy, i.uv.w, i.positionWS, i.positionCS).a * _Opacity, 0.6);
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode" = "DepthOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_fragment _ LOD_FADE_CROSSFADE

			struct Attributes { float4 positionOS : POSITION; float4 uv0 : TEXCOORD0; float4 uv1 : TEXCOORD1; };
			struct Varyings { float4 positionCS : SV_POSITION; float4 uv : TEXCOORD0; float3 positionWS : TEXCOORD1; };

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.uv = float4(v.uv0.xy, v.uv1.xy);
				return o;
			}
			float4 frag(Varyings i) : SV_Target {
				BadgeLODFade(i.positionCS);
				PeakB_AlphaClip(BadgeSample(i.uv.xy, i.uv.w, i.positionWS, i.positionCS).a * _Opacity, 0.6);
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode" = "DepthNormalsOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_fragment _ LOD_FADE_CROSSFADE

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 uv1 : TEXCOORD1; };
			struct Varyings { float4 positionCS : SV_POSITION; float3 normalWS : TEXCOORD0; float4 uv : TEXCOORD1; float3 positionWS : TEXCOORD2; };

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv = float4(v.uv0.xy, v.uv1.xy);
				return o;
			}
			float4 frag(Varyings i) : SV_Target {
				BadgeLODFade(i.positionCS);
				PeakB_ClipPlain(BadgeSample(i.uv.xy, i.uv.w, i.positionWS, i.positionCS).a * _Opacity, 0.6);
				return float4(normalize(i.normalWS), 0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
