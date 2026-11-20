// GD/Bubbles: translated from PEAK's D3D11 programs (Shader Graph Unlit,
// alpha clip with alpha to mask; particles). Pop texture .r is clipped by
// (1 - vertex alpha); colour = (vertex colour + fresnel * FresnelColor) * Glow,
// then PEAK's world fog (wind sky, light volume ambience, deep/height fog,
// safe zone, fog cutout) as the graph compiles it, constant by constant.
Shader "GD/Bubbles" {
	Properties {
		_PopTexture ("Pop Texture", 2D) = "white" {}
		[HDR] _FresnelColor ("Fresnel Color", Vector) = (0,0,0,0)
		_Glow ("Glow", Float) = 1
		[RemapSliders] _FresnelSmoothStep ("Fresnel SmoothStep", Vector) = (0,1,0,0)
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
			float4 _FresnelColor;
			float4 _PopTexture_ST;
			float2 _FresnelSmoothStep;
			float _Glow;
		CBUFFER_END

		TEXTURE2D(_PopTexture); SAMPLER(sampler_PopTexture);

		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"

		// URP Shader Graph alpha clip with alpha to coverage, as compiled.
		void BubblesAlphaClip(float alpha, float cutoff)
		{
			float dAlpha = abs(ddx(alpha)) + abs(ddy(alpha));
			float sharpened = saturate((alpha - cutoff - 0.5 * dAlpha) / max(dAlpha, 0.0001) + 1.0) - 0.0001;
			bool zeroCutoff = cutoff <= 0.0;
			sharpened = zeroCutoff ? 0.9999 : sharpened;
			float clipValue = (_AlphaToMaskAvailable != 0.0 && !zeroCutoff) ? sharpened : alpha - cutoff;
			clip(clipValue);
		}

		struct BubblesAttributes {
			float4 positionOS : POSITION;
			float3 normalOS : NORMAL;
			float4 uv0 : TEXCOORD0;
			float4 color : COLOR;
			UNITY_VERTEX_INPUT_INSTANCE_ID
		};

		struct BubblesVaryings {
			float4 positionCS : SV_POSITION;
			float3 positionWS : TEXCOORD0;
			float3 normalWS : TEXCOORD1;
			float2 uv : TEXCOORD2;
			float4 color : COLOR;
			UNITY_VERTEX_OUTPUT_STEREO
		};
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

			// PEAK light volume (LightVolume.SetShaderVars)
			TEXTURE3D(_LightMap); SAMPLER(sampler_LightMap);
			float3 _GridOffset;
			float _RaySpacing;
			float3 _GridRes;
			float _AmbienceStrength;
			float _AmbienceMin;

			// PEAK fog / sky / wind globals (game scripts, Shader.SetGlobal*)
			TEXTURE2D(_WindTexture); SAMPLER(sampler_WindTexture);
			TEXTURE2D(FogTexture); SAMPLER(samplerFogTexture);
			float4 SkyBottomColor;
			float4 SkyMidColor;
			float4 SkyTopColor;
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

			float Smooth01(float x) { return x * x * (3.0 - 2.0 * x); }

			// Shader Graph Rotate About Axis (degrees)
			float3 RotateAboutAxisDegrees(float3 v, float3 axis, float degrees)
			{
				float r = degrees * 0.017453;
				float s = sin(r);
				float c = cos(r);
				float oc = 1.0 - c;
				axis = normalize(axis);
				float3x3 m = float3x3(
					oc * axis.x * axis.x + c,          oc * axis.x * axis.y - axis.z * s, oc * axis.z * axis.x + axis.y * s,
					oc * axis.x * axis.y + axis.z * s, oc * axis.y * axis.y + c,          oc * axis.y * axis.z - axis.x * s,
					oc * axis.z * axis.x - axis.y * s, oc * axis.y * axis.z + axis.x * s, oc * axis.z * axis.z + c);
				return mul(m, v);
			}

			// Sky gradient for a direction (graph's Sky colour subgraph).
			float3 SkyGradient(float3 dir)
			{
				float y = dir.y * rsqrt(dot(dir, dir));
				float t1 = saturate((-y - 0.5) * 0.105263 + 1.0);
				float3 c = lerp(SkyBottomColor.xyz, SkyMidColor.xyz, t1);
				return lerp(c, SkyTopColor.xyz, saturate(-y));
			}

			float3 LightVolumeUV(float3 p)
			{
				return ((p - _GridOffset) / _RaySpacing + 0.5) / _GridRes;
			}

			BubblesVaryings vert(BubblesAttributes input) {
				BubblesVaryings output = (BubblesVaryings)0;
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
				float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
				output.positionCS = TransformWorldToHClip(positionWS);
				output.positionWS = positionWS;
				output.normalWS = TransformObjectToWorldNormal(input.normalOS);
				output.uv = input.uv0.xy;
				output.color = input.color;
				return output;
			}

			half4 frag(BubblesVaryings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float3 positionWS = input.positionWS;
				float t = _TimeParameters.x;

				float2 pop = SAMPLE_TEXTURE2D(_PopTexture, sampler_PopTexture, input.uv * _PopTexture_ST.xy + _PopTexture_ST.zw).xy;
				BubblesAlphaClip(pop.x, 1.0 - input.color.a);
				float outAlpha = (_AlphaToMaskAvailable != 0.0) ? pop.x : 1.0;

				float3 viewDirWS = GetWorldSpaceNormalizeViewDir(positionWS);
				float3 normalWS = normalize(input.normalWS);
				float3 camToPos = positionWS - _WorldSpaceCameraPos.xyz;
				float dist = length(camToPos);

				// ---- wind sky colour
				float avgMid = (SkyMidColor.y + SkyMidColor.x + SkyMidColor.z) * 0.333333 - 1.0;
				float windBright = WindSkyBrightnessValue * avgMid + 1.0;
				float3 rotated = RotateAboutAxisDegrees(viewDirWS, WindRotationAxis, WindRotationAngle);
				float windAngle = atan2(rotated.x, rotated.z);
				float2 windUV = float2(windAngle * WindSphereScale * 0.636620, rotated.y * WindSphereScale) + t * WindSpeed;
				float windTex = SAMPLE_TEXTURE2D_LOD(_WindTexture, sampler_WindTexture, windUV, 0).r;
				windTex = lerp(windTex, 0.5, Smooth01(saturate((abs(rotated.y) - 0.7) * 3.333333)));
				float windFogDensity = windTex * WindFogTextureDensity + WindFogDensity;
				float windTexInfluence = WindTextureInfluence * (windTex - 1.0) + 1.0;
				float3 windColor = (windBright * windTexInfluence) * WindTint.xyz;

				// ---- ambient fog colour from the light volume, faded to the sky
				float xFade = Smooth01(saturate((abs(positionWS.x) - 100.0) * 0.018182));
				float4 volume = SAMPLE_TEXTURE3D(_LightMap, sampler_LightMap, LightVolumeUV(normalWS * 2.0 + positionWS)) * _AmbienceStrength;
				volume = volume * (1.0 - _AmbienceMin) + _AmbienceMin;
				float3 skyFlat = SkyGradient(viewDirWS * float3(1.0, 0.5, 1.0));
				float3 fogColor = (volume.xyz - volume.w) * (1.0 - min(dist * 0.005, 1.0)) + skyFlat;
				fogColor = lerp(fogColor, skyFlat, xFade);
				float3 skyMix = WindMixInfluence * (SkyGradient(viewDirWS) - 1.0) + 1.0;
				fogColor = lerp(fogColor, windColor * skyMix, _WeatherBlend);

				// ---- fog noise
				float fogAngle = atan2(viewDirWS.x, viewDirWS.z);
				float2 fogUV1 = float2(fogAngle * 0.318310, viewDirWS.y * 0.5) + t * 0.01 + _WorldSpaceCameraPos.xy * 0.001;
				float fogTex1 = SAMPLE_TEXTURE2D(FogTexture, samplerFogTexture, fogUV1).r;
				float2 fogUV2 = (viewDirWS.xz / (abs(viewDirWS.y) + 1.0) + t * 0.01) * 3.0 + fogTex1;
				float fogNoise = saturate(SAMPLE_TEXTURE2D(FogTexture, samplerFogTexture, fogUV2).r);

				// ambience of the light volume at the camera
				float camAmbience = SAMPLE_TEXTURE3D(_LightMap, sampler_LightMap, LightVolumeUV(normalWS * 2.0 + _WorldSpaceCameraPos.xyz)).w * _AmbienceStrength;
				camAmbience = camAmbience * (1.0 - _AmbienceMin) + _AmbienceMin;
				camAmbience = saturate((camAmbience - 0.15) * 6.666667);

				// ---- deep fog colour
				float gloomDist = exp2(log2(fogNoise * 2.0 + dist) * 0.2) - GloomVisibiltyOffset * 0.1;
				float deepNoise = Smooth01(saturate((gloomDist - 1.5) * 2.0)) * fogNoise;
				float lightMax = max(max(_MainLightColor.y, _MainLightColor.x), _MainLightColor.z) + 0.0;
				float3 lightTint = _MainLightColor.xyz / lightMax;
				float3 deep = lightTint * 0.1 + DeepFogColor.xyz;
				deep = lerp(deep, DeepFogColor.xyz, deepNoise);
				deep = saturate(lightTint * 0.1 + deep);
				deep = InSpace * -deep + deep;
				float3 deepMinusFog = deep - fogColor;

				// ---- height fog
				float heightRel = positionWS.y - HeightFogHeight;
				float distNear = saturate((gloomDist - 0.75) * 0.8);
				float highFade = 1.0 - Smooth01(saturate((fogNoise * 99.0 + heightRel) * 0.001001));
				float belowNoise = Smooth01(saturate(heightRel + fogNoise));
				float below25 = Smooth01(saturate((heightRel + 25.0) * 0.028571));
				float camRel = _WorldSpaceCameraPos.y - HeightFogHeight;
				float camHigh = min(Smooth01(saturate((camRel - 10.0) * 0.014286)), 1.0);
				float heightMask = camHigh * (below25 - belowNoise) + belowNoise;
				float soft = Smooth01(saturate((heightRel + fogNoise + 10.0) * 0.05));
				heightMask = GloomSoften * (soft - heightMask) + heightMask;
				heightMask = 1.0 - heightMask;
				float distSmooth = Smooth01(distNear);
				heightMask *= distSmooth;
				float far500 = Smooth01(saturate((dist - 500.0) * 0.000667));
				float heightFog = far500 * (highFade - heightMask * 0.96) + heightMask * 0.96;
				heightFog = heightFog - distSmooth;
				float camAbove = Smooth01(saturate(camRel + 0.5));
				heightFog = camAbove * heightFog + distSmooth;
				heightFog *= HeightFogAmount;

				// ---- safe zone
				float safeIn = min(Smooth01(saturate(length(SafeZonePosition - positionWS) + fogNoise - 7.0)), 1.0);
				float camOut = Smooth01(saturate((length(SafeZonePosition - _WorldSpaceCameraPos.xyz) - 10.0) * 0.05));
				float safe = camOut * (1.0 - safeIn) + safeIn;
				safe = GloomSafeZoneAmount * (safe * 0.8 - 0.8) + 1.0;
				float deepAmount = (GloomSoften * (heightFog * safe - 1.0) + 1.0) * HeightFogAmount;
				fogColor = deepAmount * deepMinusFog + fogColor;

				// ---- surface colour
				float fresnel = (1.0 - dot(normalWS, viewDirWS)) * pop.y - _FresnelSmoothStep.x;
				fresnel = Smooth01(saturate(fresnel / (1.0 - _FresnelSmoothStep.x)));
				float3 glow = (_FresnelColor.xyz * fresnel + input.color.xyz) * _Glow;

				// ---- fog amount
				float bandFade = Smooth01(saturate(((_WorldSpaceCameraPos.y - positionWS.y) - 10.0) * 0.02));
				float fogDist = Smooth01(camAmbience) * (windFogDensity - 250.0) + 250.0;
				fogDist = saturate(dist / fogDist);
				float q = 1.0 - Smooth01(saturate(dist / MAXFOG));
				float q2 = q * q;
				float maxFog = EXTRAFOG * ((1.0 - q2 * q2) - (1.0 - q2)) + (1.0 - q2);
				maxFog = max(xFade, max(maxFog, 0.0)) * USEFOG;
				float cut = Smooth01(saturate((length(FogCutoutPosition - positionWS) - FogCutoutMin) / (FogCutoutMax - FogCutoutMin)));
				cut = cut * FogCutoutAmount + (1.0 - FogCutoutAmount);
				float fogAmount = lerp(maxFog * cut, fogDist, _WeatherBlend);
				fogAmount = bandFade * BandFogAmount + fogAmount;
				fogAmount = saturate(heightFog * safe + fogAmount);

				return half4(lerp(glow, fogColor, fogAmount), outAlpha);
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
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW

			BubblesVaryings vert(BubblesAttributes input) {
				BubblesVaryings output = (BubblesVaryings)0;
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
				float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
				output.positionCS = PeakShadowPositionCS(positionWS, TransformObjectToWorldNormal(input.normalOS));
				output.uv = input.uv0.xy;
				output.color = input.color;
				return output;
			}

			half4 frag(BubblesVaryings input) : SV_Target {
				float pop = SAMPLE_TEXTURE2D(_PopTexture, sampler_PopTexture, input.uv * _PopTexture_ST.xy + _PopTexture_ST.zw).x;
				BubblesAlphaClip(pop, 1.0 - input.color.a);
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
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			BubblesVaryings vert(BubblesAttributes input) {
				BubblesVaryings output = (BubblesVaryings)0;
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
				output.positionCS = TransformObjectToHClip(input.positionOS.xyz);
				output.uv = input.uv0.xy;
				output.color = input.color;
				return output;
			}

			half4 frag(BubblesVaryings input) : SV_Target {
				float pop = SAMPLE_TEXTURE2D(_PopTexture, sampler_PopTexture, input.uv * _PopTexture_ST.xy + _PopTexture_ST.zw).x;
				BubblesAlphaClip(pop, 1.0 - input.color.a);
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			BubblesVaryings vert(BubblesAttributes input) {
				BubblesVaryings output = (BubblesVaryings)0;
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
				output.positionCS = TransformObjectToHClip(input.positionOS.xyz);
				output.normalWS = TransformObjectToWorldNormal(input.normalOS);
				output.uv = input.uv0.xy;
				output.color = input.color;
				return output;
			}

			half4 frag(BubblesVaryings input) : SV_Target {
				float pop = SAMPLE_TEXTURE2D(_PopTexture, sampler_PopTexture, input.uv * _PopTexture_ST.xy + _PopTexture_ST.zw).x;
				// plain clip here (no alpha to coverage in this program)
				clip(pop - (1.0 - input.color.a));
				return half4(normalize(input.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
