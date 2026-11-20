// GD/GDGrass: translated from PEAK's D3D11 programs (Shader Graph, Unlit target with
// PEAK's own lighting). An ordinary mesh shader (no compute / procedural buffers): vertex wind
// along world XY scaled by TEXCOORD0.y, UV wind on the _GrassMask cutout (alpha 0.5), two
// top-colour layers picked in world XZ of the blade root ((2u-1) * _vvvvvr1), cavity hue shift
// from the light volume alpha, toon main light (roughness 1) + light volume.
// Differences from the original:
//  - DBuffer decals (_DBUFFER_MRT3) left out, as are Forward+ / DOTS / INSTANCING_ON variants.
//  - Additional lights: the original loops the Forward+ light lists; here the same per-light
//    math (smoothness 0) runs over URP's per-object lights under _ADDITIONAL_LIGHTS.
//  - LOD_FADE_CROSSFADE uses URP's LODFadeCrossFade.
//  - MotionVectors pass left out.
Shader "GD/GDGrass" {
	Properties {
		_AddSpecular ("Add Specular", Float) = 0
		_GrassMask ("Grass Mask", 2D) = "white" {}
		_GlobalWorldScale ("Global World Scale", Float) = 1
		[Header(MAIN SHADER)] [Header(.)] [HDR] _Tint ("Tint", Vector) = (1,1,1,1)
		_TopHueStr ("Top HueStr", Range(0, 1)) = 1
		_CavityMapHueShift ("Cavity Map Hue Shift", Float) = 1
		[RemapSliders] _CavityMapHuetightness ("Cavity Map Hue tightness", Vector) = (0,1,0,0)
		_TopHueShifts ("Top HueShifts", Vector) = (0,0,0,0)
		[Header(1)] [Header(.)] [HDR] _TopColor1 ("Top Color1", Vector) = (1,1,1,0)
		[SingleLineTexture] _TopTex ("Top Tex", 2D) = "white" {}
		[Toggle] _TopTriplanar1On ("Top Triplanar 1 On", Float) = 1
		_TopUV1 ("Top UV1", Float) = 1
		[Toggle] _FlipTop1 ("Flip Top 1", Float) = 0
		[RemapSliders] _TopRemap1 ("Top Remap1", Vector) = (0,1,0,0)
		[Header(2)] [Header(.)] [HDR] _TopColor2 ("Top Color2", Vector) = (1,1,1,0)
		[SingleLineTexture] _TopTex2 ("Top Tex 2", 2D) = "white" {}
		_TopUV2 ("Top UV2", Float) = 1
		[Toggle] _TopTriplanar2On ("Top Triplanar 2 On", Float) = 1
		[Toggle] _Flip2 ("Flip Top 2", Float) = 0
		[RemapSliders] _TopRemap2 ("Top Remap2", Vector) = (0,1,0,0)
		_TopColor ("Top Color", Vector) = (0.02118193,0.6415094,0.2101335,0)
		_vvvvvr1 ("vvvvvr 1", Vector) = (0,0,10,0)
		_WindTexture ("Wind Texture", 2D) = "white" {}
		_VertexWindScale ("Vertex Wind Scale", Float) = 1
		_VertexWindSpeed ("Vertex Wind Speed", Float) = 1
		_VertexWindAmount ("Vertex Wind Amount", Vector) = (0,0,0,0)
		_UVWindSpeed ("UV Wind Speed", Vector) = (0,0,0,0)
		_UVWindAmount ("UV Wind Amount", Float) = 0
		_UVWIndScale ("UV WInd Scale", Float) = 0
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "TransparentCutout" "Queue" = "AlphaTest" "UniversalMaterialType" = "Unlit" }

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _TopColor2;
			float4 _TopColor;
			float4 _TopColor1;
			float4 _TopHueShifts;
			float4 _Tint;
			float3 _VertexWindAmount;
			float3 _vvvvvr1;
			float2 _UVWindSpeed;
			float2 _TopRemap1;
			float2 _CavityMapHuetightness;
			float2 _TopRemap2;
			float _TopHueStr;
			float _CavityMapHueShift;
			float _TopUV2;
			float _TopTriplanar2On;
			float _VertexWindScale;
			float _UVWIndScale;
			float _GlobalWorldScale;
			float _TopUV1;
			float _TopTriplanar1On;
			float _FlipTop1;
			float _AddSpecular;
			float _VertexWindSpeed;
			float _Flip2;
			float _UVWindAmount;
		CBUFFER_END

		TEXTURE2D(_GrassMask); SAMPLER(sampler_GrassMask);
		TEXTURE2D(_TopTex); SAMPLER(sampler_TopTex);
		TEXTURE2D(_TopTex2); SAMPLER(sampler_TopTex2);
		TEXTURE2D(_WindTexture); SAMPLER(sampler_WindTexture);
		#define PEAKB_HAS_WIND_TEXTURE

		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
		#if defined(LOD_FADE_CROSSFADE)
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/LODCrossFade.hlsl"
		#endif
		#include "Assets/MCWeb/Shaders/PeakSurfaceB.hlsl"

		void GrassLODFade(float4 positionCS)
		{
		#if defined(LOD_FADE_CROSSFADE)
			LODFadeCrossFade(positionCS);
		#endif
		}

		// Vertex wind (every pass). v = TEXCOORD0.y.
		float3 GrassWind(float3 positionOS, float v)
		{
			float2 wXY = TransformObjectToWorld(positionOS).xy;
			float w = SAMPLE_TEXTURE2D_LOD(_WindTexture, sampler_WindTexture, wXY * _VertexWindScale + _TimeParameters.x * _VertexWindSpeed, 0).r * 2.0 - 1.0;
			return positionOS + w * _VertexWindAmount * v;
		}

		// Cutout alpha with UV wind.
		float GrassAlpha(float2 uv0, float3 positionWS)
		{
			float w1 = SAMPLE_TEXTURE2D(_WindTexture, sampler_WindTexture, positionWS.xy * _VertexWindScale + _TimeParameters.x * _VertexWindSpeed).r;
			float w2 = SAMPLE_TEXTURE2D(_WindTexture, sampler_WindTexture, _Time.y * _UVWindSpeed + uv0 * _UVWIndScale).r;
			w2 = w2 * uv0.y * _UVWindAmount;
			return SAMPLE_TEXTURE2D(_GrassMask, sampler_GrassMask, w2 * w1 + uv0).a;
		}

		float GrassLayer(TEXTURE2D_PARAM(tex, samp), float2 uv, float flip, float2 remap, float colorA)
		{
			float m = SAMPLE_TEXTURE2D(tex, samp, uv).r;
			m = (flip != 0) ? 1.0 - m : m;
			m = PeakB_Smooth01(saturate((m - remap.x) / (remap.y - remap.x)));
			return m * colorA;
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForwardOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off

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
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 uv0 : TEXCOORD2;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(GrassWind(v.positionOS.xyz, v.uv0.y));
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xyz, 0);
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				GrassLODFade(i.positionCS);
				float outAlpha = PeakB_AlphaClipOpaque(GrassAlpha(i.uv0.xy, i.positionWS), 0.5);

				// top layers in world XZ of the blade root
				float3 rootOS = (i.uv0.x * 2.0 - 1.0) * _vvvvvr1;
				float2 rootXZ = TransformObjectToWorld(rootOS).xz * _GlobalWorldScale;
				float2 uv1 = (_TopTriplanar1On != 0) ? rootXZ * _TopUV1 : i.uv0.xy * _TopUV1;
				float2 uv2 = (_TopTriplanar2On != 0) ? rootXZ * _TopUV2 : i.uv0.xy * _TopUV2;
				float m1 = GrassLayer(TEXTURE2D_ARGS(_TopTex, sampler_TopTex), uv1, _FlipTop1, _TopRemap1, _TopColor1.a);
				float m2 = GrassLayer(TEXTURE2D_ARGS(_TopTex2, sampler_TopTex2), uv2, _Flip2, _TopRemap2, _TopColor2.a);

				float3 n = normalize(i.normalWS);
				float3 viewDir = GetWorldSpaceNormalizeViewDir(i.positionWS);
				float4 lv = PeakB_LightVolume(i.positionWS, n);
				float cav = 1.0 - PeakB_Smooth01(saturate((lv.a - _CavityMapHuetightness.x) / (_CavityMapHuetightness.y - _CavityMapHuetightness.x)));
				float hue = m1 * _TopHueShifts.x + m2 * _TopHueShifts.y + cav * _CavityMapHueShift;

				float3 col = lerp(_TopColor.rgb, _TopColor1.rgb, m1);
				col = lerp(col, _TopColor2.rgb, m2);
				col *= _Tint.rgb;
				col = lerp(col, PeakB_Hue(col, hue), _TopHueStr);

				float Dp;
				// no smoothness input: roughness 1, metallic 0 (constant 0.659155 + _AddSpecular / pi)
				float3 light = PeakB_MainLight(i.positionWS, n, viewDir, 1.0, 0.0, 1.0, _AddSpecular, 0.0, Dp);
				light += PeakB_AdditionalLights(i.positionWS, n, 0.0);
				light += lv.rgb;
				return float4(col * light, outAlpha);
			}
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode" = "DepthOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_fragment _ LOD_FADE_CROSSFADE

			struct Attributes { float4 positionOS : POSITION; float4 uv0 : TEXCOORD0; };
			struct Varyings { float4 positionCS : SV_POSITION; float4 uv0 : TEXCOORD0; float3 positionWS : TEXCOORD1; };

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(GrassWind(v.positionOS.xyz, v.uv0.y));
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.uv0 = float4(v.uv0.xy, 0, 0);
				return o;
			}
			float4 frag(Varyings i) : SV_Target {
				GrassLODFade(i.positionCS);
				PeakB_AlphaClip(GrassAlpha(i.uv0.xy, i.positionWS), 0.5);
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
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_fragment _ LOD_FADE_CROSSFADE

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; };
			struct Varyings { float4 positionCS : SV_POSITION; float3 normalWS : TEXCOORD0; float4 uv0 : TEXCOORD1; float3 positionWS : TEXCOORD2; };

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(GrassWind(v.positionOS.xyz, v.uv0.y));
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xy, 0, 0);
				return o;
			}
			float4 frag(Varyings i) : SV_Target {
				GrassLODFade(i.positionCS);
				PeakB_ClipPlain(GrassAlpha(i.uv0.xy, i.positionWS), 0.5);
				return float4(normalize(i.normalWS), 0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
