// LavaPost: translated from PEAK's D3D11 programs (Shader Graph Unlit, transparent).
// Lava glow on the scene below LavaHeight: a texture mapped on the depth-rebuilt world XZ picks between
// _Color and _Color2, faded in over 25 m under LavaHeight (only past LavaStart, within 1000 m), then PEAK's fog
// (PeakLighting.hlsl PeakFog, evaluated at the quad as in the original). Drawn on a quad in front of the camera;
// LavaPost.cs switches the renderer and sets LavaHeight / LavaAlpha / LavaStart.
// The original rebuilds the world position from depth with unity_CameraInvProjection / unity_CameraToWorld;
// this uses URP's ComputeWorldSpacePosition.
// UnityPerMaterial bytes 48..63 are used by no program (kept as padding for the original size).
Shader "LavaPost" {
	Properties {
		[HDR] _Color ("Color", Vector) = (0,0,0,0)
		[HDR] _Color2 ("Color 2", Vector) = (0,0,0,0)
		_Texture ("Texture", 2D) = "white" {}
		_Scale ("Scale", Float) = 1
		[RemapSliders] _Remap ("Remap", Vector) = (0,0,0,0)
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
			float4 _Color;
			float4 _Color2;
			float2 _Remap;
			float _Scale;
			float _LavaPad44;   // unused
			float4 _LavaPad48;  // unused
		CBUFFER_END

		TEXTURE2D(_Texture); SAMPLER(sampler_Texture);

		// LavaPost.cs
		float LavaHeight;
		float LavaAlpha;
		float LavaStart;

		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"
		#include "Assets/MCWeb/Shaders/PeakScreenF.hlsl"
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
				float2 screenUV = PSFScreenUV(input.positionCS);
				float3 positionWS = input.positionWS;      // the quad
				float3 normalWS = normalize(input.normalWS);
				float3 V = PeakViewDirWS(positionWS);
				float3 scenePos = PSFSceneWorldPos(screenUV);

				float tex = SAMPLE_TEXTURE2D(_Texture, sampler_Texture, scenePos.xz * _Scale).r;
				float4 lava = lerp(_Color, _Color2, smoothstep(_Remap.x, _Remap.y, tex));

				PeakFogResult fog = PeakFog(positionWS, normalWS, V, PeakSampleLightVolume(positionWS + normalWS * 2.0), false);
				float3 rgb = lerp(lava.rgb, fog.color, fog.amount);

				float3 toCam = scenePos - _WorldSpaceCameraPos.xyz;
				float dist = sqrt(dot(toCam, toCam) + 1.0);
				float band = smoothstep(100.0, 155.0, abs(positionWS.x));
				float alpha = pow(saturate((scenePos.y - (LavaHeight - 0.05) - 25.0) / -25.0), 10.0) * LavaAlpha;
				alpha *= (scenePos.z >= LavaStart) ? 1.0 : 0.0;
				alpha *= (dist <= 1000.000061) ? 1.0 : 0.0;
				alpha *= lava.a * (1.0 - min(band, 1.0));
				return half4(rgb, alpha);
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
