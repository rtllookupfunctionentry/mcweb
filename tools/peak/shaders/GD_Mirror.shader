// GD/Mirror: translated from PEAK's D3D11 programs (Amplify URP Unlit, opaque).
// The compiled program does not read _ReflectionTex (MirrorReflection.cs sets
// it as a global); it shows _MainTex with a skewed uv, blended towards PEAK's
// sky gradient (SkyBottomColor / SkyMidColor / SkyTopColor from
// DayNightManager) by a smoothstepped mask from _TextureSample0.
Shader "GD/Mirror" {
	Properties {
		[HideInInspector] _AlphaCutoff ("Alpha Cutoff ", Range(0, 1)) = 0.5
		[HideInInspector] _EmissionColor ("Emission Color", Vector) = (1,1,1,1)
		_TextureSample0 ("Texture Sample 0", 2D) = "white" {}
		_MainTex ("MainTex", 2D) = "white" {}
		_TextureAmount ("Texture Amount", Range(0, 1)) = 0
		[RemapSliders] _TextureSmoothstep ("Texture Smoothstep", Vector) = (0,1,0,0)
		[Toggle] _FlipTexture ("Flip Texture", Float) = 0
		_Float3 ("Float 3", Float) = 0
		[HideInInspector] _texcoord ("", 2D) = "white" {}
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[ToggleOff] [HideInInspector] _ReceiveShadows ("Receive Shadows", Float) = 1
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Opaque" "Queue"="Geometry" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _MainTex_ST;
			float4 _TextureSample0_ST;
			float2 _TextureSmoothstep;
			float _Float3;
			float _FlipTexture;
			float _TextureAmount;
		CBUFFER_END

		TEXTURE2D(_TextureSample0); SAMPLER(sampler_TextureSample0);
		TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);

		// PEAK sky gradient (DayNightManager)
		float4 SkyBottomColor;
		float4 SkyMidColor;
		float4 SkyTopColor;

		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes {
				float4 positionOS : POSITION;
				float4 uv0 : TEXCOORD0;
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float2 uv0 : TEXCOORD1;
				UNITY_VERTEX_OUTPUT_STEREO
			};

			Varyings vert(Attributes input) {
				Varyings output = (Varyings)0;
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
				float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
				output.positionCS = TransformWorldToHClip(positionWS);
				output.positionWS = positionWS;
				output.uv0 = input.uv0.xy;
				return output;
			}

			half4 frag(Varyings input) : SV_Target {
				// sky gradient by view direction height
				float3 viewDirWS = normalize((float3)GetWorldSpaceNormalizeViewDir(input.positionWS));
				float midBlend = saturate((-viewDirWS.y - 0.5) * 0.105263 + 1.0);
				float topBlend = saturate(-viewDirWS.y);
				float3 sky = lerp(SkyBottomColor.xyz, SkyMidColor.xyz, midBlend);
				sky = lerp(sky, SkyTopColor.xyz, topBlend);

				// mask
				float mask = SAMPLE_TEXTURE2D(_TextureSample0, sampler_TextureSample0, input.uv0 * _TextureSample0_ST.xy + _TextureSample0_ST.zw).r;
				mask = (_FlipTexture != 0.0) ? 1.0 - mask : mask;
				mask = smoothstep(_TextureSmoothstep.x, _TextureSmoothstep.y, mask) * _TextureAmount;

				// skewed main texture uv
				float2 uvMain = input.uv0 * _MainTex_ST.xy + _MainTex_ST.zw;
				float skew = (uvMain.y * 2.0 - 1.0) * (1.0 - uvMain.x);
				float2 uv = float2(uvMain.x, skew * _Float3 + uvMain.y) + mask * 0.01;
				float3 mainColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv).rgb;

				return half4(lerp(mainColor, sky, mask), 1.0);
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
