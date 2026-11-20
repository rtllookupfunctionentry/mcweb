// StormFog: translated from PEAK's D3D11 programs (Shader Graph Unlit,
// transparent, front-face culled: drawn from inside). Fog around the storm:
// soft against the scene depth (distance shaped by the light volume and a
// scrolling texture), coloured by the sky gradient and the time of day.
Shader "StormFog" {
	Properties {
		_Distance ("Distance", Float) = 25
		_Texture ("Texture", 2D) = "white" {}
		_Windd ("Windd", Vector) = (0,0,0,0)
		_Alpha ("Alpha", Range(0, 1)) = 1
		[HDR] _Tint ("Tint", Vector) = (1,1,1,0)
		_TextureInfluence ("TextureInfluence", Range(0, 1)) = 0.4
		_MixInfluenceVal ("MixInfluenceVal", Range(0, 1)) = 0
		_SkyBrightnessValue ("SkyBrightnessValue", Range(0, 1)) = 0.97
		_ClampAlpha ("ClampAlpha", Range(0, 1)) = 1
		_TimeOfDayInfluence ("TimeOfDayInfluence", Float) = 0.45
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Tint;
			float2 _Windd;
			float _SkyBrightnessValue;
			float _TextureInfluence;
			float _MixInfluenceVal;
			float _TimeOfDayInfluence;
			float _Distance;
			float _Alpha;
			float _ClampAlpha;
		CBUFFER_END

		TEXTURE2D(_Texture); SAMPLER(sampler_Texture);

		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Front

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			// PEAK globals: sky colours / time of day (DayNightManager), light volume (LightVolume.SetShaderVars)
			float4 SkyMidColor;
			float4 SkyBottomColor;
			float4 SkyTopColor;
			float _TimeOfDay;
			float3 _GridOffset;
			float _RaySpacing;
			float3 _GridRes;
			float _AmbienceStrength;
			float _AmbienceMin;
			TEXTURE3D(_LightMap); SAMPLER(sampler_LightMap);

			float SS(float t) { return t * t * (3.0 - 2.0 * t); } // smoothstep tail on a saturated value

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

				// light volume: lit areas push the fog further away
				float3 uvw = ((normalWS * 2.0 + positionWS - _GridOffset) / _RaySpacing + 0.5) / _GridRes;
				float lv = SAMPLE_TEXTURE3D(_LightMap, sampler_LightMap, uvw).a * _AmbienceStrength;
				lv = lv * (1.0 - _AmbienceMin) + _AmbienceMin;
				float lit = SS(saturate((lv - 0.35) * 6.666667));

				// scrolling texture, flattened to 0.5 near the top/bottom of the uv
				float band = SS(saturate((abs(0.5 - input.uv.y) - 0.2) * 4.0));
				float tex = SAMPLE_TEXTURE2D(_Texture, sampler_Texture, _Windd * _TimeParameters.x + input.uv).r;
				tex = band * (0.5 - tex) + tex;

				float fogDistance = lit * (tex * 100.0 + _Distance - 200.0) + 200.0;
				float texShade = _TextureInfluence * (tex - 1.0) + 1.0;

				// soft against the scene behind
				float2 screenUV = PeakScreenUV(input.positionCS);
				float depthDiff = PeakSceneEyeDepth(screenUV) - PeakFragmentEyeDepth(input.positionCS);
				float soft = SS(saturate((abs(depthDiff / fogDistance) - 0.1) * 1.111111));
				float alpha = soft * _Alpha * _ClampAlpha;

				// brightness from the mid sky colour
				float skyAvg = (SkyMidColor.y + SkyMidColor.x + SkyMidColor.z) * 0.333333 - 1.0;
				float3 color = (texShade * (_SkyBrightnessValue * skyAvg + 1.0)) * _Tint.rgb;

				// sky gradient along the view ray
				float3 viewDirWS = GetWorldSpaceNormalizeViewDir(positionWS);
				float invLen = rsqrt(dot(viewDirWS, viewDirWS));
				float mid = saturate((-viewDirWS.y * invLen - 0.5) * 0.105263 + 1.0);
				float top = saturate(-(viewDirWS.y * invLen));
				float3 sky = lerp(SkyBottomColor.rgb, SkyMidColor.rgb, mid);
				sky = lerp(sky, SkyTopColor.rgb, top) - 1.0;

				// time of day curve (dawn / day / dusk)
				float3 tod = saturate((_TimeOfDay - float3(0.179995, 0.235004, 0.839994)) * float3(18.175606, 1.652893, 15.593719));
				float day = tod.y * (1.0 - tod.x) + tod.x;
				day = day - tod.z * day;
				float skyMix = saturate((1.0 - day) * _TimeOfDayInfluence + _MixInfluenceVal);

				color *= skyMix * sky + 1.0;
				return half4(color, alpha);
			}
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
			Cull Front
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
			Cull Front

			HLSLPROGRAM
			#pragma vertex PeakEnvDDepthVert
			#pragma fragment PeakEnvDDepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
