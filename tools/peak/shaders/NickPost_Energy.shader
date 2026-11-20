// NickPost/Energy: translated from PEAK's D3D11 programs (Shader Graph Unlit, transparent).
// Radial speed lines (polar UV into _SpeedLines) over an edge vignette. Drawn on a quad just in front of the camera (built-in Quad + CameraQuad.cs); ScreenVFX.cs tweens _Intensity.
// UnityPerMaterial bytes 80..95 are used by no program (kept as padding for the original size).
Shader "NickPost/Energy" {
	Properties {
		_Edge ("Edge", Float) = 4.34
		[HDR] _Color ("Color", Vector) = (1,0,0,1)
		[HDR] _LineColor ("LineColor", Vector) = (1,0,0,1)
		_EdgeAdd ("EdgeAdd", Float) = 0
		_Intensity ("Intensity", Range(0, 1)) = 1
		_SpeedLines ("SpeedLines", 2D) = "white" {}
		_LengthScale ("LengthScale", Float) = 0
		_RadialScale ("RadialScale", Float) = 0
		_Step ("Step", Float) = 0
		_ScrollSpeed ("ScrollSpeed", Float) = 5
		_EdgeFadeRemap ("EdgeFadeRemap", Vector) = (0,0,0,0)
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
			float4 _Color;
			float4 _LineColor;
			float4 _EdgeFadeRemap;
			float _Step;
			float _Edge;
			float _EdgeAdd;
			float _RadialScale;
			float _LengthScale;
			float _ScrollSpeed;
			float _Intensity;
			float _EnergyPad76;   // unused
			float4 _EnergyPad80;  // unused
		CBUFFER_END

		TEXTURE2D(_SpeedLines); SAMPLER(sampler_SpeedLines);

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
				float2 p = input.uv0.xy - 0.5;
				float len = length(p);
				float2 polar = float2(atan2(p.x, p.y) * _LengthScale * 0.159236, 2.0 * len * _RadialScale);
				float3 lines = SAMPLE_TEXTURE2D(_SpeedLines, sampler_SpeedLines, polar + float2(0.0, _TimeParameters.x * _ScrollSpeed)).rgb;
				float edge = len * _Edge;
				float e = saturate(edge + _EdgeAdd);
				lines = step(_Step - e + 1.0, lines * e);
				// Remap node: (edge - in.x) * (out.y - out.x) / (in.y - in.x) + out.x, clamped at 0
				float4 R = _EdgeFadeRemap;
				float fade = max((edge - R.x) * (R.w - R.z) / (R.y - R.x) + R.z, 0.0);
				float alpha = (fade * lines.r + edge) * _Intensity;
				return half4(lerp(_Color.rgb, _LineColor.rgb, lines), alpha);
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
