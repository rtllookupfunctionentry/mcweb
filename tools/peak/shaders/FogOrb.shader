// FogOrb: translated from PEAK's D3D11 programs (Shader Graph Unlit,
// transparent, alpha clip at 0.01 in every pass). The fog sphere, seen from
// inside (Cull Front, ZTest Always): it reconstructs the scene position from
// the depth texture and fades the fog by its distance to the orb centre, the
// orb's local height, the camera distance and _CURRENT_SIZE.
// As in the original, the ShadowCaster / DepthOnly / DepthNormals passes also
// run the full alpha (and so read _CameraDepthTexture) to clip.
Shader "FogOrb" {
	Properties {
		_ENABLE ("ENABLE", Range(0, 1)) = 1
		[RemapSliders] _OPEN_REMAP ("OPEN_REMAP", Vector) = (0,1,0,0)
		_REVEAL_AMOUNT ("REVEAL_AMOUNT", Range(0, 1)) = 0
		_T ("T", 2D) = "white" {}
		_T_Str ("T_Str", Range(0, 1)) = 0
		_T_Emiss ("T_Emiss", Float) = 1
		_T_Scale ("T_Scale", Float) = 1
		_T_Scroll ("T_Scroll", Vector) = (0,0,0,0)
		_D_Str ("D_Str", Range(0, 1)) = 0
		_D_Scale ("D_Scale", Float) = 1
		_D_Scroll ("D_Scroll", Vector) = (0,0,0,0)
		_N_Scale ("N_Scale", Float) = 1
		_N_Scroll ("N_Scroll", Vector) = (0,0,0,0)
		_Fade1 ("Fade1", Float) = 1
		_Fade2 ("Fade2", Float) = 1
		_FadeLerp ("FadeLerp", Range(0, 1)) = 1
		_PADDING ("PADDING", Float) = 0
		_CURRENT_SIZE ("CURRENT_SIZE", Float) = 0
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
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float2 _T_Scroll;
			float2 _OPEN_REMAP;
			float2 _D_Scroll;
			float2 _N_Scroll;
			float _T_Emiss;
			float _T_Str;
			float _CURRENT_SIZE;
			float _FadeLerp;
			float _Fade2;
			float _Fade1;
			float _PADDING;
			float _N_Scale;
			float _D_Str;
			float _D_Scale;
			float _T_Scale;
			float _REVEAL_AMOUNT;
			float _ENABLE;
		CBUFFER_END

		TEXTURE2D(_T); SAMPLER(sampler_T);

		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"

		struct Attributes {
			float4 positionOS : POSITION;
			float3 normalOS : NORMAL;
			float4 uv0 : TEXCOORD0;
			UNITY_VERTEX_INPUT_INSTANCE_ID
		};

		struct Varyings {
			float4 positionCS : SV_POSITION;
			float3 positionWS : TEXCOORD0;
			float3 normalWS : TEXCOORD1;
			float2 uv0 : TEXCOORD2;
			UNITY_VERTEX_OUTPUT_STEREO
		};

		Varyings FogOrbVaryings(Attributes input, out float3 positionWS, out float3 normalWS) {
			Varyings output = (Varyings)0;
			UNITY_SETUP_INSTANCE_ID(input);
			UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
			positionWS = TransformObjectToWorld(input.positionOS.xyz);
			normalWS = TransformObjectToWorldNormal(input.normalOS);
			output.positionWS = positionWS;
			output.normalWS = normalWS;
			output.uv0 = input.uv0.xy;
			return output;
		}

		Varyings vert(Attributes input) {
			float3 positionWS, normalWS;
			Varyings output = FogOrbVaryings(input, positionWS, normalWS);
			output.positionCS = TransformWorldToHClip(positionWS);
			return output;
		}

		Varyings vertShadow(Attributes input) {
			float3 positionWS, normalWS;
			Varyings output = FogOrbVaryings(input, positionWS, normalWS);
			output.positionCS = PeakShadowPositionCS(positionWS, normalWS);
			return output;
		}

		float Smooth01(float x) { return x * x * (3.0 - 2.0 * x); }

		// The graph's alpha and colour value.
		float FogOrbSurface(Varyings input, out float colorValue) {
			float time = _TimeParameters.x;

			// scene position behind this pixel
			float2 screenUV = PeakScreenUV(input.positionCS);
			float rawDepth = PeakSceneRawDepth(screenUV);
			float3 scenePosWS = ComputeWorldSpacePosition(screenUV, rawDepth, UNITY_MATRIX_I_VP);

			float3 orbPosWS = GetObjectToWorldMatrix()._m03_m13_m23;
			float2 fromOrb = scenePosWS.xz - orbPosWS.xz;
			float angle = atan2(fromOrb.x, fromOrb.y);
			float2 polar = float2(angle * 0.318310, pow(length(fromOrb), 0.2));

			// noise taps from _T
			float2 nUV = (time * _N_Scroll * 0.1 + polar) * _N_Scale;
			float2 dUV = (time * _D_Scroll * 0.1 + input.uv0 * float2(2.0, 1.0)) * _D_Scale;
			float distortTex = SAMPLE_TEXTURE2D(_T, sampler_T, dUV).r;
			float noiseTex = SAMPLE_TEXTURE2D(_T, sampler_T, nUV).r;

			// scene point in orb space
			float sceneLocalZ = TransformWorldToObject(scenePosWS).z;
			float sceneDist = distance(scenePosWS, orbPosWS);
			float scaleX = length(float3(UNITY_MATRIX_M._m00, UNITY_MATRIX_M._m01, UNITY_MATRIX_M._m02));
			float heightA = sceneLocalZ * scaleX - 15.0;
			float heightB = sceneLocalZ * scaleX + 385.0;
			bool sceneNear = 800.0 >= sceneDist;

			float fade = max(heightA, sceneDist + _PADDING - scaleX * 0.5);
			fade = noiseTex * 5.0 + fade;
			float fade1 = saturate(fade / _Fade1);
			float fade2 = saturate(fade / _Fade2);
			float fadeMix = lerp(fade1, fade2, _FadeLerp);

			// opening by the normal's direction
			float3 normalWS = normalize(normalize(input.normalWS));
			float open = (dot(float2(0.287348, 0.957826), normalWS.yz) - 1.0) * -0.3 + 0.2;
			float2 tUV = (input.uv0 * float2(2.0, 1.0) + time * _T_Scroll * 0.1) * _T_Scale + distortTex * _D_Str;
			float texT = SAMPLE_TEXTURE2D(_T, sampler_T, tUV).r;
			open = texT * 0.1 + open;
			float2 openRange = _REVEAL_AMOUNT * _REVEAL_AMOUNT + _OPEN_REMAP;
			open = Smooth01(saturate((open * 0.5 - openRange.x) / (openRange.y - openRange.x)));
			open *= fadeMix;

			float bandA = Smooth01(saturate((distortTex * 25.0 + heightA) * 0.04));
			float bandB = Smooth01(saturate((texT * -500.0 + heightB) * 0.001429));
			float farMask = sceneNear ? 0.0 : 1.0;
			float band = farMask * (bandB - bandA) + bandA;

			float camDist = distance(_WorldSpaceCameraPos, orbPosWS);
			float camNear50 = Smooth01(saturate((camDist - 50.0) * -0.04));
			float camNear300 = Smooth01(saturate((camDist - 300.0) * -0.006667));
			band *= camNear300;

			float inside = _CURRENT_SIZE - camDist;
			float3 insideT = saturate((inside + float3(-35.0, -150.0, -5.0)) * float3(-0.1, -0.008, -0.016667));
			float top = saturate((distortTex * 0.2 + input.uv0.y - 1.0) * -2.0);
			float topS = Smooth01(top);
			float topMask = lerp(topS, 1.0, camNear50);
			float colorNear = (sceneNear ? 1.0 : 0.0) * (1.0 - Smooth01(insideT.x));
			topMask *= Smooth01(insideT.y);

			float fragDist = distance(input.positionWS, _WorldSpaceCameraPos);
			float farFade = Smooth01(saturate((fragDist - 800.0) * -0.003333));
			topMask *= farMask * (farFade - 1.0) + 1.0;

			float alpha = max(band, topMask) * open;
			alpha = max(Smooth01(insideT.z), alpha);
			alpha *= _ENABLE;

			// colour: T vs noise tap, by how deep in the fade
			float deep = 1.0 - Smooth01(saturate((fadeMix - 0.8) * 5.0));
			float mixTN = lerp(deep, 1.0, colorNear);
			colorValue = lerp(texT, noiseTex, mixTN);
			colorValue = (colorValue - 1.0) * _T_Str + 1.0;
			return alpha;
		}

		// URP's AlphaClip (alpha-to-coverage sharpening when available), cutoff 0.01
		void FogOrbClip(float alpha) {
			float cutoff = 0.01;
			float dAlpha = fwidth(alpha);
			float sharpened = saturate((alpha - cutoff - 0.5 * dAlpha) / max(dAlpha, 0.0001) + 1.0) - 0.0001;
			clip((_AlphaToMaskAvailable != 0.0) ? sharpened : alpha - cutoff);
		}

		half4 frag(Varyings input) : SV_Target {
			UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
			float colorValue;
			float alpha = FogOrbSurface(input, colorValue);
			FogOrbClip(alpha);
			return half4(colorValue * _T_Emiss.xxx, alpha);
		}

		half4 fragClipOnly(Varyings input) : SV_Target {
			float colorValue;
			FogOrbClip(FogOrbSurface(input, colorValue));
			return 0;
		}

		half4 fragDepthNormals(Varyings input) : SV_Target {
			float colorValue;
			FogOrbClip(FogOrbSurface(input, colorValue));
			return half4(NormalizeNormalPerPixel(input.normalWS), 0.0);
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest Always
			Cull Front

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode"="ShadowCaster" }
			ZWrite On
			ZTest LEqual
			Cull Front
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vertShadow
			#pragma fragment fragClipOnly
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode"="DepthOnly" }
			ZWrite On
			ZTest LEqual
			Cull Front
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment fragClipOnly
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			ZWrite On
			ZTest LEqual
			Cull Front

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment fragDepthNormals
			ENDHLSL
		}
	}
	Fallback Off
}
