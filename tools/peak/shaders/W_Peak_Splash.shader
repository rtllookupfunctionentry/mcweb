Shader "W/Peak_Splash" {
	Properties {
		[HideInInspector] _Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
		[HDR] _WhiteWater ("WhiteWater", Vector) = (0,0,0,0)
		_TimeScale ("TimeScale", Float) = 0
		_Tiling ("Tiling", Vector) = (0,0,0,0)
		_WhiteWaterTex ("WhiteWaterTex", 2D) = "white" {}
		_DepthFadeDist ("DepthFadeDist", Float) = 0
		_Clip ("Clip", Float) = 0.5
		[HDR] _SplashColor ("SplashColor", Vector) = (0,0,0,1)
		_Ambient ("Ambient", Vector) = (0,0,0,0)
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
		Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Transparent" "Queue" = "Transparent" "UniversalMaterialType" = "Unlit" "AlwaysRenderMotionVectors" = "False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Tiling;
			float4 _WhiteWater;
			float4 _Ambient;
			float3 _SplashColor;
			float _Clip;
			float _TimeScale;
			float _DepthFadeDist;
			float _UnusedField72; // unnamed field at byte 72 in the original (never read)
			float _Cutoff;
		CBUFFER_END

		TEXTURE2D(_WhiteWaterTex); SAMPLER(sampler_WhiteWaterTex);
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForward" }
			Blend One One, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#pragma multi_compile_instancing

			#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 tangentOS : TANGENT;
				float4 color : COLOR;
				float3 uv0 : TEXCOORD0;
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 color : COLOR;
				float4 uv0 : TEXCOORD3; // xyz = uv0, w = eye depth
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.color = v.color;
				o.uv0 = float4(v.uv0, -TransformWorldToView(o.positionWS).z);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				PeakAlphaClip(1.0, _Cutoff);

				float3 positionWS = i.positionWS;
				float3 n = SafeNormalize(i.normalWS);
				float3 V = PeakViewDirWS(positionWS);

				// white water scrolls with time, slowed down by the object's scale (row 1 of the 3x3, as in the original)
				float scroll = _TimeParameters.x * _TimeScale / length(UNITY_MATRIX_M[1].xyz);
				float3 wwTex = SAMPLE_TEXTURE2D(_WhiteWaterTex, sampler_WhiteWaterTex, i.uv0.xy * _Tiling.xy + scroll).rgb;
				float3 ww = wwTex * _WhiteWater.rgb;

				PeakMainLight light = PeakGetMainLightNoShadow();
				float3 splash = ww * _Ambient.rgb + _SplashColor * (ww * light.hue * light.atten);

				float4 lv = PeakSampleLightVolume(positionWS + n * 2.0);
				PeakFogResult fog = PeakFog(positionWS, n, V, lv, true);
				float3 color = lerp(splash, fog.color, fog.amount);

				// soft intersection with the scene, faded out close to the camera, then a hard clip at _Clip
				float2 screenUV = GetNormalizedScreenSpaceUV(i.positionCS.xy);
				float depthDiff = PeakSceneEyeDepth(screenUV) - LinearEyeDepth(i.positionCS.z, _ZBufferParams);
				float edge = wwTex.r + i.color.r;
				float fade = saturate(depthDiff / _DepthFadeDist) * edge * edge;
				fade = saturate(fade * (1.0 - (i.uv0.w - _ProjectionParams.y - 50.0) * 0.005));
				float visible = (fade >= _Clip) ? 1.0 : 0.0;

				color *= (1.0 - fog.amount) * PeakFogSphere(positionWS) * visible;
				return half4(color, 1.0);
			}
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode" = "DepthOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_instancing
			#define PEAK_NO_FOG
			#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"

			struct Attributes { float4 positionOS : POSITION; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				PeakAlphaClip(1.0, _Cutoff);
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode" = "DepthNormals" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_instancing

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 normalWS : TEXCOORD0; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				clip(1.0 - _Cutoff);
				return half4(normalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
