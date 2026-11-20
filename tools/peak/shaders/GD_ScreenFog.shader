// GD/ScreenFog: translated from PEAK's D3D11 programs (Shader Graph Unlit,
// transparent, no material properties). A mesh in front of the camera that
// draws PEAK's fog sub graph for the opaque scene behind it: the scene
// position is rebuilt from the depth texture and fogged with the mesh's view
// direction and normal. Output rgb = fog colour * amount, a = amount.
//
// Differences from the D3D11 code:
// - the scene position comes from URP's ComputeWorldSpacePosition(screenUV,
//   rawDepth, UNITY_MATRIX_I_VP) instead of the graph's hand-built
//   unity_CameraInvProjection / unity_CameraToWorld reconstruction with a D3D
//   (1 - depth) flip (same position, correct on GL);
// - the fog is PeakLighting.hlsl's PeakFog written out once more here
//   (ScreenFogEvaluate), because this graph multiplies the distance fog by a
//   "not sky" mask (Linear01Depth <= 0.9999) that PeakFog doesn't have.
Shader "GD/ScreenFog" {
	Properties {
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
		// (no UnityPerMaterial: the graph has no properties)
		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"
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
			#pragma vertex PeakEnvDForwardVert
			#pragma fragment frag

			// PeakFog (PeakLighting.hlsl) with the scene position, plus the
			// not-sky mask on the distance fog.
			PeakFogResult ScreenFogEvaluate(float3 positionWS, float3 normalWS, float3 V, float4 lvSurface, float notSky)
			{
				PeakFogResult o;
				float3 camPos = _WorldSpaceCameraPos.xyz;
				float dist = length(positionWS - camPos);
				float lightIntensity = max(max(_MainLightColor.g, _MainLightColor.r), _MainLightColor.b) + 1e-7;
				float3 lightHue = _MainLightColor.rgb / lightIntensity;

				// height ("gloom") fog
				float fogNoise = PeakFogNoise(V);
				float h = positionWS.y - HeightFogHeight;
				float camH = camPos.y - HeightFogHeight;
				float vis = pow(fogNoise * 2.0 + dist, 0.2) - GloomVisibiltyOffset * 0.1;
				float vis1 = PeakSmooth01(saturate((vis - 0.75) * 0.8));
				float vis2 = PeakSmooth01(saturate((vis - 1.5) * 2.0));
				float g = lerp(PeakSmooth01(saturate(h + fogNoise)), PeakSmooth01(saturate((h + 25.0) * 0.028571)),
				               min(PeakSmooth01(saturate((camH - 10.0) * 0.014286)), 1.0));
				g = lerp(g, PeakSmooth01(saturate((h + fogNoise + 10.0) * 0.05)), GloomSoften);
				g = (1.0 - g) * vis1;
				float far = 1.0 - PeakSmooth01(saturate((fogNoise * 99.0 + h) * 0.001001));
				g = lerp(g * 0.96, far, PeakSmooth01(saturate((dist - 500.0) * 0.000667)));
				float height = lerp(vis1, g, PeakSmooth01(saturate(camH + 0.5))) * HeightFogAmount;
				float safeCam = PeakSmooth01(saturate((length(SafeZonePosition - camPos) - 10.0) * 0.05));
				float safePos = min(PeakSmooth01(saturate(fogNoise + length(SafeZonePosition - positionWS) - 7.0)), 1.0);
				float safe = 1.0 + GloomSafeZoneAmount * (lerp(safePos, 1.0, safeCam) * 0.8 - 0.8);
				float deepLerp = (1.0 + GloomSoften * (height * safe - 1.0)) * HeightFogAmount;

				// colour
				float wind = PeakWindNoise(V);
				float band = PeakSmooth01(saturate((abs(positionWS.x) - 100.0) * 0.018182));
				float3 Vsq = V * float3(1.0, 0.5, 1.0);
				float3 skySq = PeakSkyGradient(Vsq);
				float3 fogBase = (lvSurface.rgb - lvSurface.a) * (1.0 - min(dist * 0.005, 1.0)) + skySq;
				fogBase = lerp(fogBase, skySq, band);
				float3 windColor = WindTint.rgb
					* lerp(1.0, (SkyMidColor.r + SkyMidColor.g + SkyMidColor.b) * 0.333333, WindSkyBrightnessValue)
					* lerp(1.0, wind, WindTextureInfluence);
				float3 fogColor = lerp(fogBase, windColor * lerp(float3(1.0, 1.0, 1.0), PeakSkyGradient(V), WindMixInfluence), _WeatherBlend);
				float3 deep = lerp(lightHue * 0.1 + DeepFogColor.rgb, DeepFogColor.rgb, fogNoise * vis2);
				deep = saturate(lightHue * 0.1 + deep) * (1.0 - InSpace);
				o.color = lerp(fogColor, deep, deepLerp);

				// amount
				float lvCam = PeakSampleLightVolume(camPos + normalWS * 2.0).a;
				float windFog = saturate(dist / lerp(250.0, wind * WindFogTextureDensity + WindFogDensity, smoothstep(0.15, 0.3, lvCam)));
				float u = 1.0 - PeakSmooth01(saturate(dist / MAXFOG));
				float u2 = u * u;
				float distFog = max(lerp(1.0 - u2, 1.0 - u2 * u2, EXTRAFOG), 0.0);
				distFog = max(band, distFog) * USEFOG;
				float cut = lerp(1.0 - FogCutoutAmount, 1.0, smoothstep(FogCutoutMin, FogCutoutMax, length(FogCutoutPosition - positionWS)));
				float amount = lerp(distFog * cut * notSky, windFog, _WeatherBlend);
				amount += PeakSmooth01(saturate((camPos.y - positionWS.y - 10.0) * 0.02)) * BandFogAmount;
				o.amount = saturate(height * safe + amount);
				return o;
			}

			half4 frag(PeakEnvDForwardVaryings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);

				float2 screenUV = PeakScreenUV(input.positionCS);
				float rawDepth = PeakSceneRawDepth(screenUV);
				float notSky = (Linear01Depth(rawDepth, _ZBufferParams) <= 0.9999) ? 1.0 : 0.0;
				float3 scenePos = ComputeWorldSpacePosition(screenUV, rawDepth, UNITY_MATRIX_I_VP);

				float3 normalWS = normalize(input.normalWS);
				float3 V = PeakViewDirWS(input.positionWS);
				float4 lvSurface = PeakSampleLightVolume(scenePos + normalWS * 2.0);
				PeakFogResult fog = ScreenFogEvaluate(scenePos, normalWS, V, lvSurface, notSky);
				return half4(fog.color * fog.amount, fog.amount);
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
