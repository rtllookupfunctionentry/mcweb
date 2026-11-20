// RainPost: translated from PEAK's D3D11 programs (Shader Graph Unlit, transparent).
// Wet-surface overlay on the scene: tints the opaque colour with sky + water colour, adds sparkles, sun
// specular and rain spatter on depth edges, then PeakFog at the depth-rebuilt position; alpha fades out
// past 50 m, in shadowed (light volume) spots and inside the fog sphere. Drawn on a quad in front of the camera.
// The surface normal is rebuilt as normalize(cross(ddy(P), ddx(P))) like the original; its sign follows the
// GL screen y direction. World position from depth uses URP's ComputeWorldSpacePosition.
// UnityPerMaterial bytes 144..159 are used by no program (kept as padding for the original size).
Shader "RainPost" {
	Properties {
		_SprinkleColor ("SprinkleColor", Vector) = (0,0,0,0)
		_WaterColor ("WaterColor", Vector) = (1,1,1,0)
		_SkyColor ("SkyColor", Float) = 1
		_DistortStrength ("Distort Strength", Vector) = (0,0,0,0)
		_DistortScale ("DistortScale", Float) = 0
		_DistortTexture ("DistortTexture", 2D) = "white" {}
		_DistortScroll ("DistortScroll", Vector) = (0,0,0,0)
		_Sparkle ("Sparkle", 2D) = "white" {}
		[RemapSliders] _SparkleRemap ("SparkleRemap", Vector) = (0,1,0,0)
		_SparkleScale ("SparkleScale", Float) = 1
		_SparkleScroll ("SparkleScroll", Vector) = (0,0,0,0)
		_SparkleSkyColor ("SparkleSkyColor", Float) = 1
		_Alpha ("Alpha", Range(0, 1)) = 1
		_RainSpatterEdge ("Rain Spatter Edge", Vector) = (0,-0.01,0,0)
		_SpatterTexture ("Spatter Texture", 2D) = "white" {}
		[RemapSliders] _SpatterSmoothstep ("Spatter Smoothstep", Vector) = (0,1,0,0)
		_SpatterScale ("Spatter Scale", Float) = 1
		_SpatterIntensity ("Spatter Intensity", Range(0, 1)) = 0
		_SpecularIntensity ("Specular Intensity", Float) = 0
		_SpecularPower ("Specular Power", Float) = 0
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
			float4 _WaterColor;
			float4 _SprinkleColor;
			float3 _SparkleScroll;
			float _RainPad44;    // unused
			float3 _RainSpatterEdge;
			float _RainPad60;    // unused
			float3 _DistortScroll;
			float _RainPad76;    // unused
			float2 _SpatterSmoothstep;
			float2 _SparkleRemap;
			float2 _DistortStrength;
			float _SparkleSkyColor;
			float _SpatterIntensity;
			float _SkyColor;
			float _SpecularPower;
			float _SpecularIntensity;
			float _DistortScale;
			float _SpatterScale;
			float _SparkleScale;
			float _Alpha;
			float _RainPad140;   // unused
			float4 _RainPad144;  // unused
		CBUFFER_END

		TEXTURE2D(_DistortTexture); SAMPLER(sampler_DistortTexture);
		TEXTURE2D(_Sparkle); SAMPLER(sampler_Sparkle);
		TEXTURE2D(_SpatterTexture); SAMPLER(sampler_SpatterTexture);

		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"
		#include "Assets/MCWeb/Shaders/PeakScreenF.hlsl"

		// Eye depth of the opaque scene at the screen position of a world point.
		float RainSceneEyeDepthAt(float3 positionWS)
		{
		float4 positionCS = TransformWorldToHClip(positionWS);
		float4 screenPos = ComputeScreenPos(positionCS);
		return LinearEyeDepth(SampleSceneDepth(screenPos.xy / screenPos.w), _ZBufferParams);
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
			#pragma vertex PSFVert
			#pragma fragment frag

			half4 frag(PSFVaryings input) : SV_Target {
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float t = _TimeParameters.x;
				float3 camPos = _WorldSpaceCameraPos.xyz;
				float2 screenUV = PSFScreenUV(input.positionCS);
				float3 quadWS = input.positionWS;
				float3 N = normalize(input.normalWS);
				float3 V = PeakViewDirWS(quadWS);
				float3 P = PSFSceneWorldPos(screenUV);
				float lightIntensity = max(max(_MainLightColor.r, _MainLightColor.g), _MainLightColor.b);
				float3 lightHue = _MainLightColor.rgb / lightIntensity;

				// water tint over the scene
				float distortA = SAMPLE_TEXTURE2D(_DistortTexture, sampler_DistortTexture, P.xz * 0.5 - 0.4 * t).r;
				float3 scene = SampleSceneColor(screenUV);
				float sun = pow(saturate(dot(-_MainLightPosition.xyz, V)), 11.0);
				float3 sky = lightHue * sun * lightIntensity + PeakSkyGradient(V);
				float dark = max(1.0 - smoothstep(0.23, 0.5, PeakSampleLightVolume(P - float3(0.0, 10.0, 0.0) + 2.0 * N).a), 0.0);
				float3 col = scene * saturate(sky * _SkyColor + _WaterColor.rgb + dark);

				// sparkles
				float eyeHere = RainSceneEyeDepthAt(P);
				float3 sparkleColor = sky * smoothstep(2.0, 66.0, eyeHere) * _SparkleSkyColor + _SprinkleColor.rgb;
				float3 n2 = normalize(cross(ddy(P), ddx(P)));
				float2 planarUV = PSFPlanarUV(P + _DistortScroll * t, n2);
				float lit = smoothstep(0.3, 0.35, PeakSampleLightVolume(P + 2.0 * n2).a);
				float2 distort = (SAMPLE_TEXTURE2D(_DistortTexture, sampler_DistortTexture, planarUV * _DistortScale).r * 2.0 - 1.0) * _DistortStrength;
				float sparkle = smoothstep(_SparkleRemap.x, _SparkleRemap.y,
				SAMPLE_TEXTURE2D(_Sparkle, sampler_Sparkle, (P.xz + _SparkleScroll.xy * t) * _SparkleScale + distort).r);
				col = sparkle * sparkleColor + col;

				// sun specular on the rippled view vector
				float distortB = distortA * SAMPLE_TEXTURE2D(_DistortTexture, sampler_DistortTexture, P.xz + 0.4 * t).r;
				float3 Vd = distortB * 0.1 + V;
				float spec = pow(saturate(dot(-_MainLightPosition.xyz, float3(Vd.x, -Vd.y, Vd.z))), _SpecularPower);
				col += lightHue * spec * lightIntensity * _SpecularIntensity * sparkle * sparkle;

				// spatter on depth edges
				float eyeEdge = RainSceneEyeDepthAt(P + _RainSpatterEdge);
				float edge = (eyeEdge - eyeHere >= 2.0) ? 1.0 : 0.0;
				float2 spatterUV = input.uv0.xy * _SpatterScale;
				float spatter = SAMPLE_TEXTURE2D(_SpatterTexture, sampler_SpatterTexture, spatterUV + _Time.y * float2(0.0, 10.0)).r
				* SAMPLE_TEXTURE2D(_SpatterTexture, sampler_SpatterTexture, spatterUV + _Time.y * float2(0.1, -5.0)).r;
				col += edge * smoothstep(_SpatterSmoothstep.x, _SpatterSmoothstep.y, spatter) * _SpatterIntensity;

				PeakFogResult fog = PeakFog(P, N, V, PeakSampleLightVolume(P + 2.0 * N), false);
				col = lerp(col, fog.color, fog.amount);

				float3 toCam = P - camPos;
				float alpha = lit * smoothstep(50.0, 5.0, sqrt(dot(toCam, toCam) + 1.0)) * _Alpha;
				alpha *= PeakFogSphere(quadWS);
				return half4(col, alpha);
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
			#pragma vertex PSFShadowVert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW

			half4 frag(PSFVaryings input) : SV_Target {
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
			#pragma vertex PSFVert
			#pragma fragment frag

			half4 frag(PSFVaryings input) : SV_Target {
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
			#pragma vertex PSFVert
			#pragma fragment frag

			half4 frag(PSFVaryings input) : SV_Target {
				return half4(normalize(input.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
