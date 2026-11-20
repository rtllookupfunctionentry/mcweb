// FogPlanePeak: translated from PEAK's D3D11 programs (Shader Graph Unlit,
// transparent). Sky-gradient coloured plane whose alpha is the depth
// difference to the scene behind over _DepthFade.
Shader "FogPlanePeak" {
	Properties {
		_DepthFade ("Depth Fade", Float) = 1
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
			float _DepthFade;
		CBUFFER_END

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

			// PEAK sky colours (DayNightManager)
			float4 SkyTopColor;
			float4 SkyMidColor;
			float4 SkyBottomColor;

			half4 frag(PeakEnvDForwardVaryings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);

				// sky gradient by the view ray's height
				float3 viewDirWS = normalize(GetWorldSpaceNormalizeViewDir(input.positionWS));
				float rayY = -viewDirWS.y;
				float lowBlend = saturate((rayY - 0.5) * 0.105263 + 1.0);
				float topBlend = saturate(rayY);
				float3 color = lerp(SkyBottomColor.xyz, SkyMidColor.xyz, lowBlend);
				color = lerp(color, SkyTopColor.xyz, topBlend);

				// depth fade against the scene
				float2 screenUV = PeakScreenUV(input.positionCS);
				float depthDiff = PeakSceneEyeDepth(screenUV) - PeakFragmentEyeDepth(input.positionCS);
				float alpha = min(abs(depthDiff / _DepthFade), 1.0);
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
