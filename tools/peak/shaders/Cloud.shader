// Cloud: translated from PEAK's D3D11 programs (Shader Graph Unlit, alpha
// clip + alpha to mask). Vertices wobble along the normal by a 3D noise;
// the rim fades by a second noise; colour = Color1/Color2 by a cloud texture,
// lit by PEAK's light volume (_LightMap) plus its own main light model
// (soft wrap diffuse, GGX-like specular, back scatter).
// UnityPerMaterial bytes 116 and 124 are used by no program, their names are
// unknown: kept as padding so the layout matches.
Shader "Cloud" {
	Properties {
		[HideInInspector] _Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
		_3DNoise ("3DNoise", 3D) = "white" {}
		_Fresnel ("Fresnel", Float) = 0
		_Offset ("Offset", Float) = 0
		_Wobble ("Wobble", Float) = 0
		_SpecularPower ("Specular Power", Float) = 1
		_AddSpecular ("Add Specular", Float) = 0
		_NoShadowSpec ("No Shadow Spec", Float) = 0
		_Scale ("Scale", Float) = 1
		_Wind ("Wind", Vector) = (0,0,0,0)
		_Color1 ("Color 1", Vector) = (1,1,1,0)
		_Color2 ("Color 2", Vector) = (1,1,1,0)
		_CloudTex ("Cloud Tex", 2D) = "white" {}
		_CloudTexScale ("Cloud Tex Scale", Float) = 1
		[RemapSliders] _CloudTexSmoothstep ("Cloud Tex Smoothstep", Vector) = (0,1,0,0)
		_CloudTexN2Distortion ("Cloud Tex N2 Distortion", Float) = 0
		_CloudTexN1Distortion ("Cloud Tex N1 Distortion", Float) = 0
		_Scale2 ("Scale2", Float) = 1
		_Wind2 ("Wind2", Vector) = (0,0,0,0)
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
			float4 _Color1;
			float4 _Color2;
			float3 _Wind;
			float3 _Wind2;
			float2 _CloudTexSmoothstep;
			float _Offset;
			float _Scale;
			float _Wobble;
			float _SpecularPower;
			float _NoShadowSpec;
			float _AddSpecular;
			float _CloudTexScale;
			float _CloudTexN1Distortion;
			float _Scale2;
			float _CloudTexN2Distortion;
			float _Fresnel;
			float _CloudPad116;     // unused, name unknown
			float _Cutoff;
			float _CloudPad124;     // unused, name unknown
		CBUFFER_END

		TEXTURE3D(_3DNoise); SAMPLER(sampler_3DNoise);
		TEXTURE2D(_CloudTex); SAMPLER(sampler_CloudTex);

		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"

		// Wobble: push the vertex along its normal by a scrolling 3D noise.
		float3 CloudDisplaceOS(float3 positionOS, float3 normalOS)
		{
			float3 positionWS = TransformObjectToWorld(positionOS);
			float noise = SAMPLE_TEXTURE3D_LOD(_3DNoise, sampler_3DNoise, (_Wind * _TimeParameters.x + positionWS) * _Scale, 0).r;
			return positionOS + normalOS * (noise * _Wobble + _Offset);
		}

		// Rim alpha: 1 - noise2 * Fresnel * (1 - N.V)^10.
		float CloudAlpha(float3 positionWS, float3 normalWS, out float noise2)
		{
			float3 viewDirWS = GetWorldSpaceNormalizeViewDir(positionWS);
			float rim = pow(max(1.0 - dot(normalWS, viewDirWS), 0.0), 10.0);
			noise2 = SAMPLE_TEXTURE3D(_3DNoise, sampler_3DNoise, (_Wind2 * _TimeParameters.x + positionWS) * _Scale2).r;
			return saturate(1.0 - noise2 * _Fresnel * rim);
		}

		// URP Shader Graph alpha clip with alpha to coverage, as compiled.
		void CloudAlphaClip(float alpha, float cutoff)
		{
			float dAlpha = abs(ddx(alpha)) + abs(ddy(alpha));
			float sharpened = saturate((alpha - cutoff - 0.5 * dAlpha) / max(dAlpha, 0.0001) + 1.0) - 0.0001;
			bool zeroCutoff = cutoff <= 0.0;
			sharpened = zeroCutoff ? 0.9999 : sharpened;
			float clipValue = (_AlphaToMaskAvailable != 0.0 && !zeroCutoff) ? sharpened : alpha - cutoff;
			clip(clipValue);
		}

		struct CloudAttributes {
			float4 positionOS : POSITION;
			float3 normalOS : NORMAL;
			UNITY_VERTEX_INPUT_INSTANCE_ID
		};

		struct CloudVaryings {
			float4 positionCS : SV_POSITION;
			float3 positionWS : TEXCOORD0;
			float3 normalWS : TEXCOORD1;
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
			AlphaToMask On

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

			// PEAK light volume (LightVolume.SetShaderVars)
			TEXTURE3D(_LightMap); SAMPLER(sampler_LightMap);
			float3 _GridOffset;
			float _RaySpacing;
			float3 _GridRes;
			float _AmbienceStrength;
			float _AmbienceMin;

			CloudVaryings vert(CloudAttributes input) {
				CloudVaryings output = (CloudVaryings)0;
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
				float3 positionWS = TransformObjectToWorld(CloudDisplaceOS(input.positionOS.xyz, input.normalOS));
				output.positionCS = TransformWorldToHClip(positionWS);
				output.positionWS = positionWS;
				output.normalWS = TransformObjectToWorldNormal(input.normalOS);
				return output;
			}

			half4 frag(CloudVaryings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float3 positionWS = input.positionWS;
				float3 normalWS = normalize(input.normalWS);
				float3 viewDirWS = GetWorldSpaceNormalizeViewDir(positionWS);
				float rimSpec = min(max(1.0 - dot(normalWS, viewDirWS), 0.0001) * 1.1, 1.0);

				float noise2;
				float alpha = CloudAlpha(positionWS, normalWS, noise2);
				CloudAlphaClip(alpha, _Cutoff);

				// albedo
				float noise1 = SAMPLE_TEXTURE3D(_3DNoise, sampler_3DNoise, (_Wind * _TimeParameters.x + positionWS) * _Scale).r;
				float2 cloudUV = positionWS.xz * _CloudTexScale + noise1 * _CloudTexN1Distortion;
				cloudUV = noise2 * _CloudTexN2Distortion + cloudUV;
				float cloudTex = SAMPLE_TEXTURE2D(_CloudTex, sampler_CloudTex, cloudUV).r;
				float3 albedo = lerp(_Color1.xyz, _Color2.xyz, smoothstep(_CloudTexSmoothstep.x, _CloudTexSmoothstep.y, cloudTex));
				albedo = albedo - (noise1 * noise2) * albedo * 0.301887;

				// main light attenuation
				Light mainLight = GetMainLight(TransformWorldToShadowCoord(positionWS));
				float shadow = clamp(mainLight.shadowAttenuation * mainLight.distanceAttenuation, 0.01, 1.0);

				// light volume, sampled 2 units out along the normal
				float3 volumeUV = ((normalWS * 2.0 + positionWS - _GridOffset) / _RaySpacing + 0.5) / _GridRes;
				float3 volume = SAMPLE_TEXTURE3D(_LightMap, sampler_LightMap, volumeUV).xyz * _AmbienceStrength;

				float3 lightDirWS = normalize(_MainLightPosition.xyz);
				float backScatter = pow(saturate(dot(-lightDirWS, viewDirWS)), 22.0);
				float wrap = saturate(2.0 * dot(normalWS, lightDirWS));
				wrap = wrap * wrap * (3.0 - 2.0 * wrap);
				float diffuse = min(shadow, wrap);
				float band = saturate((diffuse - 0.45) * 9.999998);
				diffuse = (band * band * (3.0 - 2.0 * band) + diffuse) * 0.5;
				diffuse = max(diffuse, 0.01);

				float3 halfDirWS = normalize(lightDirWS + viewDirWS);
				float nh = saturate(dot(normalWS, halfDirWS));
				float d = nh * nh * -0.75 + 1.0;
				float ggx = 0.25 / (d * d * 3.141593);
				float specPow = exp2(log2(ggx) * _SpecularPower);
				float spec = min(ggx * 0.5 + 0.5, 1.0) + specPow * _AddSpecular;
				float noShadowSpec = specPow * _NoShadowSpec;

				float lightMax = max(max(_MainLightColor.y, _MainLightColor.x), _MainLightColor.z) + 0.0;
				float3 lightTint = _MainLightColor.xyz / lightMax;
				float3 direct = (lightTint * lightTint) * spec * lightMax;
				direct = direct * diffuse + noShadowSpec;
				direct = (lightTint - direct) * 0.5 + direct;
				float3 scatter = backScatter * lightTint * lightMax * rimSpec;

				float3 ambient = volume * (1.0 - _AmbienceMin) + _AmbienceMin;
				float3 color = (ambient + direct) * albedo + scatter;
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
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW

			CloudVaryings vert(CloudAttributes input) {
				CloudVaryings output = (CloudVaryings)0;
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
				// the graph passes the un-wobbled position on to the fragment
				output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
				float3 normalWS = TransformObjectToWorldNormal(input.normalOS);
				float3 positionWS = TransformObjectToWorld(CloudDisplaceOS(input.positionOS.xyz, input.normalOS));
				output.positionCS = PeakShadowPositionCS(positionWS, normalWS);
				output.normalWS = normalWS;
				return output;
			}

			half4 frag(CloudVaryings input) : SV_Target {
				float noise2;
				CloudAlphaClip(CloudAlpha(input.positionWS, input.normalWS, noise2), _Cutoff);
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

			CloudVaryings vert(CloudAttributes input) {
				CloudVaryings output = (CloudVaryings)0;
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
				output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
				output.positionCS = TransformWorldToHClip(TransformObjectToWorld(CloudDisplaceOS(input.positionOS.xyz, input.normalOS)));
				output.normalWS = TransformObjectToWorldNormal(input.normalOS);
				return output;
			}

			half4 frag(CloudVaryings input) : SV_Target {
				float noise2;
				CloudAlphaClip(CloudAlpha(input.positionWS, input.normalWS, noise2), _Cutoff);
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
			AlphaToMask On

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			CloudVaryings vert(CloudAttributes input) {
				CloudVaryings output = (CloudVaryings)0;
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
				output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
				output.positionCS = TransformWorldToHClip(TransformObjectToWorld(CloudDisplaceOS(input.positionOS.xyz, input.normalOS)));
				output.normalWS = TransformObjectToWorldNormal(input.normalOS);
				return output;
			}

			half4 frag(CloudVaryings input) : SV_Target {
				float3 normalWS = normalize(input.normalWS);
				float noise2;
				// plain clip here (no alpha to coverage in this program)
				clip(CloudAlpha(input.positionWS, normalWS, noise2) - _Cutoff);
				return half4(normalWS, 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
