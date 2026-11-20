// GD/Face Cards: translated from PEAK's D3D11 programs (Shader Graph, Unlit target with
// PEAK's own lighting). Character face card: sprite (talk sprite or main texture) or, with
// _ISEYES_ON, procedural eyes from the main texture's channels (pupil from G, optionally
// spinning shape from B, mask from R, blush alpha), 8x8 dithered alpha with a near-camera ghost
// fade, PEAK's toon main light + light volume, then the sky fog subgraph (starts at 60 m).
// Differences from the original:
//  - DBuffer decals (_DBUFFER_MRT3) left out, as are Forward+ / DOTS / INSTANCING_ON variants.
//  - Additional lights: the original loops the Forward+ light lists; here the same per-light
//    math (smoothness 0) runs over URP's per-object lights under _ADDITIONAL_LIGHTS.
//  - LOD_FADE_CROSSFADE uses URP's LODFadeCrossFade.
//  - _Spin is an int in the original cbuffer; declared float here (same slot).
//  - The two eye anti-aliasing steps divide by fwidth with no floor in the original; a 1e-9
//    floor is added so WebGL does not produce NaN.
//  - MotionVectors pass left out.
Shader "GD/Face Cards" {
	Properties {
		_SpecularPower ("Specular Power", Float) = 1
		_AddSpecular ("Add Specular", Float) = 0
		_NoShadowSpec ("No Shadow Spec", Float) = 0
		_MainTex ("MainTex", 2D) = "black" {}
		_TalkSprite ("TalkSprite", 2D) = "black" {}
		_BlushTex ("Blush Tex", 2D) = "black" {}
		_BaseScale ("Base Scale", Float) = 1
		_Scale ("Scale", Vector) = (1,1,0,0)
		[Toggle( _ISEYES_ON )] _IsEyes ("IsEyes", Float) = 0
		[Toggle] _ShaderEyeTracking ("Shader Eye Tracking", Float) = 0
		_EyePosition ("Eye Position", Vector) = (0,0,0,0)
		_PupilScale ("Pupil Scale", Range(0.5, 3)) = 1
		_Spin ("Spin", Float) = 0
		_Opacity ("Opacity", Range(0, 1)) = 1
		_SkinColor ("Skin Color", Vector) = (0,0,0,0)
		_VertexGhost1 ("VertexGhost", Float) = 0
		[Toggle] _UseTalkSprites ("UseTalkSprites", Float) = 0
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Transparent" "Queue" = "Transparent" "UniversalMaterialType" = "Unlit" }

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _SkinColor;
			float2 _Scale;
			float2 _EyePosition;
			float _UseTalkSprites;
			float _BaseScale;
			float _SpecularPower;
			float _NoShadowSpec;
			float _AddSpecular;
			float _ShaderEyeTracking;
			float _PupilScale;
			float _Spin;
			float _VertexGhost1;
			float _Opacity;
		CBUFFER_END

		TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
		TEXTURE2D(_TalkSprite); SAMPLER(sampler_TalkSprite);
		TEXTURE2D(_BlushTex); SAMPLER(sampler_BlushTex);

		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
		#if defined(LOD_FADE_CROSSFADE)
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/LODCrossFade.hlsl"
		#endif
		#include "Assets/MCWeb/Shaders/PeakSurfaceB.hlsl"

		void FaceLODFade(float4 positionCS)
		{
		#if defined(LOD_FADE_CROSSFADE)
			LODFadeCrossFade(positionCS);
		#endif
		}

		float2 FaceSafeAA(float2 t)
		{
			return saturate(t / max(abs(ddx(t)) + abs(ddy(t)), 1e-9));
		}

		struct FaceEyesOut { float3 color; float mask; float alpha; };

		// Procedural eyes. V = world view direction (only used with _ShaderEyeTracking).
		FaceEyesOut FaceEyes(float2 uv0, float colR, float3 V)
		{
			FaceEyesOut o;
			float2 sc = _Scale * _BaseScale;

			// pupil / iris from G
			float2 uvE = (uv0 - 0.5) / sc + _EyePosition * 0.2 + 0.5;
			if (_ShaderEyeTracking != 0) uvE -= V.xy * 0.5;
			uvE = (uvE - 0.5) / _PupilScale + 0.5;
			float e = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uvE).g;
			float2 t = FaceSafeAA(float2(0.5, 0.2) - e);
			float3 c = lerp(float3(0.003553, 0.003883, 0.045394), float3(0.140838, 0.162689, 0.241178), t.x);
			c = lerp(c, float3(0.817613, 0.675917, 0.440836), t.y);

			// eye shape (mirrored by vertex colour red), optionally spinning
			float2 m = float2((colR >= 0.5) ? (uv0.x - 0.5) : (0.5 - uv0.x), uv0.y - 0.5) / sc;
			float s, cs;
			sincos(_Time.y * -3.0, s, cs);
			float2 r = float2(m.x * cs + m.y * s, -m.x * s + m.y * cs) + 0.5;
			float2 uvT = lerp(m + 0.5, r, _Spin);
			float2 rb = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uvT).rb;
			float2 k = FaceSafeAA(float2(rb.y - 0.5, rb.y - 0.001));
			o.color = lerp(c, 4.594794 * k.x, k.y);
			o.mask = saturate(k.y + rb.x);

			float blush = SAMPLE_TEXTURE2D(_BlushTex, sampler_BlushTex, m + float2(0.3, 0.8)).a;
			o.alpha = saturate(o.mask + blush);
			return o;
		}

		float4 FaceSprite(float2 uv0)
		{
			float2 uv = (uv0 - 0.5) / (_Scale * _BaseScale) + 0.5;
			float4 talk = SAMPLE_TEXTURE2D(_TalkSprite, sampler_TalkSprite, uv);
			float4 mainTex = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);
			return (_UseTalkSprites != 0) ? talk : mainTex;
		}

		// Ghost fade near the camera + opacity, then the 8x8 dither. Returns 0 or 1.
		float FaceDitherAlpha(float baseAlpha, float eyeDepth, float4 positionCS)
		{
			float ghost = 1.0 - 2.0 * (eyeDepth - _ProjectionParams.y - 1.0);
			float a = lerp(baseAlpha, ghost, _VertexGhost1) * _Opacity;
			a = saturate(a * 1.00001);
			return (a >= PeakB_Dither8Threshold(positionCS)) ? 1.0 : 0.0;
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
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
			#pragma shader_feature_local _ISEYES_ON

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 uv0 : TEXCOORD2; // xy = uv0, w = eye depth
				float4 color : COLOR;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xy, 0, -TransformWorldToView(o.positionWS).z);
				o.color = v.color;
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				FaceLODFade(i.positionCS);
				float3 n = normalize(i.normalWS);
				float3 viewDir = GetWorldSpaceNormalizeViewDir(i.positionWS);

			#if defined(_ISEYES_ON)
				FaceEyesOut eyes = FaceEyes(i.uv0.xy, i.color.r, viewDir);
				float baseAlpha = eyes.alpha;
			#else
				float4 tex = FaceSprite(i.uv0.xy);
				float baseAlpha = tex.a;
			#endif
				float a01 = FaceDitherAlpha(baseAlpha, i.uv0.w, i.positionCS);
				PeakB_AlphaClip(a01, 0.5);

				float4 lv = PeakB_LightVolume(i.positionWS, n);
				float Dp;
				// no smoothness / metallic inputs: roughness 1, metallic 0 (constants 0.659155, (1/pi)^p)
				float3 light = PeakB_MainLight(i.positionWS, n, viewDir, 1.0, 0.0,
					_SpecularPower, _AddSpecular, _NoShadowSpec, Dp);
				light += PeakB_AdditionalLights(i.positionWS, n, 0.0);
				light += saturate(lv.rgb);
				float3 lightC = clamp(light, 0.5, 99999.0);

			#if defined(_ISEYES_ON)
				float3 skin = light * _SkinColor.rgb * 0.6;
				float3 rgb = lerp(skin, lightC * eyes.color, eyes.mask);
			#else
				float3 rgb = tex.rgb * lightC;
			#endif

				PeakBFog fog = PeakB_Fog(i.positionWS, n, viewDir, lv, false, 60.0);
				rgb = lerp(rgb, fog.color, fog.amount);
				return float4(rgb, a01);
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
			#pragma shader_feature_local _ISEYES_ON

			struct Attributes { float4 positionOS : POSITION; float4 uv0 : TEXCOORD0; float4 color : COLOR; };
			struct Varyings { float4 positionCS : SV_POSITION; float4 uv0 : TEXCOORD0; float4 color : COLOR; };

			Varyings vert(Attributes v) {
				Varyings o;
				float3 posWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(posWS);
				o.uv0 = float4(v.uv0.xy, 0, -TransformWorldToView(posWS).z);
				o.color = v.color;
				return o;
			}
			float4 frag(Varyings i) : SV_Target {
				FaceLODFade(i.positionCS);
			#if defined(_ISEYES_ON)
				float baseAlpha = FaceEyes(i.uv0.xy, i.color.r, float3(0, 0, 0)).alpha;
			#else
				float baseAlpha = FaceSprite(i.uv0.xy).a;
			#endif
				PeakB_AlphaClip(FaceDitherAlpha(baseAlpha, i.uv0.w, i.positionCS), 0.5);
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
			#pragma shader_feature_local _ISEYES_ON

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 color : COLOR; };
			struct Varyings { float4 positionCS : SV_POSITION; float3 normalWS : TEXCOORD0; float4 uv0 : TEXCOORD1; float4 color : COLOR; };

			Varyings vert(Attributes v) {
				Varyings o;
				float3 posWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(posWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xy, 0, -TransformWorldToView(posWS).z);
				o.color = v.color;
				return o;
			}
			float4 frag(Varyings i) : SV_Target {
				FaceLODFade(i.positionCS);
			#if defined(_ISEYES_ON)
				float baseAlpha = FaceEyes(i.uv0.xy, i.color.r, float3(0, 0, 0)).alpha;
			#else
				float baseAlpha = FaceSprite(i.uv0.xy).a;
			#endif
				clip(FaceDitherAlpha(baseAlpha, i.uv0.w, i.positionCS) - 0.5);
				return float4(normalize(i.normalWS), 0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
