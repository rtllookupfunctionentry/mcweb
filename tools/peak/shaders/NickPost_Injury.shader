// NickPost/Injury: translated from PEAK's D3D11 programs (Shader Graph Unlit, transparent).
// Red that creeps in from nearby surfaces (planar-mapped texture on the depth-rebuilt world position,
// fading out over 15 m) and from the screen edge. Drawn on a quad just in front of the camera (built-in Quad + CameraQuad.cs); ScreenVFX.cs tweens _Intensity.
// The original rebuilds the world position from depth with unity_CameraInvProjection / unity_CameraToWorld;
// this uses URP's ComputeWorldSpacePosition (same result, GL depth range handled).
// UnityPerMaterial bytes 32..47 are used by no program (kept as padding for the original size).
Shader "NickPost/Injury" {
	Properties {
		_TriplanarScale ("Triplanar Scale", Float) = 1
		[HDR] _Color ("Color", Vector) = (1,0,0,1)
		_Texture ("Texture", 2D) = "white" {}
		_Intensity ("Intensity", Range(0, 1)) = 1
		_TexStr ("TexStr", Float) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[ToggleUI] [HideInInspector] _AddPrecomputedVelocity ("Add Precomputed Velocity", Float) = 1
		[HideInInspector] _XRMotionVectorsPass ("_XRMotionVectorsPass", Float) = 1
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Color;
			float _TriplanarScale;
			float _TexStr;
			float _Intensity;
			float _InjuryPad28;   // unused
			float4 _InjuryPad32;  // unused
		CBUFFER_END

		TEXTURE2D(_Texture); SAMPLER(sampler_Texture);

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
				float3 scenePos = PSFSceneWorldPos(screenUV);
				float3 toCam = _WorldSpaceCameraPos.xyz - scenePos;
				float dist = sqrt(dot(toCam, toCam) + 1.0);   // the original keeps w = 1 in the length
				// planar UV picked by the world POSITION (the graph feeds position into the triplanar normal)
				float2 planarUV = PSFPlanarUV(scenePos * _TriplanarScale, scenePos);
				float surface = smoothstep(15.0, 1.0, SAMPLE_TEXTURE2D(_Texture, sampler_Texture, planarUV).r * _TexStr + dist);
				float2 uv = input.uv0.xy;
				float aspect = _ScaledScreenParams.x / _ScaledScreenParams.y;
				float vignette = saturate(length(uv - 0.5) * 1.5
				+ SAMPLE_TEXTURE2D(_Texture, sampler_Texture, uv * float2(aspect, 1.0)).r * 0.3);
				return half4(_Color.rgb, max(surface, vignette) * _Intensity);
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
