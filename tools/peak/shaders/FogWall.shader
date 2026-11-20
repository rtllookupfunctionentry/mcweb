// FogWall: translated from PEAK's D3D11 programs (Shader Graph Unlit,
// transparent, alpha clipped at 0.01). A scrolling noise sheet, faded by the
// depth to the scene and past 400 m, lit by the sky gradient and a sun glow,
// then fogged with PEAK's fog sub graph (PeakLighting.hlsl PeakFog, no sun
// glow in the fog colour).
Shader "FogWall" {
	Properties {
		[SingleLineTexture] _Noise ("Noise", 2D) = "white" {}
		[SingleLineTexture] _Tex ("Tex", 2D) = "white" {}
		_N_Scale ("N_Scale", Float) = 1
		_N_Scroll ("N_Scroll", Vector) = (0,0,0,0)
		_Offset ("Offset", Float) = 0
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[ToggleUI] [HideInInspector] _AddPrecomputedVelocity ("Add Precomputed Velocity", Float) = 1
		[HideInInspector] _XRMotionVectorsPass ("_XRMotionVectorsPass", Float) = 1
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float2 _N_Scroll;
			float _N_Scale;
			float _Offset;
			float4 _FogWallPad0; // the original buffer is 32 bytes
		CBUFFER_END

		TEXTURE2D(_Noise); SAMPLER(sampler_Noise);
		TEXTURE2D(_Tex); SAMPLER(sampler_Tex);

		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"
		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"

		struct FogWallAttributes {
			float4 positionOS : POSITION;
			float3 normalOS : NORMAL;
			float4 uv0 : TEXCOORD0;
			UNITY_VERTEX_INPUT_INSTANCE_ID
		};

		struct FogWallVaryings {
			float4 positionCS : SV_POSITION;
			float3 positionWS : TEXCOORD0;
			float3 normalWS : TEXCOORD1;
			float2 uv : TEXCOORD2;
			UNITY_VERTEX_OUTPUT_STEREO
		};

		FogWallVaryings FogWallVertex(FogWallAttributes input, bool shadowPass) {
			FogWallVaryings output = (FogWallVaryings)0;
			UNITY_SETUP_INSTANCE_ID(input);
			UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
			float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
			float3 normalWS = TransformObjectToWorldNormal(input.normalOS);
			output.positionCS = shadowPass ? PeakShadowPositionCS(positionWS, normalWS) : TransformWorldToHClip(positionWS);
			output.positionWS = positionWS;
			output.normalWS = normalWS;
			output.uv = input.uv0.xy;
			return output;
		}

		FogWallVaryings vert(FogWallAttributes input) { return FogWallVertex(input, false); }
		FogWallVaryings vertShadow(FogWallAttributes input) { return FogWallVertex(input, true); }

		// The noise sheet: alpha (before the clip) and, through lightAmount, how
		// strongly the sky light is added (Forward only).
		float FogWallAlpha(FogWallVaryings input, out float lightAmount) {
			float2 uv = input.uv;
			float2 scroll = _TimeParameters.x * _N_Scroll;

			float warp = SAMPLE_TEXTURE2D(_Tex, sampler_Tex, (scroll * 0.6 + uv) * (_N_Scale * 12.0)).r * 0.05;
			float2 uvTex = (scroll * 0.4 + uv) * (_N_Scale * 15.0) + warp;
			float noise = SAMPLE_TEXTURE2D(_Noise, sampler_Noise, (scroll * 0.1 + uv) * _N_Scale).r;
			float t1 = SAMPLE_TEXTURE2D(_Tex, sampler_Tex, uvTex).r;
			float t2 = SAMPLE_TEXTURE2D(_Tex, sampler_Tex, _WorldSpaceCameraPos.xy * -0.015 + uvTex).r;
			float pattern = t2 * t1;

			lightAmount = lerp(noise, pattern, 0.2) * 3.0;
			float shape = lerp(noise, pattern, 0.75);

			// soft intersection: the fade distance is 25 where the pattern is empty, 1 where it is full
			float2 screenUV = PeakScreenUV(input.positionCS);
			float depthDiff = PeakSceneEyeDepth(screenUV) - PeakFragmentEyeDepth(input.positionCS);
			float fade = 1.0 - min(abs(depthDiff / ((1.0 - pattern) * 25.0 + pattern)), 1.0);
			fade = 1.0 - fade * fade * fade;

			float radial = 1.0 - min(length(0.5 - uv) * 2.0, 1.0);
			shape = lerp(shape, radial, 0.3);
			float s = saturate((shape - 0.2) * 9.999999);
			s = s * s * (3.0 - 2.0 * s);
			float alpha = s * fade;

			// gone past 400 m
			float far = saturate((length(_WorldSpaceCameraPos.xyz - input.positionWS) - 400.0) * -0.004);
			far = far * far * (3.0 - 2.0 * far);
			return alpha * far;
		}

		// URP's alpha clip as compiled (cutoff 0.01; alpha to mask sharpening when available)
		void FogWallClip(float alpha) {
			float clipValue = alpha - 0.01;
			float dAlpha = abs(ddx(alpha)) + abs(ddy(alpha));
			float a2c = saturate((clipValue - dAlpha * 0.5) / max(dAlpha, 0.0001) + 1.0) - 0.0001;
			clip(_AlphaToMaskAvailable != 0.0 ? a2c : clipValue);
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
			#pragma vertex vert
			#pragma fragment frag

			half4 frag(FogWallVaryings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float lightAmount;
				float alpha = FogWallAlpha(input, lightAmount);
				FogWallClip(alpha);

				float3 positionWS = input.positionWS;
				float3 normalWS = normalize(input.normalWS);
				float3 V = PeakViewDirWS(positionWS);
				float4 lvSurface = PeakSampleLightVolume(positionWS + normalWS * 2.0);
				PeakFogResult fog = PeakFog(positionWS, normalWS, V, lvSurface, false);

				// the sheet's own colour: sky gradient towards white plus a sun glow
				float lightIntensity = max(max(_MainLightColor.y, _MainLightColor.x), _MainLightColor.z) + 1e-7;
				float3 lightHue = _MainLightColor.xyz / lightIntensity;
				float sun = pow(saturate(dot(-_MainLightPosition.xyz, V)), 11.0);
				float3 surface = lerp(PeakSkyGradient(V), float3(1.0, 1.0, 1.0), 0.1) + sun * lightHue * lightIntensity;
				float3 baseColor = lightAmount * surface;

				float3 color = lerp(baseColor, fog.color, fog.amount);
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
			#pragma vertex vertShadow
			#pragma fragment fragClip
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW

			// as the original: the same alpha (it reads the camera depth texture even here)
			half4 fragClip(FogWallVaryings input) : SV_Target {
				float lightAmount;
				FogWallClip(FogWallAlpha(input, lightAmount));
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
			#pragma fragment fragClip

			half4 fragClip(FogWallVaryings input) : SV_Target {
				float lightAmount;
				FogWallClip(FogWallAlpha(input, lightAmount));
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
			#pragma fragment fragNormals

			// the DepthNormals program clips on plain alpha - 0.01
			half4 fragNormals(FogWallVaryings input) : SV_Target {
				float lightAmount;
				clip(FogWallAlpha(input, lightAmount) - 0.01);
				return half4(NormalizeNormalPerPixel(input.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
