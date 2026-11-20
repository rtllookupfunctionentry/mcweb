// PEAK "Explosion" (Shader Graph Unlit, transparent), translated from the
// game's D3D11 programs for WebGL 2. The mesh is pushed in along its normal by
// a noise built from _TextureSmall (vertex) and coloured / faded by the same
// noise built from _Texture (fragment); lit by PEAK's light volume and the
// main light's shadow, fogged with PEAK's sky fog (PeakParticlesE.hlsl).
Shader "Explosion" {
	Properties {
		_Texture ("Texture", 2D) = "white" {}
		_Brightness ("Brightness", Float) = 1
		_Metalic ("Metalic", Range(0, 1)) = 0
		_Outline ("Outline", Float) = 1
		_TextureSmall ("TextureSmall", 2D) = "white" {}
		[RemapSliders] _Remap2 ("Remap 2", Vector) = (0,1,0,0)
		[RemapSliders] _Remap3 ("Remap 3", Vector) = (0,1,0,0)
		_Fade ("Fade", Range(0, 1)) = 0
		[HDR] _Color1 ("Color 1", Vector) = (0,0,0,0)
		[HDR] _Color2 ("Color 2", Vector) = (1,1,1,0)
		[HDR] _Color3 ("Color 3", Vector) = (1,1,1,0)
		_Random ("Random", Float) = 0
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Color1;
			float4 _Color2;
			float4 _Color3;
			float2 _Remap2;
			float2 _Remap3;
			float _Random;
			float _Metalic;
			float _Outline;    // @72: not read by any pass
			float _Brightness;
			float _Fade;
		CBUFFER_END

		TEXTURE2D(_Texture); SAMPLER(sampler_Texture);
		TEXTURE2D(_TextureSmall); SAMPLER(sampler_TextureSmall);

		// The explosion noise: a polar sample around uv0's centre for the top
		// (object normal z), uv1 / uv2 samples blended by which side the object
		// normal faces. The vertex and fragment versions differ in texture,
		// _Random and the top threshold.
		float ExplosionNoiseVertex(float2 uv0, float2 uv1, float2 uv2, float3 normalOS) {
			float t = _TimeParameters.x;
			float2 d = 0.5 - uv0;
			float2 polar = float2(atan2(d.x, d.y) * 0.159155, pow(length(d), 0.2) * 0.795775) + t * float2(-0.0125, -0.05) + _Random;
			float top = SAMPLE_TEXTURE2D_LOD(_TextureSmall, sampler_TextureSmall, polar, 0).r;
			float side = PeakE_SS(saturate((abs(normalOS.y) - abs(normalOS.x)) * 10.0));
			float n2 = SAMPLE_TEXTURE2D_LOD(_TextureSmall, sampler_TextureSmall, uv2 + t * float2(0.025, 0.1), 0).r;
			float n1 = SAMPLE_TEXTURE2D_LOD(_TextureSmall, sampler_TextureSmall, uv1 + t * float2(0.025, 0.1), 0).r;
			float v = lerp(n1, n2, side);
			return lerp(v, top, PeakE_SS(saturate((abs(normalOS.z) - 0.8) * 6.666668)));
		}

		float ExplosionNoiseFragment(float2 uv0, float2 uv1, float2 uv2, float3 normalOS) {
			float t = _TimeParameters.x;
			float2 d = 0.5 - uv0;
			float2 polar = float2(atan2(d.x, d.y) * 0.159155, pow(length(d), 0.2) * 0.795775) + t * float2(-0.0125, -0.05) + _Random;
			float top = SAMPLE_TEXTURE2D_LOD(_Texture, sampler_Texture, polar, 0).r;
			float side = PeakE_SS(saturate((abs(normalOS.y) - abs(normalOS.x)) * 10.0));
			float n2 = SAMPLE_TEXTURE2D(_Texture, sampler_Texture, uv2 + t * float2(0.025, 0.1) + _Random).r;
			float n1 = SAMPLE_TEXTURE2D(_Texture, sampler_Texture, uv1 + t * float2(0.025, 0.1) + _Random).r;
			float v = lerp(n1, n2, side);
			return lerp(v, top, PeakE_SS(saturate((abs(normalOS.z) - 0.7) * 5.0)));
		}

		// Vertex displacement: in along the normal by (noise^0.3 - 1) * 0.6.
		float3 ExplosionDisplace(float3 positionOS, float3 normalOS, float2 uv0, float2 uv1, float2 uv2) {
			float n = ExplosionNoiseVertex(uv0, uv1, uv2, normalOS);
			return positionOS + normalOS * (pow(n, 0.3) - 1.0) * 0.6;
		}

		// Alpha: soft-particle depth fade (scaled by 1 - noise) times the _Fade cut.
		float ExplosionAlpha(float noise, float4 positionCS) {
			float depth = min(abs((PeakE_SceneEyeDepth(positionCS) - PeakE_FragEyeDepth(positionCS)) / (1.0 - noise)), 1.0);
			float fade = PeakE_SS(saturate((noise - _Fade) * 3.333333));
			return fade * depth;
		}

		// Shader Graph's alpha clip at 0.01 (sharpened when alpha-to-coverage is on).
		void ExplosionClip(float alpha) {
			float x = alpha - 0.01;
			float w = abs(ddx(alpha)) + abs(ddy(alpha));
			float sharp = saturate((x - w * 0.5) / max(w, 0.0001) + 1.0) - 0.0001;
			clip((_AlphaToMaskAvailable != 0.0) ? sharp : x);
		}

		// Depth-type passes.
		struct ExplosionDepthAttributes {
			float4 positionOS : POSITION;
			float3 normalOS   : NORMAL;
			float4 tangentOS  : TANGENT;
			float4 uv1        : TEXCOORD1;
			float4 uv2        : TEXCOORD2;
			float4 uv0        : TEXCOORD0;
		};

		struct ExplosionDepthVaryings {
			float4 positionCS : SV_POSITION;
			float4 uv12       : TEXCOORD0; // uv1.xy, uv2.xy
			float3 normalOS   : TEXCOORD3;
			float4 uv0        : TEXCOORD1;
			float3 normalWS   : TEXCOORD2;
		};

		ExplosionDepthVaryings ExplosionDepthCommon(ExplosionDepthAttributes v, out float3 positionWS) {
			ExplosionDepthVaryings o;
			float3 posOS = ExplosionDisplace(v.positionOS.xyz, v.normalOS, v.uv0.xy, v.uv1.xy, v.uv2.xy);
			positionWS = TransformObjectToWorld(posOS);
			o.positionCS = TransformWorldToHClip(positionWS);
			o.uv12 = float4(v.uv1.xy, v.uv2.xy);
			o.normalOS = v.normalOS;
			o.uv0 = float4(v.uv0.xy, 0, 0);
			o.normalWS = TransformObjectToWorldNormal(v.normalOS);
			return o;
		}

		ExplosionDepthVaryings ExplosionDepthVert(ExplosionDepthAttributes v) {
			float3 positionWS;
			return ExplosionDepthCommon(v, positionWS);
		}

		ExplosionDepthVaryings ExplosionShadowVert(ExplosionDepthAttributes v) {
			float3 positionWS;
			ExplosionDepthVaryings o = ExplosionDepthCommon(v, positionWS);
			float4 positionCS = PeakE_ShadowBiasedHClip(positionWS, o.normalWS);
		#if UNITY_REVERSED_Z
			positionCS.z = min(positionCS.z, UNITY_NEAR_CLIP_VALUE);
		#else
			positionCS.z = max(positionCS.z, UNITY_NEAR_CLIP_VALUE);
		#endif
			o.positionCS = positionCS;
			return o;
		}

		float ExplosionDepthPassAlpha(ExplosionDepthVaryings i) {
			float noise = ExplosionNoiseFragment(i.uv0.xy, i.uv12.xy, i.uv12.zw, i.normalOS);
			return ExplosionAlpha(noise, i.positionCS);
		}

		half4 ExplosionZeroFrag(ExplosionDepthVaryings i) : SV_Target {
			ExplosionClip(ExplosionDepthPassAlpha(i));
			return 0;
		}

		half4 ExplosionDepthNormalsFrag(ExplosionDepthVaryings i) : SV_Target {
			clip(ExplosionDepthPassAlpha(i) - 0.01);
			return half4(normalize(i.normalWS), 0.0);
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile_fragment _ _SHADOWS_SOFT

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS   : NORMAL;
				float4 tangentOS  : TANGENT;
				float4 uv1        : TEXCOORD1;
				float4 uv2        : TEXCOORD2;
				float4 uv0        : TEXCOORD0;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS   : TEXCOORD1;
				float4 uv21       : TEXCOORD3; // uv2.xy, uv1.xy
				float3 normalOS   : TEXCOORD5;
				float4 uv0        : TEXCOORD4;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				float3 posOS = ExplosionDisplace(v.positionOS.xyz, v.normalOS, v.uv0.xy, v.uv1.xy, v.uv2.xy);
				o.positionWS = TransformObjectToWorld(posOS);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv21 = float4(v.uv2.xy, v.uv1.xy);
				o.normalOS = v.normalOS;
				o.uv0 = float4(v.uv0.xyz, 0);
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				float noise = ExplosionNoiseFragment(i.uv0.xy, i.uv21.zw, i.uv21.xy, i.normalOS);
				float alpha = ExplosionAlpha(noise, i.positionCS);
				ExplosionClip(alpha);

				float3 N = normalize(i.normalWS);
				float3 viewDir = GetWorldSpaceNormalizeViewDir(i.positionWS);
				float4 lv = PeakE_SampleLightVolume(i.positionWS + N * 2.0);
				PeakEFog fog = PeakE_Fog(i.positionWS, N, viewDir, lv, -50.0);

				// PEAK's toon light: a stepped N.L and a soft reflection highlight.
				float3 L = _MainLightPosition.xyz;
				float NdotL = dot(L, N);
				float lit = PeakE_SS(saturate((NdotL - 0.1) * 3.333333));
				float3 refl = L - 2.0 * NdotL * N;
				float3 toCam = normalize(_WorldSpaceCameraPos - i.positionWS);
				float highlight = PeakE_SS(saturate((1.0 - dot(normalize(refl), toCam)) * 0.5)) * lit * 0.1;
				float3 lightTint = PeakE_MainLightTint();
				float maxC = max(max(_MainLightColor.g, _MainLightColor.r), _MainLightColor.b);
				float atten = PeakE_MainLightAtten(i.positionWS);

				float3 spec = lightTint * highlight * maxC * atten;
				float3 diffuse = lightTint * (lit * atten) * (maxC * 0.5);
				spec *= 1.0 + _Metalic;
				diffuse *= 1.0 - 0.5 * _Metalic;
				float3 ambient = lerp(_AmbienceMin, 1.0, lv.rgb * _AmbienceStrength);
				diffuse += ambient * unity_AmbientSky.rgb;
				float m = max(_Metalic, 1.0);
				diffuse += spec * m;
				spec *= 1.0 - m;

				float c2 = PeakE_SS(saturate((noise - _Remap2.x) / (_Remap2.y - _Remap2.x)));
				float c3 = PeakE_SS(saturate((noise - _Remap3.x) / (_Remap3.y - _Remap3.x)));
				float3 col = diffuse * lerp(_Color1.rgb, _Color2.rgb, c2) + spec;
				col = lerp(col * _Brightness, _Color3.rgb, c3);

				return float4(lerp(col, fog.color, fog.amount), alpha);
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode"="ShadowCaster" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex ExplosionShadowVert
			#pragma fragment ExplosionZeroFrag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode"="DepthOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex ExplosionDepthVert
			#pragma fragment ExplosionZeroFrag
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex ExplosionDepthVert
			#pragma fragment ExplosionDepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
