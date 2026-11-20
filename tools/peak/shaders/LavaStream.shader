// LavaStream: translated from PEAK's D3D11 programs (Shader Graph Unlit,
// transparent with depth write, alpha clipped). Lava falls: texture wrapped
// around the stream (atan2 of the normal), three colour bands from remapped
// texture values and the scene-depth edge, then PEAK's world fog. Alpha is
// the fog-sphere / near-camera fade, clipped at _Cutoff in every pass.
// Differences: the original also writes SV_DepthLessEqual = its own
// SV_Position.z (an unchanged depth); that output is left out here. The
// fewest-keyword variant was compiled with _ADDITIONAL_LIGHT_SHADOWS but reads
// no additional lights, so the keyword is not kept.
Shader "LavaStream" {
	Properties {
		[HideInInspector] _Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
		_T ("T", 2D) = "white" {}
		_T_Scale ("T_Scale", Float) = 1
		_T_Scroll ("T_Scroll", Vector) = (0,0,0,0)
		_D ("D", 2D) = "white" {}
		_D_Scale ("D_Scale", Float) = 1
		_D_Scroll ("D_Scroll", Vector) = (0,0,0,0)
		_D_Str ("D_Str", Float) = 0
		[HDR] _Color1 ("Color 1", Vector) = (0,0,0,1)
		[HDR] _Color2 ("Color 2", Vector) = (1,1,1,1)
		[HDR] _Color3 ("Color 3", Vector) = (1,1,1,1)
		[RemapSliders] _C_Remap1 ("C_Remap 1", Vector) = (0,1,0,0)
		[RemapSliders] _C_Remap2 ("C_Remap 1", Vector) = (0,1,0,0)
		_C_Remaps ("C_Remaps", Range(0, 1)) = 0
		_EdgeWidth ("EdgeWidth", Float) = 3
		[RemapSliders] _C3_Remap ("C3_Remap", Vector) = (0,1,0,0)
		[RemapSliders] _C3_T_Remap ("C3_T_Remap", Vector) = (0,1,0,0)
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

#ifndef MCWEB_ALPHA_CLIP
#define MCWEB_ALPHA_CLIP
// URP AlphaClip() (only defined with _ALPHATEST_ON there); PEAK's graphs always clip.
half MCWebAlphaClip(half alpha, half cutoff)
{
    bool a2c = _AlphaToMaskAvailable != 0.0;
    bool zeroCutoff = (cutoff <= 0.0);
    half dAlpha = fwidth(alpha);
    half a2cAlpha = zeroCutoff ? 1.0 : saturate(((alpha - cutoff - (0.5 * dAlpha)) / max(dAlpha, 0.0001)) + 1.0);
    clip((a2c && !zeroCutoff) ? (a2cAlpha - 0.0001) : (alpha - cutoff));
    return a2c ? a2cAlpha : alpha;
}
#endif

		CBUFFER_START(UnityPerMaterial)
			float4 _Color1;
			float4 _Color2;
			float4 _Color3;
			float2 _C_Remap1;
			float2 _T_Scroll;
			float2 _D_Scroll;
			float2 _C_Remap2;
			float2 _C3_Remap;
			float2 _C3_T_Remap;
			float _T_Scale;
			float _D_Scale;
			float _D_Str;
			float _C_Remaps;
			float _EdgeWidth;
			float _LavaStreamPad0; // 116: unused in the original layout
			float _Cutoff;
		CBUFFER_END

		TEXTURE2D(_T); SAMPLER(sampler_T);
		TEXTURE2D(_D); SAMPLER(sampler_D);

		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"

		// ---- PEAK world fog (the fog sub-graph the Lava graphs share) ----
		// Globals set by the game's scripts (DayNightManager, WindChillZone /
		// weather, FogConfig, LightVolume.SetShaderVars ...). HeightFogAmount is
		// declared in PeakEnvD.hlsl.
		float4 SkyBottomColor;
		float4 SkyMidColor;
		float4 SkyTopColor;
		float3 _GridOffset;
		float _RaySpacing;
		float3 _GridRes;
		float _AmbienceStrength;
		float _AmbienceMin;
		float WindSkyBrightnessValue;
		float3 WindRotationAxis;
		float WindRotationAngle;
		float WindSphereScale;
		float2 WindSpeed;
		float WindTextureInfluence;
		float4 WindTint;
		float WindMixInfluence;
		float _WeatherBlend;
		float4 DeepFogColor;
		float GloomVisibiltyOffset;
		float InSpace;
		float HeightFogHeight;
		float GloomSoften;
		float3 SafeZonePosition;
		float GloomSafeZoneAmount;
		float FogCutoutMin;
		float FogCutoutMax;
		float3 FogCutoutPosition;
		float FogCutoutAmount;
		float MAXFOG;
		float EXTRAFOG;
		float USEFOG;
		float WindFogDensity;
		float WindFogTextureDensity;
		float BandFogAmount;
		float _FogSphereSize;
		float3 FogCenter;
		float FogEnabled; // an int in the original (itof); 0 or 1

		TEXTURE3D(_LightMap); SAMPLER(sampler_LightMap);
		TEXTURE2D(_WindTexture); SAMPLER(sampler_WindTexture);
		TEXTURE2D(FogTexture); SAMPLER(samplerFogTexture);

		float PeakSS(float t) { return t * t * (3.0 - 2.0 * t); } // smoothstep tail on a saturated value

		float3 PeakLightVolumeUVW(float3 positionWS, float3 normalWS)
		{
			return ((normalWS * 2.0 + positionWS - _GridOffset) / _RaySpacing + 0.5) / _GridRes;
		}

		// Shader Graph Rotate About Axis (radians)
		float3 PeakRotateAboutAxis(float3 v, float3 axis, float angle)
		{
			float s, c;
			sincos(angle, s, c);
			float oc = 1.0 - c;
			axis = normalize(axis);
			float3x3 m = float3x3(
				oc * axis.x * axis.x + c,          oc * axis.x * axis.y - axis.z * s, oc * axis.z * axis.x + axis.y * s,
				oc * axis.x * axis.y + axis.z * s, oc * axis.y * axis.y + c,          oc * axis.y * axis.z - axis.x * s,
				oc * axis.z * axis.x - axis.y * s, oc * axis.y * axis.z + axis.x * s, oc * axis.z * axis.z + c);
			return mul(m, v);
		}

		// Bottom -> mid -> top sky colour along the view ray (v points at the viewer)
		float3 PeakSkyGradient(float3 v)
		{
			float invLen = rsqrt(dot(v, v));
			float mid = saturate((-v.y * invLen - 0.5) * 0.105263 + 1.0);
			float top = saturate(-(v.y * invLen));
			float3 sky = lerp(SkyBottomColor.rgb, SkyMidColor.rgb, mid);
			return lerp(sky, SkyTopColor.rgb, top);
		}

		// Blends baseColor into PEAK's fog (distance fog, wind/weather sky, gloom
		// height fog, safe zone, fog cutout). normalWS = normalized normal.
		float3 PeakFog(float3 positionWS, float3 normalWS, float3 baseColor)
		{
			float3 camPos = _WorldSpaceCameraPos;
			float time = _TimeParameters.x;
			float3 V = GetWorldSpaceNormalizeViewDir(positionWS);

			// wind / weather sky
			float skyBright = WindSkyBrightnessValue * ((SkyMidColor.y + SkyMidColor.x + SkyMidColor.z) * 0.333333 - 1.0) + 1.0;
			float3 R = PeakRotateAboutAxis(V, WindRotationAxis, WindRotationAngle * 0.017453);
			float2 windUV = float2(atan2(R.x, R.z) * WindSphereScale, R.y) * float2(0.636620, WindSphereScale) + time * WindSpeed;
			float wind = SAMPLE_TEXTURE2D_LOD(_WindTexture, sampler_WindTexture, windUV, 0).r;
			wind = PeakSS(saturate((abs(R.y) - 0.7) * 3.333333)) * (0.5 - wind) + wind;
			float windDensity = wind * WindFogTextureDensity + WindFogDensity;
			float3 windColor = (skyBright * (WindTextureInfluence * (wind - 1.0) + 1.0)) * WindTint.rgb;

			float farX = PeakSS(saturate((abs(positionWS.x) - 100.0) * 0.018182));

			// light volume at the fragment and at the camera
			float4 lv = SAMPLE_TEXTURE3D(_LightMap, sampler_LightMap, PeakLightVolumeUVW(positionWS, normalWS)) * _AmbienceStrength;
			lv = lv * (1.0 - _AmbienceMin) + _AmbienceMin;
			float lvCam = SAMPLE_TEXTURE3D(_LightMap, sampler_LightMap, PeakLightVolumeUVW(camPos, normalWS)).a * _AmbienceStrength;
			lvCam = lvCam * (1.0 - _AmbienceMin) + _AmbienceMin;
			float camLit = PeakSS(saturate((lvCam - 0.15) * 6.666667));

			float dist = length(positionWS - camPos);
			float3 skyA = PeakSkyGradient(V * float3(1.0, 0.5, 1.0));
			float3 fogColor = (lv.rgb - lv.a) * (1.0 - min(dist * 0.005, 1.0)) + skyA;
			fogColor = farX * (skyA - fogColor) + fogColor;
			float3 skyB = PeakSkyGradient(V);
			float3 weatherColor = windColor * (WindMixInfluence * (skyB - 1.0) + 1.0);
			fogColor = _WeatherBlend * (weatherColor - fogColor) + fogColor;

			// gloom noise
			float t01 = time * 0.01;
			float2 fogUV1 = float2(atan2(V.x, V.z), V.y) * float2(0.318310, 0.5) + t01 + camPos.xy * 0.001;
			float2 fogUV2 = V.xz / (abs(V.y) + 1.0) + time * 0.01;
			float f1 = SAMPLE_TEXTURE2D(FogTexture, samplerFogTexture, fogUV1).r;
			float noise = saturate(SAMPLE_TEXTURE2D(FogTexture, samplerFogTexture, fogUV2 * 3.0 + f1).r);

			float p = pow(noise * 2.0 + dist, 0.2) - GloomVisibiltyOffset * 0.1;
			float deep = noise * PeakSS(saturate((p - 1.5) * 2.0));
			float pFar = PeakSS(saturate((p - 0.75) * 0.8));

			float lightMax = max(max(_MainLightColor.y, _MainLightColor.x), _MainLightColor.z) + 1e-7;
			float3 lightTint = _MainLightColor.rgb / lightMax;
			float3 gloomColor = lightTint * 0.1 + DeepFogColor.rgb;
			gloomColor = deep * (DeepFogColor.rgb - gloomColor) + gloomColor;
			gloomColor = saturate(lightTint * 0.1 + gloomColor);
			gloomColor = gloomColor - InSpace * gloomColor;

			// gloom height fog
			float h = positionWS.y - HeightFogHeight;
			float camBelow = saturate(((camPos - positionWS).y - 10.0) * 0.02);
			float heightNoise = 1.0 - PeakSS(saturate((noise * 99.0 + h) * 0.001001));
			float hn = noise + h;
			float a0 = PeakSS(saturate(hn));
			float a1 = PeakSS(saturate((h + 25.0) * 0.028571));
			float camH = camPos.y - HeightFogHeight;
			float camUp = min(PeakSS(saturate((camH - 10.0) * 0.014286)), 1.0);
			float bandH = camUp * (a1 - a0) + a0;
			float a2 = PeakSS(saturate((hn + 10.0) * 0.05));
			bandH = GloomSoften * (a2 - bandH) + bandH;
			float gloom = (1.0 - bandH) * pFar;
			float g = PeakSS(saturate((dist - 500.0) * 0.000667)) * (heightNoise - gloom * 0.96) + gloom * 0.96;
			float camAbove = PeakSS(saturate(camH + 0.5));
			float gloomAmount = (camAbove * (g - pFar) + pFar) * HeightFogAmount;

			// safe zone
			float sz = min(PeakSS(saturate(noise + length(SafeZonePosition - positionWS) - 7.0)), 1.0);
			float szCam = PeakSS(saturate((length(SafeZonePosition - camPos) - 10.0) * 0.05));
			sz = szCam * (1.0 - sz) + sz;
			float safe = GloomSafeZoneAmount * (sz * 0.8 - 0.8) + 1.0;
			float gloomMix = (GloomSoften * (gloomAmount * safe - 1.0) + 1.0) * HeightFogAmount;
			fogColor = gloomMix * (gloomColor - fogColor) + fogColor;

			// how much fog
			float fogDist = camLit * (windDensity - 250.0) + 250.0;
			float distFog = saturate(dist / fogDist);
			float m = 1.0 - PeakSS(saturate((1.0 / MAXFOG) * (dist - 100.0)));
			float m2 = 1.0 - m * m;
			float m4 = 1.0 - (m * m) * (m * m);
			float maxFog = max(EXTRAFOG * (m4 - m2) + m2, 0.0);
			maxFog = max(farX, maxFog) * USEFOG;
			float cut = PeakSS(saturate((length(FogCutoutPosition - positionWS) - FogCutoutMin) * (1.0 / (FogCutoutMax - FogCutoutMin))));
			float cutKeep = 1.0 - FogCutoutAmount;
			cut = cut * (1.0 - cutKeep) + cutKeep;
			float amount = _WeatherBlend * (distFog - cut * maxFog) + maxFog * cut;
			amount = PeakSS(camBelow) * BandFogAmount + amount;
			amount = saturate(gloomAmount * safe + amount);

			return amount * (fogColor - baseColor) + baseColor;
		}

		// Alpha: fades the surface near the camera and outside the fog sphere.
		float PeakFogSphereAlpha(float3 positionWS)
		{
			float3 camPos = _WorldSpaceCameraPos;
			float nearFade = PeakSS(saturate((length(camPos - positionWS) - 5.0) * 0.125));
			float inSphere = PeakSS(saturate((_FogSphereSize - length(positionWS - FogCenter) + 5.0) * 0.1)) - 1.0;
			float camD = _FogSphereSize - length(camPos - FogCenter);
			float camOut = PeakSS(saturate((camD - 70.0) * -0.025));
			float camIn = PeakSS(saturate((camD + 12.0) * 0.083333));
			float a = (camOut * inSphere + 1.0) * camIn - 1.0;
			return FogEnabled * (a * nearFade) + 1.0;
		}
		struct LavaStreamAttributes {
			float4 positionOS : POSITION;
			float3 normalOS : NORMAL;
			float4 uv0 : TEXCOORD0;
			UNITY_VERTEX_INPUT_INSTANCE_ID
		};

		struct LavaStreamVaryings {
			float4 positionCS : SV_POSITION;
			float3 positionWS : TEXCOORD0;
			float3 normalWS : TEXCOORD1;
			float2 uv : TEXCOORD2;
			UNITY_VERTEX_OUTPUT_STEREO
		};

		LavaStreamVaryings LavaStreamVertCommon(LavaStreamAttributes input, bool shadowCaster)
		{
			LavaStreamVaryings output = (LavaStreamVaryings)0;
			UNITY_SETUP_INSTANCE_ID(input);
			UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
			float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
			float3 normalWS = TransformObjectToWorldNormal(input.normalOS);
			output.positionCS = shadowCaster ? PeakShadowPositionCS(positionWS, normalWS) : TransformWorldToHClip(positionWS);
			output.positionWS = positionWS;
			output.normalWS = normalWS;
			output.uv = input.uv0.xy;
			return output;
		}

		LavaStreamVaryings LavaStreamVert(LavaStreamAttributes input) { return LavaStreamVertCommon(input, false); }
		LavaStreamVaryings LavaStreamShadowVert(LavaStreamAttributes input) { return LavaStreamVertCommon(input, true); }

		// ShadowCaster / DepthOnly: URP alpha clip (alpha-to-coverage aware)
		half4 LavaStreamClipFrag(LavaStreamVaryings input) : SV_Target
		{
			MCWebAlphaClip(PeakFogSphereAlpha(input.positionWS), _Cutoff);
			return 0;
		}

		// DepthNormals: plain clip, then the normal
		half4 LavaStreamDepthNormalsFrag(LavaStreamVaryings input) : SV_Target
		{
			clip(PeakFogSphereAlpha(input.positionWS) - _Cutoff);
			return half4(NormalizeNormalPerPixel(input.normalWS), 0.0);
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex LavaStreamVert
			#pragma fragment frag

			half4 frag(LavaStreamVaryings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float3 positionWS = input.positionWS;
				float alpha = PeakFogSphereAlpha(positionWS);
				MCWebAlphaClip(alpha, _Cutoff);

				// edge against the scene behind
				float2 screenUV = PeakScreenUV(input.positionCS);
				float depthDiff = PeakSceneEyeDepth(screenUV) - PeakFragmentEyeDepth(input.positionCS);
				float edge = min(abs(depthDiff / _EdgeWidth), 1.0);

				// uv around the stream
				float3 normalWS = normalize(input.normalWS);
				float2 uv = float2(atan2(normalWS.x, normalWS.z) * 0.318310, input.uv.y * 0.3);
				float2 uvD = (_D_Scroll * _TimeParameters.x + uv) * _D_Scale;
				float2 uvT = _T_Scroll * _TimeParameters.x + uv;
				float d = SAMPLE_TEXTURE2D_LOD(_D, sampler_D, uvD, 0).r * _D_Str;
				float t = SAMPLE_TEXTURE2D_LOD(_T, sampler_T, uvT * _T_Scale + d, 0).r;

				float c3 = max(PeakSmoothstep(_C3_T_Remap, t), PeakSmoothstep(_C3_Remap, (t - edge + 1.0) * 0.5));
				float s1 = PeakSmoothstep(_C_Remap1, t);
				float s2 = PeakSmoothstep(_C_Remap2, t);
				float c12 = _C_Remaps * (s2 - s1) + s1;
				float3 color = lerp(_Color1.rgb, _Color2.rgb, c12);
				color = lerp(color, _Color3.rgb, c3);

				color = PeakFog(positionWS, normalWS, color);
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
			#pragma vertex LavaStreamShadowVert
			#pragma fragment LavaStreamClipFrag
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
			#pragma vertex LavaStreamVert
			#pragma fragment LavaStreamClipFrag
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex LavaStreamVert
			#pragma fragment LavaStreamDepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
