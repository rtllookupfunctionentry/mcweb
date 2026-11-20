// "PlayerGhost" (Shader Graph Unlit, dithered cut-out), translated from PEAK's D3D11 programs for
// URP / WebGL 2. A dead player's ghost: _PlayerColor lit by PEAK's main light (fixed GGX 1/pi) and
// light volume, mixed towards the sky gradient at the rim, a tight sun glint, then PEAK's full fog.
// Wobbles along x with _3DNoise; dither-faded near the camera and at grazing angles.
// Additional lights: the original lit them only in its Forward+ loop (PEAK's per-light math with
// smoothness 0); here the same math runs over URP's plain Forward lights. _FORWARD_PLUS / _DBUFFER_MRT3 / LOD_FADE_CROSSFADE /
// DOTS are left out. The dither uses URP's normalized screen uv (pattern may be mirrored in y).
Shader "PlayerGhost" {
	Properties {
		[HideInInspector] _Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
		_SpecularPower ("Specular Power", Float) = 1
		_AddSpecular ("Add Specular", Float) = 0
		_NoShadowSpec ("No Shadow Spec", Float) = 0
		_NoiseScrollDirection ("Noise Scroll Direction", Vector) = (1,0,0,0)
		[HDR] _PlayerColor ("PlayerColor", Vector) = (0,0,0,0)
		_LightingAmount ("LightingAmount", Range(0, 1)) = 0.5
		_NoiseScale ("NoiseScale", Float) = 1
		_NoiseScroll ("NoiseScroll", Float) = 0
		_Opacity ("Opacity", Range(0, 1)) = 0
		_Edgefade ("Edge fade", Range(0, 1)) = 0
		_CameraFadeLength ("CameraFadeLength", Float) = 0
		_CameraFadeOffset ("CameraFadeOffset", Float) = 0
		_NoiseStr ("NoiseStr", Float) = 0
		_3DNoise ("3D Noise", 3D) = "white" {}
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="TransparentCutout" "Queue"="AlphaTest" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _PlayerColor;
			float3 _NoiseScrollDirection;
			float _NoiseScroll;
			float _NoiseScale;
			float _NoiseStr;
			float _SpecularPower;
			float _NoShadowSpec;
			float _AddSpecular;
			float _LightingAmount;
			float _Opacity;
			float _CameraFadeLength;
			float _CameraFadeOffset;
			float _Edgefade;
			float _PlayerGhostUnused72; // @72, never read
			float _Cutoff;
		CBUFFER_END

		TEXTURE3D(_3DNoise); SAMPLER(sampler_3DNoise);

		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"

		// Wobble along object x: 3D noise of the rotated (untranslated) position, scrolling,
		// scaled by (1 - vertex red) * _NoiseStr.
		float3 GhostVertexOS(float3 positionOS, float4 color)
		{
			float3 p = mul((float3x3)UNITY_MATRIX_M, positionOS) * _NoiseScale
				+ _NoiseScrollDirection * (_TimeParameters.x * -_NoiseScroll);
			float n = SAMPLE_TEXTURE3D_LOD(_3DNoise, sampler_3DNoise, p, 0).r * 2.0 - 1.0;
			n *= (1.0 - color.r) * _NoiseStr;
			return positionOS + float3(n, 0.0, 0.0);
		}

		// Dithered fade: near-camera fade (_CameraFadeOffset/_CameraFadeLength) * _Opacity, faded at
		// grazing angles by _Edgefade, through a 4x4 ordered dither.
		float GhostAlpha(float4 positionCS, float3 positionWS, float3 normalWS, float eyeDepth)
		{
			static const float bayer[16] = { 1, 9, 3, 11, 13, 5, 15, 7, 4, 12, 2, 10, 16, 8, 14, 6 };
			float3 V = PeakViewDirWS(positionWS);
			float edge = min(sqrt(1.0 - dot(normalWS, V)) * 1.2, 1.0);
			float fade = saturate((eyeDepth - _ProjectionParams.y - _CameraFadeOffset) / _CameraFadeLength) * saturate(_Opacity);
			fade *= saturate(1.0 - _Edgefade * edge);
			fade = min(fade * 1.00001, 1.0);
			float2 pixel = GetNormalizedScreenSpaceUV(positionCS.xy) * _ScaledScreenParams.xy;
			uint2 q = (uint2)(frac(pixel * 0.25) * 4.0);
			float threshold = bayer[min(q.x + q.y * 4u, 15u)] * 0.0625;
			return (fade >= threshold) ? 1.0 : 0.0;
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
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
			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float eyeDepth : TEXCOORD3;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionWS = TransformObjectToWorld(GhostVertexOS(v.positionOS.xyz, v.color));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				// eye depth of the undisplaced vertex
				o.eyeDepth = -TransformWorldToView(TransformObjectToWorld(v.positionOS.xyz)).z;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				float3 positionWS = i.positionWS;
				float3 normalRaw = i.normalWS;
				float3 N = normalize(normalRaw);
				float alpha = GhostAlpha(i.positionCS, positionWS, normalRaw, i.eyeDepth);
				PeakAlphaClip(alpha, _Cutoff);

				float3 V = PeakViewDirWS(positionWS);
				float rim = saturate(1.0 - (1.0 - dot(N, V)) * 1.5) * 0.3 + 0.2;

				// PEAK lighting with a fixed GGX term of 1/pi (roughness 1), metallic 0
				PeakMainLight light = PeakGetMainLight(positionWS);
				float diffuse = PeakWrapDiffuse(dot(N, light.direction), light.atten);
				float3 spec = PeakMainLightSpecular(1.0 / PI, 0.0, _SpecularPower, _AddSpecular, _NoShadowSpec, diffuse, light);
				float4 lv = PeakSampleLightVolume(positionWS + N * 2.0);
				float3 lighting = spec + PeakAdditionalLights(positionWS, N, 0.0) + lv.rgb - N.y;

				float3 base = lerp(_PlayerColor.rgb, _PlayerColor.rgb * lighting, _LightingAmount);
				float3 color = lerp(base, PeakSkyGradient(V), rim);
				float sun = pow(saturate(dot(-light.direction, V)), 88.0);
				color += base * (sun * light.color) * 8.0;

				PeakFogResult fog = PeakFog(positionWS, N, V, lv, true);
				color = lerp(color, fog.color, fog.amount);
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
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			#define PEAK_UIH_SHADOW
			#include "Assets/MCWeb/Shaders/PeakUiH.hlsl"
			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float eyeDepth : TEXCOORD3;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionWS = TransformObjectToWorld(GhostVertexOS(v.positionOS.xyz, v.color));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.positionCS = PeakShadowPositionCS(o.positionWS, o.normalWS);
				// eye depth of the undisplaced vertex
				o.eyeDepth = -TransformWorldToView(TransformObjectToWorld(v.positionOS.xyz)).z;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				PeakAlphaClip(GhostAlpha(i.positionCS, i.positionWS, i.normalWS, i.eyeDepth), _Cutoff);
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
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float eyeDepth : TEXCOORD3;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionWS = TransformObjectToWorld(GhostVertexOS(v.positionOS.xyz, v.color));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				// eye depth of the undisplaced vertex
				o.eyeDepth = -TransformWorldToView(TransformObjectToWorld(v.positionOS.xyz)).z;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				PeakAlphaClip(GhostAlpha(i.positionCS, i.positionWS, i.normalWS, i.eyeDepth), _Cutoff);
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
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float eyeDepth : TEXCOORD3;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionWS = TransformObjectToWorld(GhostVertexOS(v.positionOS.xyz, v.color));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				// eye depth of the undisplaced vertex
				o.eyeDepth = -TransformWorldToView(TransformObjectToWorld(v.positionOS.xyz)).z;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				clip(GhostAlpha(i.positionCS, i.positionWS, i.normalWS, i.eyeDepth) - _Cutoff);
				return half4(normalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
