// GD/Lit Clouds Sky: translated from PEAK's D3D11 programs (Amplify,
// built-in pipeline style: pass "Unlit" with LightMode ForwardBase, used as
// the sky material). Differences from the original:
//  - built-in _WorldSpaceLightPos0 / _LightColor0 do not exist in URP; they
//    are URP's _MainLightPosition / _MainLightColor here (same meaning: w = 0
//    direction for a directional light).
//  - the original had no UnityPerMaterial (built-in shader, every property in
//    $Globals); here the material properties sit in a UnityPerMaterial cbuffer
//    and PEAK's sky globals (DayNightManager / SpecialDayManager) are plain
//    uniforms.
//  - ShadowCaster: the built-in SHADOWS_DEPTH / SHADOWS_CUBE caster (with
//    unity_LightShadowBias) is URP's ApplyShadowBias caster here.
Shader "GD/Lit Clouds Sky" {
	Properties {
		_cloudscale ("cloud scale", Float) = 0
		_CloudSpeed ("Cloud Speed", Float) = 0
		_CloudOffset ("Cloud Offset", Float) = 0
		_CloudClip ("Cloud Clip", Float) = 0
		_Cloudtex ("Cloud tex", 2D) = "white" {}
		_DistortTex ("Distort Tex", 2D) = "white" {}
		_CloudTightness ("Cloud Tightness", Float) = 0
		_SunPower ("Sun Power", Float) = 0
		_SunIntensity ("Sun Intensity", Float) = 0
		_SunSize ("SunSize", Float) = 0.99
		_CloudEdgeWarp ("Cloud Edge Warp", Range(0, 1)) = 0.08684325
		_DistortScale ("Distort Scale", Float) = 0.5
		_CloudDistortion ("Cloud Distortion", Float) = 0
		_TextureSample0 ("Texture Sample 0", Cube) = "black" {}
		_MoonSliver ("Moon Sliver", Vector) = (0,0,0,0)
	}
	SubShader {
		Tags { "RenderType"="Opaque" }
		LOD 100

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float _SunPower;
			float _SunIntensity;
			float3 _MoonSliver;
			float _SunSize;
			float _CloudDistortion;
			float _DistortScale;
			float _cloudscale;
			float _CloudEdgeWarp;
			float _CloudSpeed;
			float _CloudClip;
			float _CloudTightness;
			float _CloudOffset;
		CBUFFER_END

		TEXTURECUBE(_TextureSample0); SAMPLER(sampler_TextureSample0);
		TEXTURE2D(_DistortTex); SAMPLER(sampler_DistortTex);
		TEXTURE2D(_Cloudtex); SAMPLER(sampler_Cloudtex);

		// PEAK sky globals
		float4 SkyBottomColor;
		float4 SkyMidColor;
		float4 SkyTopColor;
		float _TimeOfDay;
		float IsDay;
		float SpecialDayBlend;
		float SunSizeMult;
		float GlobalCloudDensity;
		float InSpace;

		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"
		ENDHLSL

		Pass {
			Name "Unlit"
			Tags { "LightMode"="ForwardBase" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes {
				float4 positionOS : POSITION;
				float4 uv0 : TEXCOORD0;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 starDir : TEXCOORD1;   // direction turned by the time of day
				float2 uv0 : TEXCOORD2;
				float3 dirSlow : TEXCOORD3;   // turned by _Time.y degrees
				float3 dirSlower : TEXCOORD4; // turned by _Time.y * pi / 600
			};

			// the rotation the graph builds from sin/cos of one angle
			float3 SkyRotate(float angle, float3 n) {
				float s, c;
				sincos(angle, s, c);
				return float3(c * n.x - s * s * n.y - s * c * n.z,
				              c * n.y - s * n.z,
				              s * n.x + s * c * n.y + c * c * n.z);
			}

			Varyings vert(Attributes input) {
				Varyings output = (Varyings)0;
				float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
				output.positionCS = TransformWorldToHClip(positionWS);
				output.positionWS = positionWS;
				float3 n = normalize(positionWS);
				output.starDir = SkyRotate(_TimeOfDay * 6.283185, n);
				output.uv0 = input.uv0.xy;
				output.dirSlow = SkyRotate(_Time.y * 0.017453, n);
				output.dirSlower = SkyRotate(_Time.y * 0.005236, n);
				return output;
			}

			float SmoothCurve(float x) { return x * x * (3.0 - 2.0 * x); }

			float GammaToLinearExact(float x) {
				if (x <= 0.04045) return x * 0.077399;
				if (x < 1.0) return pow((x + 0.055) * 0.947867, 2.4);
				return pow(x, 2.2);
			}

			half4 frag(Varyings input) : SV_Target {
				float3 dir = normalize(input.positionWS);
				float3 lightDir = -input.positionWS * _MainLightPosition.w + _MainLightPosition.xyz;
				float lightDotDir = saturate(dot(lightDir, dir));
				float t = _Time.y;

				// --- clouds on a curved plane
				float cloudClip = GlobalCloudDensity * (0.8 - _CloudClip) + _CloudClip;
				float curve = dir.y + pow(dir.y, 1.0 - _CloudEdgeWarp);
				float2 cloudUV = (dir.xz * _cloudscale) / curve;
				float2 distort = SAMPLE_TEXTURE2D(_DistortTex, sampler_DistortTex, cloudUV * _DistortScale).xy;
				cloudUV = _CloudDistortion * distort + cloudUV;

				// shifted towards the light for the lit edge
				float2 litUV = cloudUV - (lightDotDir * _CloudOffset) * dir.xy;
				float scroll = t * _CloudSpeed;
				float litA = SAMPLE_TEXTURE2D(_Cloudtex, sampler_Cloudtex, litUV + scroll).r;
				float litB = SAMPLE_TEXTURE2D(_Cloudtex, sampler_Cloudtex, (litUV - scroll) * 2.0).g;
				float lit = max(litB, litA);
				float sA = saturate((lit - (cloudClip + _CloudTightness)) / ((cloudClip - _CloudTightness) - (cloudClip + _CloudTightness)));
				float ssA = SmoothCurve(sA);
				float b = saturate((ssA - 0.4) * 2.5);

				float denseA = SAMPLE_TEXTURE2D(_Cloudtex, sampler_Cloudtex, scroll + cloudUV).r;
				float4 denseBTex = SAMPLE_TEXTURE2D(_Cloudtex, sampler_Cloudtex, (cloudUV - scroll) * 2.0);
				float dense = max(denseA, denseBTex.g);
				float cMask = saturate((dense - (cloudClip - 0.02)) * 25.0);
				float c = saturate((dense - 0.5) * 2.0);
				float cloudAlpha = SmoothCurve(cMask);
				float cloudLight = (SmoothCurve(b) + (SmoothCurve(c) + ssA)) * cloudAlpha;

				// --- time of day curves
				float tod = _TimeOfDay;
				float4 k = tod + float4(-0.154604, -0.211353, -0.275929, -0.790600);
				float k0 = saturate(k.x * 16.484079);
				float4 kk = saturate(k * float4(17.618568, 15.483182, 1.942949, 11.847264));
				float3 m = saturate((tod - float3(0.874998, 0.215259, 0.876707)) * float3(8.126202, 1.511812, 20.430799));
				float day = lerp(k0, 1.0, m.y);
				day = day * (1.0 - m.z);
				float cloudBright = lerp(day * 0.8 + 0.2, 1.0, SpecialDayBlend);
				float notDay = 1.0 - day;

				// sun glow
				float sunHeight = lerp(lightDir.y, 0.5, SpecialDayBlend);
				float glow = IsDay * 50.0 * pow(1.0 - abs(sunHeight), 10.0) + _SunIntensity;
				glow *= pow(lightDotDir, _SunPower);
				float4 glowColor = clamp(glow * float4(0.5, 0.362551, 0.015307, 0.0), 0.0, 10000000000.0);
				float glowSoft = pow(abs(glow), 0.1) * 4.0;
				float4 cloudColor = glowSoft * _MainLightColor * _MainLightColor;
				cloudColor = clamp(cloudLight * cloudBright + cloudColor, 0.0, 2.0);

				// darkness curve, gamma to linear
				float night = kk.x * (1.0 - kk.y);
				night = night * (1.0 - kk.z);
				night = lerp(night, 1.0, kk.w);
				night = night * (1.0 - m.x);
				float nightLin = saturate(GammaToLinearExact(night) * 2.0);
				float glowFade = 1.0 - SmoothCurve(nightLin);
				float sunDiscFade = lerp(glowFade, 1.0, SpecialDayBlend);

				// sun disc / moon
				float3 moonDir = normalize(lightDir + _MoonSliver);
				float moonDot = pow(saturate(dot(moonDir, dir)), _SunPower * 0.015);
				bool outsideMoon = 0.99 >= moonDot;
				float moonEdge = 1.0 - min(moonDot, 1.0);
				float moonMask = outsideMoon ? 1.0 : SpecialDayBlend;
				float sunDisc = (lightDotDir >= (1.0 - SunSizeMult) * _SunSize) ? 1.0 : 0.0;
				float dayish = lerp(IsDay, 1.0, SpecialDayBlend);
				float disc = dayish * (sunDisc * (1.0 - moonMask)) + sunDisc * moonMask;
				disc *= sunDiscFade;
				float glowMul = dayish * (1.0 - moonEdge) + moonEdge;

				float4 glowCol = glowMul * glowColor * glowFade;
				float4 sunCol = disc * 10.0 + glowCol;
				float4 skyClouds = cloudAlpha - float4(glowCol.xyz * 0.2, 0.0);
				skyClouds = skyClouds * (cloudColor - sunCol) + sunCol;
				float4 starOcclusion = saturate(skyClouds * -10.0 + 1.0);

				// stars from the cube map
				float horizon = min(SmoothCurve(saturate((dir.y - 0.1) * 2.5)), 1.0);
				float starTex = SAMPLE_TEXTURECUBE(_TextureSample0, sampler_TextureSample0, input.starDir).g;
				float stars = min(pow(horizon * starTex, 10.0), 1.0) * 2.0;
				stars *= (input.uv0.y >= 0.0) ? 1.0 : 0.0;
				stars *= notDay;

				float midBlend = saturate((dir.y - 0.5) * 0.105263 + 1.0);
				float4 sky = lerp(SkyBottomColor, SkyMidColor, midBlend);
				sky = stars * starOcclusion + sky;
				float4 lightTint = min(max(_MainLightColor, 0.2), float4(1.0, 1.0, 1.0, 0.0));
				float4 top = skyClouds * lightTint + SkyTopColor;
				float4 color = lerp(sky, top, saturate(dir.y));

				// --- space view (InSpace)
				float3 viewDirWS = GetWorldSpaceNormalizeViewDir(input.positionWS);
				float angle = atan2(viewDirWS.x, viewDirWS.z);
				// the graph's second coordinate is the green of the dense cloud tap
				float2 bandUV = float2(angle * 2.5, denseBTex.g * 0.025) + t * 0.01;
				float wave = sin((t * -0.2 + angle) * 4.0);
				float bandA = SAMPLE_TEXTURE2D(_Cloudtex, sampler_Cloudtex, bandUV).r;
				float bandB = SAMPLE_TEXTURE2D(_Cloudtex, sampler_Cloudtex, bandUV * float2(-0.3, -0.03)).r;
				float height = wave * 0.1 + (viewDirWS.y + 0.5);
				float bandTint = saturate(-wave * 0.5 + bandB);
				float4 bandColor = bandTint * float4(-0.030149, -0.430849, -0.075832, 0.0) + float4(0.053718, 0.458811, 0.206071, 0.0);
				height = min(abs(height), 1.0);
				float band = min((1.0 - height) * bandB, bandA);
				float bandEdge = max((0.4 - height) * 2.5, 0.0);
				band *= SmoothCurve(bandEdge);
				float starA = SAMPLE_TEXTURECUBE(_TextureSample0, sampler_TextureSample0, band * 0.5 + input.dirSlower).g;
				float starB = SAMPLE_TEXTURECUBE(_TextureSample0, sampler_TextureSample0, input.dirSlow).r;
				float spaceStars = (starA + starB >= 0.7) ? 1.0 : 0.0;
				float4 space = band * bandColor + spaceStars;

				return half4(lerp(color, space, InSpace));
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode"="ShadowCaster" }
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex PeakEnvDShadowVert
			#pragma fragment PeakEnvDNullFrag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			ENDHLSL
		}
	}
	Fallback Off
}
