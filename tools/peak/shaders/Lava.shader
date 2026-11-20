// Lava: translated from PEAK's D3D11 programs (Shader Graph Unlit,
// transparent). Triplanar lava: distorted, scrolling layers 1-3 over a base
// texture, hue shifted by the layers and the light volume, a glowing shore
// line against the scene depth, then PEAK's world fog. Alpha fades the
// surface near the camera and outside the fog sphere.
Shader "Lava" {
	Properties {
		_BaseTexture ("Base Texture", 2D) = "white" {}
		_BaseTexAmount ("Base Tex Fade", Range(0, 1)) = 1
		[Header(MAIN SHADER)] [Header(.)] [HDR] _Tint ("Tint", Vector) = (1,1,1,1)
		_HueStr2 ("Cavity Map Hue Shift", Float) = 0
		_HueStr1 ("HueStr", Range(0, 1)) = 1
		_HueShifts1 ("HueShifts", Vector) = (0,0,0,0)
		[Header(BASE)] [Header(.)] [HDR] _BaseColor ("BaseColor", Vector) = (1,1,1,0)
		[Header(1)] [Header(.)] [HDR] _Color1 ("Color1", Vector) = (1,1,1,0)
		[SingleLineTexture] _Texture1 ("Texture1", 2D) = "white" {}
		_UV1 ("UV1", Float) = 1
		[Toggle] _Flip1 ("Flip 1", Float) = 0
		[Toggle] _Mask1 ("Mask 1", Float) = 0
		[RemapSliders] _Remap1 ("Remap1", Vector) = (0,1,0,0)
		_MoveAmount1 ("MoveAmount1", Vector) = (0,0,0,0)
		[Header(2)] [Header(.)] [HDR] _Color21 ("Color2", Vector) = (1,1,1,0)
		[SingleLineTexture] _Texture2 ("Texture2", 2D) = "white" {}
		_UV2 ("UV2", Float) = 1
		[Toggle] _Flip2 ("Flip 2", Float) = 0
		[RemapSliders] _Remap2 ("Remap2", Vector) = (0,1,0,0)
		_MoveAmount2 ("MoveAmount2", Vector) = (0,0,0,0)
		[Header(3)] [Header(.)] [HDR] _Color3 ("Color3", Vector) = (1,1,1,0)
		[SingleLineTexture] _Texture3 ("Texture3", 2D) = "white" {}
		_UV3 ("UV3", Float) = 1
		[Toggle] _Flip3 ("Flip 3", Float) = 0
		[RemapSliders] _Remap3 ("Remap3", Vector) = (0,1,0,0)
		_MoveAmount3 ("MoveAmount3", Vector) = (0,0,0,0)
		_TriplanarScale ("Triplanar Scale", Float) = 1
		[HDR] _EdgeColor ("Edge Color", Vector) = (0,0,0,0)
		[RemapSliders] _EdgeTightness ("Edge Tightness", Vector) = (0,1,0,0)
		_ScrollSpeed ("Scroll Speed", Vector) = (0,0,0,0)
		_Distorttex ("Distort tex", 2D) = "white" {}
		_DistortAmount ("Distort Amount", Float) = 0
		_DistortSpeed ("Distort Speed", Float) = 0
		_DistortScale ("Distort Scale", Float) = 1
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
			float4 _HueShifts1;
			float4 _Tint;
			float4 _EdgeColor;
			float4 _BaseColor;
			float4 _BaseTexture_ST;
			float4 _Color1;
			float4 _Color3;
			float4 _ScrollSpeed;
			float4 _Color21;
			float2 _EdgeTightness;
			float2 _MoveAmount3;
			float2 _Remap3;
			float2 _MoveAmount2;
			float2 _Remap2;
			float2 _MoveAmount1;
			float2 _Remap1;
			float _UV1;
			float _Mask1;
			float _DistortAmount;
			float _Flip2;
			float _UV2;
			float _Flip1;
			float _BaseTexAmount;
			float _Flip3;
			float _UV3;
			float _DistortSpeed;
			float _DistortScale;
			float _TriplanarScale;
			float _HueStr2;
			float _HueStr1;
		CBUFFER_END

		TEXTURE2D(_BaseTexture); SAMPLER(sampler_BaseTexture);
		TEXTURE2D(_Texture1); SAMPLER(sampler_Texture1);
		TEXTURE2D(_Texture2); SAMPLER(sampler_Texture2);
		TEXTURE2D(_Texture3); SAMPLER(sampler_Texture3);
		TEXTURE2D(_Distorttex); SAMPLER(sampler_Distorttex);

		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"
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
			// Shader Graph Hue (Normalized), without the wrap (frac handles it)
			float3 LavaHueShift(float3 In, float Offset)
			{
				float4 K = float4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
				float4 P = lerp(float4(In.bg, K.wz), float4(In.gb, K.xy), step(In.b, In.g));
				float4 Q = lerp(float4(P.xyw, In.r), float4(In.r, P.yzx), step(P.x, In.r));
				float D = Q.x - min(Q.w, Q.y);
				float E = 1e-10;
				float3 hsv = float3(abs(Q.z + (Q.w - Q.y) / (6.0 * D + E)), D / (Q.x + E), Q.x);
				float hue = hsv.x + Offset;
				float4 K2 = float4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
				float3 P2 = abs(frac(hue.xxx + K2.xyz) * 6.0 - K2.www);
				return hsv.z * lerp(K2.xxx, saturate(P2 - K2.xxx), hsv.y);
			}

			// one lava layer: red channel, optional flip, remapped, times the colour's alpha
			float LavaLayer(float value, float flip, float2 remap, float colorAlpha)
			{
				value = (flip != 0.0) ? 1.0 - value : value;
				return PeakSmoothstep(remap, value) * colorAlpha;
			}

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
				float2 uv : TEXCOORD2;
				UNITY_VERTEX_OUTPUT_STEREO
			};

			Varyings vert(Attributes input) {
				Varyings output = (Varyings)0;
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
				float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
				output.positionCS = TransformWorldToHClip(positionWS);
				output.positionWS = positionWS;
				output.normalWS = TransformObjectToWorldNormal(input.normalOS);
				output.uv = input.uv0.xy;
				return output;
			}

			half4 frag(Varyings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float3 positionWS = input.positionWS;
				float3 normalWS = normalize(input.normalWS);
				float time = _TimeParameters.x;

				// planar uv by the dominant normal axis
				float2 uv = positionWS.xy * _TriplanarScale;
				uv = (abs(normalWS.x) >= abs(normalWS.z)) ? positionWS.zy * _TriplanarScale : uv;
				uv = (abs(normalWS.y) >= 0.7) ? positionWS.xz * _TriplanarScale : uv;

				// distortion: two counter-scrolling taps multiplied
				float distortTime = time * _DistortSpeed;
				float d1 = SAMPLE_TEXTURE2D(_Distorttex, sampler_Distorttex, uv * _DistortScale + distortTime).r;
				float d2 = SAMPLE_TEXTURE2D(_Distorttex, sampler_Distorttex, distortTime * -2.0 + uv * _DistortScale).r;
				float distort = saturate(d1 * d2) * 2.0 - 1.0;
				uv = distort * _DistortAmount + uv;

				float2 uvA = time * _ScrollSpeed.x + uv;
				float2 uvB = time * _ScrollSpeed.y + uv;
				float2 uvC = time * _ScrollSpeed.z + uv;

				float m2 = LavaLayer(SAMPLE_TEXTURE2D(_Texture2, sampler_Texture2, uvB * _UV2 + time * _MoveAmount2).r, _Flip2, _Remap2, _Color21.w);
				float m1 = LavaLayer(SAMPLE_TEXTURE2D(_Texture1, sampler_Texture1, uvA * _UV1 + time * _MoveAmount1).r, _Flip1, _Remap1, _Color1.w);
				m2 = (_Mask1 != 0.0) ? m1 * m2 : m2;
				float hue = m2 * _HueShifts1.y + m1 * _HueShifts1.x;
				float m3 = LavaLayer(SAMPLE_TEXTURE2D(_Texture3, sampler_Texture3, uvC * _UV3 + time * _MoveAmount3).r, _Flip3, _Remap3, _Color3.w);
				hue = m3 * _HueShifts1.z + hue;

				// cavity hue from the light volume
				float lv = SAMPLE_TEXTURE3D(_LightMap, sampler_LightMap, PeakLightVolumeUVW(positionWS, normalWS)).a * _AmbienceStrength;
				lv = lv * (1.0 - _AmbienceMin) + _AmbienceMin;
				hue = (1.0 - PeakSS(saturate(lv * 2.5))) * _HueStr2 + hue;

				float3 baseTex = SAMPLE_TEXTURE2D(_BaseTexture, sampler_BaseTexture, TRANSFORM_TEX(input.uv, _BaseTexture)).rgb;
				float3 color = _BaseTexAmount * (baseTex * _BaseColor.rgb - _BaseColor.rgb) + _BaseColor.rgb;
				color = lerp(color, _Color1.rgb, m1);
				color = lerp(color, _Color21.rgb, m2);
				color = lerp(color, _Color3.rgb, m3);
				color *= _Tint.rgb;
				color = _HueStr1 * (LavaHueShift(color, hue) - color) + color;

				// glowing shore where the lava meets the scene
				float2 screenUV = PeakScreenUV(input.positionCS);
				float depthDiff = PeakSceneEyeDepth(screenUV) - PeakFragmentEyeDepth(input.positionCS);
				float shore = min(abs(depthDiff * 0.333333), 1.0);
				color = PeakSmoothstep(_EdgeTightness, distort - shore + 1.0) * _EdgeColor.rgb + color;

				color = PeakFog(positionWS, normalWS, color);
				return half4(color, PeakFogSphereAlpha(positionWS));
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
