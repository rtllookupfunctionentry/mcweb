// Storm: translated from PEAK's D3D11 programs (Shader Graph Unlit,
// transparent, alpha clipped). Storm cloud cards: alpha from the texture,
// PEAK's light volume (cavity), distance/edge/near-plane fades; colour is the
// sky gradient plus a sun glow, pushed towards grey and tinted by the
// vertex colour. Every depth/shadow pass clips with the same alpha.
Shader "Storm" {
	Properties {
		_Texture ("Texture", 2D) = "white" {}
		_Cuttof ("Cuttof", Range(0, 1)) = 0.3
		_MixToGray ("MixToGray", Range(0, 1)) = 0.8
		_Value ("Value", Float) = 1
		_SunPower ("SunPower", Float) = 11
		[HDR] _Tint ("Tint", Vector) = (1,1,1,1)
		_CavityMapBlend ("Cavity Map Blend", Range(0, 1)) = 0
		_DepthFadeBlend ("Depth Fade Blend", Range(0, 1)) = 0
		_SurfaceDepthBlend ("Surface Depth Blend", Range(0, 1)) = 0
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
			float4 _Tint;
			float4 _Texture_ST;
			float _SunPower;
			float _MixToGray;
			float _Value;
			float _CavityMapBlend;
			float _DepthFadeBlend;
			float _SurfaceDepthBlend;
			float _Cuttof;
		CBUFFER_END

		TEXTURE2D(_Texture); SAMPLER(sampler_Texture);

		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"

		// PEAK globals: sky colours (DayNightManager) and the light volume (LightVolume.SetShaderVars)
		float4 SkyBottomColor;
		float4 SkyMidColor;
		float4 SkyTopColor;
		float3 _GridOffset;
		float _RaySpacing;
		float3 _GridRes;
		float _AmbienceStrength;
		float _AmbienceMin;
		TEXTURE3D(_LightMap); SAMPLER(sampler_LightMap);

		float StormSS(float t) { return t * t * (3.0 - 2.0 * t); } // smoothstep tail on a saturated value

		// Alpha of the graph (before the clip). rawDepth = the fragment's SV_Position.z.
		float StormAlpha(float3 positionWS, float3 lvNormalWS, float2 uv, float vertexAlpha, float rawDepth)
		{
			float3 uvw = ((lvNormalWS * 2.0 + positionWS - _GridOffset) / _RaySpacing + 0.5) / _GridRes;
			float lv = SAMPLE_TEXTURE3D(_LightMap, sampler_LightMap, uvw).a * _AmbienceStrength;
			lv = lv * (1.0 - _AmbienceMin) + _AmbienceMin;
			float cavity = StormSS(saturate((lv - 0.2) * 2.0));
			cavity = _CavityMapBlend * (1.0 - cavity) + cavity;

			float alpha = cavity * SAMPLE_TEXTURE2D(_Texture, sampler_Texture, TRANSFORM_TEX(uv, _Texture)).r;
			alpha *= vertexAlpha;

			// camera distance fade (3 .. 15 m)
			float distFade = StormSS(saturate((length(positionWS - _WorldSpaceCameraPos) - 3.0) * 0.083333));
			alpha *= _DepthFadeBlend * (1.0 - distFade) + distFade;

			// round card edge
			float edge = StormSS(saturate((length(abs(0.5 - uv)) - 0.45) * 19.999996));
			alpha *= 1.0 - edge;

			// near-plane fade on the fragment's own eye depth
			float eye = LinearEyeDepth(rawDepth, _ZBufferParams);
			float nearFade = StormSS(saturate((eye - 0.3) * 2.5));
			alpha *= _SurfaceDepthBlend * (nearFade - 1.0) + 1.0;

			return alpha * _Tint.w;
		}

		struct StormAttributes {
			float4 positionOS : POSITION;
			float3 normalOS : NORMAL;
			float4 color : COLOR;
			float4 uv0 : TEXCOORD0;
			UNITY_VERTEX_INPUT_INSTANCE_ID
		};

		struct StormVaryings {
			float4 positionCS : SV_POSITION;
			float3 positionWS : TEXCOORD0;
			float3 normalWS : TEXCOORD1;
			float4 color : COLOR;
			float2 uv : TEXCOORD2;
			UNITY_VERTEX_OUTPUT_STEREO
		};

		StormVaryings StormVertCommon(StormAttributes input, bool shadowCaster)
		{
			StormVaryings output = (StormVaryings)0;
			UNITY_SETUP_INSTANCE_ID(input);
			UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
			float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
			float3 normalWS = TransformObjectToWorldNormal(input.normalOS);
			output.positionCS = shadowCaster ? PeakShadowPositionCS(positionWS, normalWS) : TransformWorldToHClip(positionWS);
			output.positionWS = positionWS;
			output.normalWS = normalWS;
			output.color = input.color;
			output.uv = input.uv0.xy;
			return output;
		}

		StormVaryings StormVert(StormAttributes input) { return StormVertCommon(input, false); }
		StormVaryings StormShadowVert(StormAttributes input) { return StormVertCommon(input, true); }

		// ShadowCaster / DepthOnly: URP alpha clip (alpha-to-coverage aware)
		half4 StormClipFrag(StormVaryings input) : SV_Target
		{
			float alpha = StormAlpha(input.positionWS, input.normalWS, input.uv, input.color.a, input.positionCS.z);
			MCWebAlphaClip(alpha, _Cuttof);
			return 0;
		}

		// DepthNormals: plain clip, then the normal
		half4 StormDepthNormalsFrag(StormVaryings input) : SV_Target
		{
			float3 normalWS = normalize(input.normalWS);
			float alpha = StormAlpha(input.positionWS, normalWS, input.uv, input.color.a, input.positionCS.z);
			clip(alpha - _Cuttof);
			return half4(normalWS, 0.0);
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex StormVert
			#pragma fragment frag

			half4 frag(StormVaryings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float3 normalWS = normalize(input.normalWS);
				float alpha = StormAlpha(input.positionWS, normalWS, input.uv, input.color.a, input.positionCS.z);
				MCWebAlphaClip(alpha, _Cuttof);

				// sky gradient seen along the view ray, plus the sun
				float3 viewDirWS = GetWorldSpaceNormalizeViewDir(input.positionWS);
				float invLen = rsqrt(dot(viewDirWS, viewDirWS));
				float sun = pow(saturate(dot(-_MainLightPosition.xyz, viewDirWS)), _SunPower);
				float mid = saturate((-viewDirWS.y * invLen - 0.5) * 0.105263 + 1.0);
				float top = saturate(-(viewDirWS.y * invLen));
				float3 sky = lerp(SkyBottomColor.rgb, SkyMidColor.rgb, mid);
				sky = lerp(sky, SkyTopColor.rgb, top);

				float lightMax = max(max(_MainLightColor.y, _MainLightColor.x), _MainLightColor.z) + 1e-7;
				float3 sunColor = lightMax * (sun * (_MainLightColor.rgb / lightMax));
				float3 color = sunColor * 0.5 + sky;
				color = _MixToGray * (1.5 - color) + color;
				color *= input.color.rgb;
				color *= _Value;
				color *= _Tint.rgb;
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
			#pragma vertex StormShadowVert
			#pragma fragment StormClipFrag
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
			#pragma vertex StormVert
			#pragma fragment StormClipFrag
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex StormVert
			#pragma fragment StormDepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
