// GD/FogSurface: translated from PEAK's D3D11 programs (Shader Graph Unlit,
// transparent, double sided). Soft fog surface: three noise taps, depth fade
// against the scene, fresnel per face, glow at the intersection.
Shader "GD/FogSurface" {
	Properties {
		_SurfaceDepth ("Surface Depth", Float) = 10
		_EdgeGlow ("Edge Glow", Float) = 10
		_NoiseTexture ("Noise Texture", 2D) = "white" {}
		_Tex1Scale ("Tex1 Scale", Float) = 0
		_Tex2Scale ("Tex2 Scale", Float) = 0
		_TexSpeed ("Tex Speed", Float) = 0
		_Color ("Color", Vector) = (0,0,0,0)
		[RemapSliders] _FinalSmoothstep ("Final Smoothstep", Vector) = (0,1,0,0)
		[RemapSliders] _GlowSmoothstep ("Glow Smoothstep", Vector) = (0,1,0,0)
		_Opacity ("Opacity", Range(0, 1)) = 0
		_DistortionAmount ("Distortion Amount", Float) = 0.1
		[HDR] _GlowColor ("Glow Color", Vector) = (0,0,0,0)
		[Toggle] _UseHeightFogFade ("UseHeightFogFade", Float) = 0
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
			float4 _GlowColor;
			float2 _GlowSmoothstep;
			float2 _FinalSmoothstep;
			float _SurfaceDepth;
			float _TexSpeed;
			float _Tex1Scale;
			float _DistortionAmount;
			float _Tex2Scale;
			float _EdgeGlow;
			float _Opacity;
			float _UseHeightFogFade;
			float4 _NoiseTexture_TexelSize; // the original buffer is 96 bytes; the last 16 are unread (texel size, Shader Graph adds it)
		CBUFFER_END

		TEXTURE2D(_NoiseTexture); SAMPLER(sampler_NoiseTexture);

		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float3 uvEye : TEXCOORD2; // xy = uv0, z = eye depth (-view z)
				UNITY_VERTEX_OUTPUT_STEREO
			};

			Varyings vert(Attributes input) {
				Varyings output = (Varyings)0;
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
				float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
				output.positionCS = TransformWorldToHClip(positionWS);
				output.positionWS = positionWS;
				output.normalWS = TransformObjectToWorldNormal(input.normalOS);
				output.uvEye = float3(input.uv0.xy, -TransformWorldToView(positionWS).z);
				return output;
			}

			half4 frag(Varyings input, bool isFrontFace : SV_IsFrontFace) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float3 positionWS = input.positionWS;

				// fresnel, flipped on front faces
				float3 normalWS = normalize(input.normalWS);
				float3 viewDirWS = GetWorldSpaceNormalizeViewDir(positionWS);
				float f = 1.0 - dot(normalWS, viewDirWS);
				float fresnel = saturate(f * f * f * f * f);
				fresnel = isFrontFace ? 1.0 - fresnel : fresnel;

				// noise: a large tap distorts the first scrolling tap, which distorts the second
				float big = SAMPLE_TEXTURE2D(_NoiseTexture, sampler_NoiseTexture, positionWS.xz * 0.01).r;
				float scroll = _TimeParameters.x * _TexSpeed;
				float n1 = SAMPLE_TEXTURE2D(_NoiseTexture, sampler_NoiseTexture, (big + (positionWS.xz + scroll)) * _Tex1Scale).r;
				float2 uv2 = (positionWS.xz - scroll) * _Tex2Scale + n1 * _DistortionAmount;
				float n2 = SAMPLE_TEXTURE2D(_NoiseTexture, sampler_NoiseTexture, uv2).r;
				float noise = max(n2, n1);

				// depth difference to the scene behind
				float2 screenUV = PeakScreenUV(input.positionCS);
				float depthDiff = PeakSceneEyeDepth(screenUV) - PeakFragmentEyeDepth(input.positionCS);
				float surfaceFade = min(abs(depthDiff / _SurfaceDepth), 1.0);
				float edge = min(abs(depthDiff / _EdgeGlow), 1.0);

				float2 centered = input.uvEye.xy - 0.5;
				float radial = 1.0 - min(length(centered) * 3.0, 1.0);
				float value = noise * surfaceFade * radial;

				// fade out right in front of the near plane
				float nearFade = saturate((input.uvEye.z - _ProjectionParams.y) * 0.333333);
				value *= nearFade;

				float alphaShape = PeakSmoothstep(_FinalSmoothstep, value);
				float glow = PeakSmoothstep(_GlowSmoothstep, value - edge + 1.0);

				float alpha = fresnel * alphaShape * _Opacity;
				alpha *= (_UseHeightFogFade != 0.0) ? HeightFogAmount : 1.0;

				float lightMax = max(max(_MainLightColor.x, _MainLightColor.y), _MainLightColor.z) + 1e-7;
				float3 color = (_MainLightColor.xyz / lightMax) * 0.5 + _Color.xyz;
				color = glow * _GlowColor.xyz + color;
				return half4(color, alpha);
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
			Cull Off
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
			Cull Off

			HLSLPROGRAM
			#pragma vertex PeakEnvDDepthVert
			#pragma fragment PeakEnvDDepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
