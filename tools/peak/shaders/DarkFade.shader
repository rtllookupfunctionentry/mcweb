// DarkFade: translated from PEAK's D3D11 programs (Shader Graph Unlit, transparent, alpha clip 0.01 with
// alpha to mask). Drawn as a box mesh (Cull Front, ZTest Always): the opaque scene position behind each
// pixel is moved into the box's object space; inside the unit box it darkens to black, fading in along +Z.
// The original rebuilds the world position from depth with unity_CameraInvProjection / unity_CameraToWorld;
// this uses URP's ComputeWorldSpacePosition. UnityPerMaterial is empty in the original.
Shader "DarkFade" {
	Properties {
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
		#include "Assets/MCWeb/Shaders/PeakScreenF.hlsl"

		float DarkFadeAlpha(float4 positionCS)
		{
			float3 scenePos = PSFSceneWorldPos(PSFScreenUV(positionCS));
			float3 p = mul(GetWorldToObjectMatrix(), float4(scenePos, 1.0)).xyz;
			float3 inside = smoothstep(0.51, 0.5, abs(p));
			float box = min(min(inside.x, inside.y), inside.z);
			return box * smoothstep(-0.5, 0.5, p.z);
		}

		// Shader Graph alpha clip (cutoff 0.01) with alpha to coverage sharpening.
		void DarkFadeClipA2C(float alpha)
		{
			float dAlpha = abs(ddx(alpha)) + abs(ddy(alpha));
			float clipped = alpha - 0.01;
			float sharpened = saturate((clipped - 0.5 * dAlpha) / max(dAlpha, 0.0001) + 1.0) - 0.0001;
			clip((_AlphaToMaskAvailable != 0.0) ? sharpened : clipped);
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest Always
			Cull Front

			HLSLPROGRAM
			#pragma vertex PSFVert
			#pragma fragment frag

			half4 frag(PSFVaryings input) : SV_Target {
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float alpha = DarkFadeAlpha(input.positionCS);
				DarkFadeClipA2C(alpha);
				return half4(0.0, 0.0, 0.0, alpha);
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
			#pragma vertex PSFShadowVert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW

			half4 frag(PSFVaryings input) : SV_Target {
				DarkFadeClipA2C(DarkFadeAlpha(input.positionCS));
				return 0;
			}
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
			#pragma vertex PSFVert
			#pragma fragment frag

			half4 frag(PSFVaryings input) : SV_Target {
				DarkFadeClipA2C(DarkFadeAlpha(input.positionCS));
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			ZWrite On
			ZTest LEqual
			Cull Front

			HLSLPROGRAM
			#pragma vertex PSFVert
			#pragma fragment frag

			half4 frag(PSFVaryings input) : SV_Target {
				// plain clip here (no alpha to coverage in this program)
				clip(DarkFadeAlpha(input.positionCS) - 0.01);
				return half4(normalize(input.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
