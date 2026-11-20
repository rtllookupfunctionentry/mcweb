// Tornado: translated from PEAK's D3D11 programs (Shader Graph Unlit, opaque,
// alpha clip by _Clip with alpha to mask, double sided). Vertices wobble by a
// noise along the normal plus a height-based sway; a twisted, distorted
// scrolling texture gives the clip mask and the Color1/Color2 blend; lit by
// PEAK's light volume (_LightMap), the ambient sky and its own main light
// model (soft diffuse, reflection rim).
Shader "Tornado" {
	Properties {
		_Brightness ("Brightness", Float) = 1
		_Metalic ("Metalic", Range(0, 1)) = 0
		_Outline ("Outline", Float) = 1
		[HDR] _Color1 ("Color 1", Vector) = (0,0,0,0)
		[HDR] _Color2 ("Color 2", Vector) = (1,1,1,0)
		_Brightn ("Brightn", Float) = 1
		[RemapSliders] _Colors ("Colors", Vector) = (0,1,0,0)
		_HeightFade ("HeightFade", Range(0, 1)) = 0
		[SingleLineTexture] _Texture ("Texture", 2D) = "white" {}
		_T_Scroll ("T_Scroll", Vector) = (0,0,0,0)
		_T_Scale ("T_Scale", Vector) = (1,1,0,0)
		_T_Twist ("T_Twist", Float) = 5
		[SingleLineTexture] _Distort ("Distort", 2D) = "white" {}
		_D_Scroll ("D_Scroll", Vector) = (0,0,0,0)
		_D_Scale ("D_Scale", Vector) = (1,1,0,0)
		_D_Str ("D_Str", Float) = 0
		_D_Twist ("D_Twist", Float) = 5
		[SingleLineTexture] _Noise ("Noise", 2D) = "white" {}
		_N_Scroll ("N_Scroll", Vector) = (0,0,0,0)
		_N_Scale ("N_Scale", Vector) = (1,1,0,0)
		_N_Str ("N_Str", Float) = 0
		_Clip ("Clip", Float) = 0.1
		_Offset ("Offset", Float) = 0
		_WobbleStr ("WobbleStr", Float) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Opaque" "Queue"="Geometry" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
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
			float2 _N_Scale;
			float2 _N_Scroll;
			float2 _D_Scroll;
			float2 _D_Scale;
			float2 _Colors;
			float2 _T_Scale;
			float2 _T_Scroll;
			float _Offset;
			float _Brightness;
			float _Brightn;
			float _D_Twist;
			float _T_Twist;
			float _HeightFade;
			float _Outline;      // @112, used by no program
			float _Metalic;
			float _WobbleStr;
			float _N_Str;
			float _D_Str;
			float _Clip;
		CBUFFER_END

		TEXTURE2D(_Texture); SAMPLER(sampler_Texture);
		TEXTURE2D(_Distort); SAMPLER(sampler_Distort);
		TEXTURE2D(_Noise); SAMPLER(sampler_Noise);

		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"

		// Noise push along the normal plus a sway that grows with uv.y.
		float3 TornadoDisplaceOS(float3 positionOS, float3 normalOS, float2 uv)
		{
			float noise = SAMPLE_TEXTURE2D_LOD(_Noise, sampler_Noise, uv * _N_Scale + _TimeParameters.x * _N_Scroll, 0).r;
			float push = (noise * 2.0 - 1.0) * _N_Str + _Offset;
			float worldY = TransformObjectToWorld(positionOS).y;
			float swayX = cos(worldY * 0.1 - 3.3 * _TimeParameters.x);
			float swayY = cos(worldY * 0.13 - 3.0 * _TimeParameters.x);
			float3 sway = float3(swayX, swayY, 0.0) * uv.y * _WobbleStr;
			return positionOS + normalOS * push + sway;
		}

		// Twisted, distorted texture; .x = texture, .y = height-faded mask.
		float2 TornadoTexture(float2 uv)
		{
			float2 dUV = float2(uv.x, uv.y * _D_Twist + uv.x) * _D_Scale + _TimeParameters.x * _D_Scroll;
			float distort = SAMPLE_TEXTURE2D(_Distort, sampler_Distort, dUV).r;
			float2 tUV = float2(uv.x, uv.y * _T_Twist + uv.x) * _T_Scale + _TimeParameters.x * _T_Scroll;
			float tex = SAMPLE_TEXTURE2D(_Texture, sampler_Texture, _D_Str * distort + tUV).r;
			return float2(tex, tex * (1.0 - _HeightFade * uv.y));
		}

		// URP Shader Graph alpha clip with alpha to coverage, as compiled.
		void TornadoAlphaClip(float alpha, float cutoff)
		{
			float dAlpha = abs(ddx(alpha)) + abs(ddy(alpha));
			float sharpened = saturate((alpha - cutoff - 0.5 * dAlpha) / max(dAlpha, 0.0001) + 1.0) - 0.0001;
			bool zeroCutoff = cutoff <= 0.0;
			sharpened = zeroCutoff ? 0.9999 : sharpened;
			float clipValue = (_AlphaToMaskAvailable != 0.0 && !zeroCutoff) ? sharpened : alpha - cutoff;
			clip(clipValue);
		}

		struct TornadoAttributes {
			float4 positionOS : POSITION;
			float3 normalOS : NORMAL;
			float4 uv0 : TEXCOORD0;
			UNITY_VERTEX_INPUT_INSTANCE_ID
		};

		struct TornadoVaryings {
			float4 positionCS : SV_POSITION;
			float3 positionWS : TEXCOORD0;
			float3 normalWS : TEXCOORD1;
			float2 uv : TEXCOORD2;
			UNITY_VERTEX_OUTPUT_STEREO
		};

		TornadoVaryings TornadoVert(TornadoAttributes input)
		{
			TornadoVaryings output = (TornadoVaryings)0;
			UNITY_SETUP_INSTANCE_ID(input);
			UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
			float3 positionWS = TransformObjectToWorld(TornadoDisplaceOS(input.positionOS.xyz, input.normalOS, input.uv0.xy));
			output.positionCS = TransformWorldToHClip(positionWS);
			output.positionWS = positionWS;
			output.normalWS = TransformObjectToWorldNormal(input.normalOS);
			output.uv = input.uv0.xy;
			return output;
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex TornadoVert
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

			half4 frag(TornadoVaryings input, bool isFrontFace : SV_IsFrontFace) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float2 tex = TornadoTexture(input.uv);
				float alpha = tex.y;
				TornadoAlphaClip(alpha, _Clip);
				float outAlpha = (_AlphaToMaskAvailable != 0.0) ? alpha : 1.0;

				float3 positionWS = input.positionWS;
				float3 viewDirWS = normalize(_WorldSpaceCameraPos.xyz - positionWS);
				float3 normalWS = normalize(input.normalWS);
				float3 lightDirWS = _MainLightPosition.xyz;
				float ndotl = dot(lightDirWS, normalWS);
				float diffuse = saturate((ndotl - 0.1) * 3.333333);
				diffuse = diffuse * diffuse * (3.0 - 2.0 * diffuse);

				// light volume, sampled 2 units out along the normal
				float3 volumeUV = ((normalWS * 2.0 + positionWS - _GridOffset) / _RaySpacing + 0.5) / _GridRes;
				float3 volume = SAMPLE_TEXTURE3D(_LightMap, sampler_LightMap, volumeUV).xyz * _AmbienceStrength;

				// reflection rim
				float3 reflDirWS = normalize(lightDirWS - normalWS * (2.0 * ndotl));
				float rim = saturate((1.0 - dot(reflDirWS, viewDirWS)) * 0.5);
				rim = rim * rim * (3.0 - 2.0 * rim);
				rim = diffuse * rim * 0.1;

				float lightMax = max(max(_MainLightColor.y, _MainLightColor.x), _MainLightColor.z) + 0.0;
				float3 lightTint = _MainLightColor.xyz / lightMax;

				Light mainLight = GetMainLight(TransformWorldToShadowCoord(positionWS));
				float shadow = mainLight.shadowAttenuation * mainLight.distanceAttenuation;

				float3 spec = rim * lightTint * lightMax * shadow;
				float3 diffuseLight = (lightMax * 0.5) * (lightTint * (diffuse * shadow));
				float3 specM = (_Metalic + 1.0) * spec;
				diffuseLight *= _Metalic * -0.5 + 1.0;

				float3 ambientVolume = volume * (1.0 - _AmbienceMin) + _AmbienceMin;
				float3 light = ambientVolume * unity_AmbientSky.xyz + diffuseLight;
				float3 volumeTint = ambientVolume * 0.5 + 0.5;
				float metal = max(_Metalic, 1.0);
				light = specM * metal + light;
				float3 specAdd = (1.0 - metal) * specM;

				float3 color = lerp(_Color1.xyz, _Color2.xyz, smoothstep(_Colors.x, _Colors.y, tex.x));
				color *= (isFrontFace ? 1.0 : 0.5) * _Brightn;
				color = light * (volumeTint * color) + specAdd;
				return half4(color * _Brightness, outAlpha);
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode"="ShadowCaster" }
			ZWrite On
			ZTest LEqual
			Cull Off
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW

			TornadoVaryings vert(TornadoAttributes input) {
				TornadoVaryings output = (TornadoVaryings)0;
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
				float3 positionWS = TransformObjectToWorld(TornadoDisplaceOS(input.positionOS.xyz, input.normalOS, input.uv0.xy));
				output.positionCS = PeakShadowPositionCS(positionWS, TransformObjectToWorldNormal(input.normalOS));
				output.uv = input.uv0.xy;
				return output;
			}

			half4 frag(TornadoVaryings input) : SV_Target {
				TornadoAlphaClip(TornadoTexture(input.uv).y, _Clip);
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode"="DepthOnly" }
			ZWrite On
			ZTest LEqual
			Cull Off
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex TornadoVert
			#pragma fragment frag

			half4 frag(TornadoVaryings input) : SV_Target {
				TornadoAlphaClip(TornadoTexture(input.uv).y, _Clip);
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			ZWrite On
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex TornadoVert
			#pragma fragment frag

			half4 frag(TornadoVaryings input) : SV_Target {
				// plain clip here (no alpha to coverage in this program)
				clip(TornadoTexture(input.uv).y - _Clip);
				return half4(normalize(input.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
