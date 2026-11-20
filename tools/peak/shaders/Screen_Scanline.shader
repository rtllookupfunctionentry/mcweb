// Screen_Scanline: translated from PEAK's D3D11 programs (Shader Graph Lit, opaque, alpha clip).
// A screen texture with a scrolling sine scanline that shifts the red channel and brightens the line,
// blacked out outside 0..1 in U and by _ScreenOn; lit with URP's PBR (metallic 0, _Smoothness).
// Used by the photobooth screen material. The original is Forward+; the web build is plain Forward, so
// additional lights go through URP's per-light loop. Lightmap / light layer / cookie / probe atlas keywords
// are left out. UnityPerMaterial bytes 36..39 are used by no program (padding kept).
Shader "Screen_Scanline" {
	Properties {
		[HideInInspector] _Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
		_MainTex ("MainTex", 2D) = "white" {}
		_ScanLineDensity ("ScanLine Density", Float) = 0
		_ScanLineSpeed ("ScanLine Speed", Float) = 0
		_ScanLineAmount ("ScanLine Amount", Float) = 0
		_ScreenOn ("Screen On", Float) = 1
		_Smoothness ("Smoothness", Float) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Opaque" "Queue"="Geometry" "UniversalMaterialType"="Lit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _MainTex_ST;
			float _ScanLineDensity;
			float _ScanLineSpeed;
			float _ScanLineAmount;
			float _ScreenOn;
			float _Smoothness;
			float _ScanlinePad36;   // unused
			float _Cutoff;
		CBUFFER_END

		TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);

		#include "Assets/MCWeb/Shaders/PeakScreenF.hlsl"

		// Shader Graph alpha clip (alpha is the constant 1) with alpha to coverage sharpening.
		void ScanlineAlphaClip(float alpha)
		{
			float dAlpha = abs(ddx(alpha)) + abs(ddy(alpha));
			float clipped = alpha - _Cutoff;
			float sharpened = saturate((clipped - 0.5 * dAlpha) / max(dAlpha, 0.0001) + 1.0) - 0.0001;
			clip((_AlphaToMaskAvailable != 0.0) ? sharpened : clipped);
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForward" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex PSFVert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile _ _ADDITIONAL_LIGHTS
			#pragma multi_compile_fragment _ _ADDITIONAL_LIGHT_SHADOWS
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#pragma multi_compile_fragment _ _REFLECTION_PROBE_BLENDING
			#pragma multi_compile_fragment _ _REFLECTION_PROBE_BOX_PROJECTION

			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

			half4 frag(PSFVaryings input) : SV_Target {
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				ScanlineAlphaClip(1.0);

				float2 uv = (TRANSFORM_TEX(input.uv0.xy, _MainTex));
				float scan = sin(uv.y * _ScanLineDensity + _TimeParameters.x * _ScanLineSpeed) * _ScanLineAmount;
				float red = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv + scan).r;
				float2 greenBlue = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv).gb;
				float3 albedo = float3(red, greenBlue) + scan;
				albedo *= ((uv.x >= 0.0) ? 1.0 : 0.0) * ((uv.x <= 1.0) ? 1.0 : 0.0) * _ScreenOn;

				float3 normalWS = NormalizeNormalPerPixel(input.normalWS);
				InputData inputData = (InputData)0;
				inputData.positionWS = input.positionWS;
				inputData.normalWS = normalWS;
				inputData.viewDirectionWS = GetWorldSpaceNormalizeViewDir(input.positionWS);
				inputData.shadowCoord = TransformWorldToShadowCoord(input.positionWS);
				inputData.fogCoord = 0.0;
				inputData.vertexLighting = half3(0.0, 0.0, 0.0);
				inputData.bakedGI = SampleSH(normalWS);
				inputData.normalizedScreenSpaceUV = GetNormalizedScreenSpaceUV(input.positionCS);
				inputData.shadowMask = half4(1.0, 1.0, 1.0, 1.0);

				SurfaceData surface = (SurfaceData)0;
				surface.albedo = albedo;
				surface.metallic = 0.0;
				surface.specular = half3(0.0, 0.0, 0.0);
				surface.smoothness = saturate(_Smoothness);
				surface.normalTS = half3(0.0, 0.0, 1.0);
				surface.emission = half3(0.0, 0.0, 0.0);
				surface.occlusion = 1.0;
				surface.alpha = 1.0;

				half4 color = UniversalFragmentPBR(inputData, surface);
				return half4(color.rgb, 1.0);
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode"="ShadowCaster" }
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex PSFShadowVert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW

			half4 frag(PSFVaryings input) : SV_Target {
				ScanlineAlphaClip(1.0);
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode"="DepthOnly" }
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask R

			HLSLPROGRAM
			#pragma vertex PSFVert
			#pragma fragment frag

			half4 frag(PSFVaryings input) : SV_Target {
				ScanlineAlphaClip(1.0);
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormals" }
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex PSFVert
			#pragma fragment frag

			half4 frag(PSFVaryings input) : SV_Target {
				ScanlineAlphaClip(1.0);
				return half4(NormalizeNormalPerPixel(input.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
