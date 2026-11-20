// GD/SphereFog: translated from PEAK's D3D11 programs (Shader Graph Unlit,
// transparent, ZTest Always). The fog sphere seen from inside: the scene
// position is rebuilt from the depth texture and several masks (ground fade,
// sky fog, distance, "fully inside", close range, reveal) build the alpha;
// colour is the sky gradient + sun, darkened by a fake mountain silhouette.
//
// Difference from the D3D11 code: the scene position comes from URP's
// ComputeWorldSpacePosition(screenUV, rawDepth, UNITY_MATRIX_I_VP) instead of
// the graph's hand-built unity_CameraInvProjection / unity_CameraToWorld
// reconstruction with a D3D (1 - depth) flip; same position, correct on GL.
Shader "GD/SphereFog" {
	Properties {
		_FogCenter ("Fog Center", Vector) = (0,0,0,0)
		_FogDepth ("Fog Depth", Float) = 1
		_SphereUVScale ("Sphere UV Scale", Float) = 0
		[Header(Distortion)] [Header(.)] _DistortTexture ("Distort Texture", 2D) = "white" {}
		_DistortTexScale ("DistortTexScale", Float) = 0
		_DistorttexMovement ("Distort tex Movement", Vector) = (0,0,0,0)
		[Header(Ground )] [Header(.)] _GroundFadeSoftness ("Ground Fade Softness", Float) = 0
		_GroundFadeOffset ("Ground Fade Offset", Float) = 0
		_GroundFadeTextureInfluence ("Ground Fade Texture Influence", Float) = 0
		_GroundFadeSoftness2 ("Ground Fade Softness 2", Float) = 0
		_GroundFadeOffset2 ("Ground Fade Offset 2", Float) = 0
		_GroundFadeTextureInfluence2 ("Ground Fade Texture Influence 2", Float) = 0
		[Header(Distance )] [Header(.)] _DistanceVisibilitysoftness ("Distance Visibility softness", Float) = 0.1
		_DistanceVisibilityOffset ("Distance Visibility Offset", Float) = 0.1
		_DistanceMaskNoise ("Distance Mask Noise", Float) = 0
		[Header(Fully Inside)] [Header(.)] _InFogThresholdSoftness ("In Fog Threshold Softness", Float) = 0.1
		_InFogThresholdOffset ("In Fog Threshold Offset", Float) = 0.1
		[Header(In Fog Visibility)] [Header(.)] _CloseDistance ("Close Distance", Float) = 1
		[RemapSliders] _CloseFogTightness ("Close Fog Tightness", Vector) = (0,1,0,0)
		_CloseMaskAmount ("Close Mask Amount", Range(0, 1)) = 0
		_CloseMaskNoise ("Close Mask Noise", Float) = 0
		[Header(Sky Fog)] [Header(.)] _SkyFogPosition ("Sky Fog Position", Float) = 0
		_SkyFogSoftness ("Sky Fog Softness", Float) = 0
		_SkyFogTextureInfluence ("Sky Fog Texture Influence", Float) = 0
		[Header(Inside Fog Noise)] [Header(.)] _Innernoise ("Inner noise", 2D) = "white" {}
		_NoiseScale ("Noise Scale", Float) = 0.5
		_Insidefognoisemovement ("Inside fog noise movement", Vector) = (0,0,0,0)
		_InsideNoiseDistortAmount ("Inside Noise Distort Amount", Float) = 0
		_FogtintColor ("Fog tint Color", Vector) = (0,0,0,0)
		[Toggle] _DebugColor ("Debug Color", Float) = 0
		[Toggle] _DebugAlphaMasks ("Debug Alpha Masks", Float) = 0
		_DebugAlphaMaskIndex ("Debug Alpha Mask Index", Float) = 0
		_RevealAmount ("Reveal Amount", Range(0, 1)) = 0
		_TextureSample0 ("Texture Sample 0", 2D) = "white" {}
		_MountainScale ("Mountain Scale", Float) = 0.01
		_MountainTextureDistort ("Mountain Texture Distort", Float) = 0.01
		_MountainOffset ("Mountain Offset", Vector) = (0,0,0,0)
		_FakeMountainAmount ("Fake Mountain Amount", Range(0, 1)) = 0
		_Enabled ("Enabled", Float) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _FogtintColor;
			float3 _FogCenter;
			float3 _Insidefognoisemovement;
			float3 _DistorttexMovement;
			float2 _CloseFogTightness;
			float2 _MountainOffset;
			float _DebugColor;
			float _SkyFogSoftness;
			float _SkyFogTextureInfluence;
			float _DistanceVisibilitysoftness;
			float _DistanceVisibilityOffset;
			float _DistanceMaskNoise;
			float _InFogThresholdSoftness;
			float _SkyFogPosition;
			float _CloseDistance;
			float _CloseMaskNoise;
			float _CloseMaskAmount;
			float _RevealAmount;
			float _InFogThresholdOffset;
			float _GroundFadeTextureInfluence;
			float _GroundFadeTextureInfluence2;
			float _GroundFadeSoftness;
			float _DebugAlphaMaskIndex; // read as an int in the original (itof)
			float _GroundFadeOffset2;
			float _GroundFadeSoftness2;
			float _DebugAlphaMasks;
			float _MountainTextureDistort;
			float _MountainScale;
			float _FakeMountainAmount;
			float _InsideNoiseDistortAmount;
			float _DistortTexScale;
			float _SphereUVScale;
			float _FogDepth;
			float _NoiseScale;
			float _GroundFadeOffset;
			float _Enabled;
		CBUFFER_END

		TEXTURE2D(_DistortTexture); SAMPLER(sampler_DistortTexture);
		TEXTURE2D(_Innernoise); SAMPLER(sampler_Innernoise);
		TEXTURE2D(_TextureSample0); SAMPLER(sampler_TextureSample0);

		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest Always
			Cull Back

			HLSLPROGRAM
			#pragma vertex PeakEnvDForwardVert
			#pragma fragment frag

			// PEAK globals
			float4 SkyBottomColor;      // DayNightManager
			float4 SkyMidColor;
			float4 SkyTopColor;
			float FakeMountainEnabled;  // Shader.SetGlobalFloat("FakeMountainEnabled")
			float CloseDistanceMod;     // Shader.SetGlobalFloat("CloseDistanceMod")

			float SphereFogSmooth01(float t) { return t * t * (3.0 - 2.0 * t); }

			half4 frag(PeakEnvDForwardVaryings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float3 camPos = _WorldSpaceCameraPos.xyz;

				// scene behind this pixel
				float2 screenUV = PeakScreenUV(input.positionCS);
				float rawDepth = PeakSceneRawDepth(screenUV);
				bool isSky = LinearEyeDepth(rawDepth, _ZBufferParams) >= 888.0;
				float skyMask = isSky ? 1.0 : 0.0;
				float3 scenePos = ComputeWorldSpacePosition(screenUV, rawDepth, UNITY_MATRIX_I_VP);
				float sceneDist = length(camPos - scenePos);
				float closeRamp = min(sceneDist * 0.05, 1.0);

				// view direction mapped onto a sphere
				float3 V = GetWorldSpaceNormalizeViewDir(input.positionWS);
				float2 sphereUV = float2(atan2(V.x, V.z) * 0.636620, V.y);

				float2 distortUV = sphereUV * _FogDepth * _SphereUVScale * _DistortTexScale + _TimeParameters.x * _DistorttexMovement.xy;
				float distort = SAMPLE_TEXTURE2D(_DistortTexture, sampler_DistortTexture, distortUV).r * 2.0 - 1.0;

				float camToCenter = length(camPos - _FogCenter);
				float camInside = _FogDepth - camToCenter;
				float2 drift = (_TimeParameters.x - camToCenter) * _Insidefognoisemovement.xy;
				float2 uvA = sphereUV * _NoiseScale + drift + distort * _InsideNoiseDistortAmount;
				float2 uvB = sphereUV * _NoiseScale * 0.5 - drift + distort * _InsideNoiseDistortAmount;
				float noise = max(SAMPLE_TEXTURE2D(_Innernoise, sampler_Innernoise, uvA).r,
				                  SAMPLE_TEXTURE2D(_Innernoise, sampler_Innernoise, uvB).r);
				noise = lerp(noise, 0.5, SphereFogSmooth01(saturate((abs(V.y) - 0.8) * 5.0)));
				float nc = closeRamp * noise;

				// ground fades: how deep inside the sphere the scene point is
				float sceneInside = _FogDepth - length(_FogCenter - scenePos);
				float a2 = nc * _GroundFadeTextureInfluence2 + _GroundFadeOffset2;
				float gf2 = PeakSmoothstepEdges(a2 + _GroundFadeSoftness2, a2, sceneInside);
				float a1 = nc * _GroundFadeTextureInfluence + _GroundFadeOffset;
				float gf1 = PeakSmoothstepEdges(a1 + _GroundFadeSoftness, a1, sceneInside);
				float ground = lerp(gf2, gf1, 0.5);
				float groundMasked = isSky ? 0.0 : ground;

				// sky fog: distance to the sphere's surface in the scene direction
				float3 fromCenter = scenePos - _FogCenter;
				float mountainHeight = saturate(fromCenter.z - 20.0); // (z, as the graph has it)
				float3 surfacePoint = normalize(fromCenter) * _FogDepth + _FogCenter;
				float surfaceDist = length(surfacePoint - camPos) + _SkyFogTextureInfluence * nc;
				float k = SphereFogSmooth01(saturate(noise + noise)) * 0.2 + 0.8;
				float p = _SkyFogPosition - _FogDepth * 0.5;
				float q = (_SkyFogPosition - _SkyFogSoftness) - _FogDepth * 0.5;
				float skyFog = SphereFogSmooth01(saturate((surfaceDist - p * k) / (q * k - p * k)));
				float skyFogMasked = skyMask * skyFog;
				float combined = skyFog * skyMask + groundMasked;

				// distance visibility and "fully inside"
				float e = nc * _DistanceMaskNoise + camInside;
				float distVis = PeakSmoothstepEdges(_DistanceVisibilitysoftness + _DistanceVisibilityOffset, _DistanceVisibilityOffset, e);
				float inFog = PeakSmoothstepEdges(_InFogThresholdSoftness + _InFogThresholdOffset, _InFogThresholdOffset, e);
				combined = combined * distVis + inFog;

				// close range
				float closeT = saturate(nc * _CloseMaskNoise + sceneDist / (CloseDistanceMod * _CloseDistance));
				float closeAmount = saturate((CloseDistanceMod - 1.0) * (1.0 - _CloseMaskAmount) * 0.2 + _CloseMaskAmount);
				float closeMask = lerp(1.0, PeakSmoothstep(_CloseFogTightness, closeT), closeAmount);
				combined *= closeMask;

				// reveal sweep
				float sweep = dot(float2(0.099504, 0.995037), V.yz) * 0.5;
				float reveal = saturate(nc * 0.3 + (sweep - (_RevealAmount * 1.2 - 0.1) + 1.0));
				reveal = SphereFogSmooth01(saturate((reveal - 0.5) * 9.999998));
				float alpha = saturate(reveal * combined);

				// debug: show one mask (index read as an int in the original)
				float maskIndex = _DebugAlphaMaskIndex;
				float debugValue = (maskIndex == 0.0 ? ground : 0.0)
				                 + (inFog == 2.0 ? maskIndex : 0.0) // literal: the compiled code tests inFog == 2
				                 + (maskIndex == 1.0 ? skyFogMasked : 0.0)
				                 + (maskIndex == 3.0 ? closeMask : 0.0);
				alpha = (_DebugAlphaMasks != 0.0) ? debugValue : alpha;
				alpha *= _Enabled;

				// colour: sky gradient + sun, a bit of light in the noise
				float rayY = -V.y;
				float3 color = lerp(SkyBottomColor.xyz, SkyMidColor.xyz, saturate((rayY - 0.5) * 0.105263 + 1.0));
				color = lerp(color, SkyTopColor.xyz, saturate(rayY));
				float sun = saturate(dot(-_MainLightPosition.xyz, V));
				float lightMax = max(max(_MainLightColor.y, _MainLightColor.x), _MainLightColor.z) + 1e-7;
				color += (sun * sun) * (_MainLightColor.xyz / lightMax) * lightMax;
				color += (lightMax * 0.1) * nc;

				// fake mountain silhouette below the horizon
				float2 mountainUV = (V.xy / V.z) * _MountainScale;
				float k2 = 1.0 - (camPos.z - (_FogCenter.z + 55.0));
				mountainUV = mountainUV * k2 * (V.z <= 0.0 ? 1.0 : 0.0) + _MountainOffset;
				mountainUV = saturate(noise * _MountainTextureDistort + mountainUV);
				float mountain = SAMPLE_TEXTURE2D(_TextureSample0, sampler_TextureSample0, mountainUV).r;
				mountain *= (V.z <= -0.1 ? 1.0 : 0.0) * mountainHeight * FakeMountainEnabled * _FakeMountainAmount;
				color -= mountain * color;
				color *= _FogtintColor.xyz;
				color = (_DebugColor != 0.0) ? float3(1.0, 0.0, 0.0) : color;

				return half4(color, alpha);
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
			#pragma vertex PeakEnvDShadowVert
			#pragma fragment PeakEnvDNullFrag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode"="DepthOnly" }
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex PeakEnvDDepthVert
			#pragma fragment PeakEnvDNullFrag
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex PeakEnvDDepthVert
			#pragma fragment PeakEnvDDepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
