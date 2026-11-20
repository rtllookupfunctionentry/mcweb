Shader "W/Peak_Waterfall" {
	Properties {
		[HideInInspector] _Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
		_SSS ("SSS", Vector) = (0,0,0,0)
		_AmbientColor ("AmbientColor", Vector) = (0,0,0,0)
		[HDR] _WhiteWater ("WhiteWater", Vector) = (0,0,0,0)
		_WhiteWaterRange ("WhiteWaterRange", Vector) = (-1,1,0,0)
		_NormalTex ("NormalTex", 2D) = "white" {}
		_TimeScaleTwo ("TimeScaleTwo", Float) = 0
		_GrabPassTint ("GrabPassTint", Vector) = (0.4559748,0.906092,1,1)
		_NormalScale ("NormalScale", Float) = 1
		_TimeScale ("TimeScale", Float) = 0
		_Tiling ("Tiling", Vector) = (0,0,0,0)
		_WhiteWaterTiling ("WhiteWaterTiling", Vector) = (1,1,0,0)
		[HDR] _SpecColor ("SpecColor", Vector) = (0,0,0,0)
		_WhiteWaterTex ("WhiteWaterTex", 2D) = "white" {}
		_DepthFadeDist ("DepthFadeDist", Float) = 0
		_GrabPassNormalStrength ("GrabPassNormalStrength", Float) = 0
		_SpecularStep ("SpecularStep", Range(0, 1)) = 0.99
		_Vector0 ("Vector 0", Vector) = (1,1,0,0)
		_WhiteWaterStep ("WhiteWaterStep", Range(0, 1)) = 0.5
		_WorldPositionY ("WorldPositionY", Float) = 0
		_WorldPositionYFalloff ("WorldPositionYFalloff", Float) = 5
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
			float4 _WhiteWater;
			float4 _Tiling;
			float4 _SSS;
			float4 _SpecColor;
			float4 _AmbientColor;
			float3 _GrabPassTint;
			float2 _Vector0;
			float2 _WhiteWaterTiling;
			float2 _WhiteWaterRange;
			float _TimeScale;
			float _WhiteWaterStep;
			float _WorldPositionY;
			float _DepthFadeDist;
			float _SpecularStep;
			float _NormalScale;
			float _TimeScaleTwo;
			float _GrabPassNormalStrength;
			float _WorldPositionYFalloff;
			float _UnusedField156; // unnamed field at byte 156 in the original (never read)
			float _Cutoff;
		CBUFFER_END

		TEXTURE2D(_NormalTex); SAMPLER(sampler_NormalTex);
		TEXTURE2D(_WhiteWaterTex); SAMPLER(sampler_WhiteWaterTex);

		// every pass needs PeakFogSphere and the scene depth for its alpha
		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"

		// soft edge against the scene behind (absolute eye-depth difference / _DepthFadeDist, capped at 1)
		float WaterfallDepthFade(float4 positionCS)
		{
			float sceneDepth = PeakSceneEyeDepth(GetNormalizedScreenSpaceUV(positionCS.xy));
			return min(abs((sceneDepth - LinearEyeDepth(positionCS.z, _ZBufferParams)) / _DepthFadeDist), 1.0);
		}

		// alpha: depth fade * fade-in above _WorldPositionY, hidden inside the fog sphere
		float WaterfallAlpha(float4 positionCS, float3 positionWS)
		{
			float heightFade = saturate((positionWS.y - _WorldPositionY) * _WorldPositionYFalloff);
			return PeakFogSphere(positionWS) * (heightFade * WaterfallDepthFade(positionCS));
		}

		float3 WaterfallUnpackNormal(float2 uv)
		{
			float4 packed = SAMPLE_TEXTURE2D(_NormalTex, sampler_NormalTex, uv);
			packed.x *= packed.w;
			float3 n;
			n.xy = packed.xy * 2.0 - 1.0;
			n.z = max(sqrt(1.0 - min(dot(n.xy, n.xy), 1.0)), 0.0);
			return float3(n.xy * _NormalScale, lerp(1.0, n.z, saturate(_NormalScale)));
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForward" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite On
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#pragma multi_compile_instancing

			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareOpaqueTexture.hlsl"

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 tangentOS : TANGENT;
				float4 uv0 : TEXCOORD0;
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 tangentWS : TEXCOORD2;
				float4 uv0 : TEXCOORD3;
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
				o.tangentWS = float4(TransformObjectToWorldDir(v.tangentOS.xyz), v.tangentOS.w * GetOddNegativeScale());
				o.uv0 = float4(v.uv0.xyz, 0);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				float3 positionWS = i.positionWS;
				float alpha = WaterfallAlpha(i.positionCS, positionWS);
				PeakAlphaClip(alpha, _Cutoff);

				float renorm = 1.0 / length(i.normalWS);
				float3 n = i.normalWS * renorm;
				float3 V = PeakViewDirWS(positionWS);
				float2 uv0 = i.uv0.xy;

				// two scrolling normal maps (speed divided by the object's scale, row 1 of the 3x3 as in the original)
				float invScale = 1.0 / length(UNITY_MATRIX_M[1].xyz);
				float t = _TimeParameters.x;
				float3 nA = WaterfallUnpackNormal(uv0 * _Tiling.zw + float2(0.0, t * _TimeScaleTwo * _Tiling.w * invScale));
				float3 nB = WaterfallUnpackNormal(uv0 * _Tiling.zw + float2(1.0, t * _TimeScale * _Tiling.w * invScale));
				float3 normalTS = normalize(float3(nA.xy * nB.z + nB.xy * nA.z, nA.z * nB.z));
				float3 T = i.tangentWS.xyz * renorm;
				float3 B = cross(i.normalWS, i.tangentWS.xyz) * i.tangentWS.w * renorm;
				float3 nWS = T * normalTS.x + B * normalTS.y + n * normalTS.z; // not renormalised in the original

				float3 ambient = SampleSH(nWS) * _AmbientColor.rgb;

				// white water: scrolling texture, stepped, thicker near the scene behind and the strip edges
				float k = t * _TimeScale * invScale;
				float2 uvWW = (uv0 * _Vector0 + float2(k * 0.01, k)) * _WhiteWaterTiling;
				float3 ww = SAMPLE_TEXTURE2D(_WhiteWaterTex, sampler_WhiteWaterTex, uvWW).rgb * _WhiteWater.rgb * (_WhiteWaterRange.y - _WhiteWaterRange.x);
				float e = (0.77 - abs(0.5 - frac(uv0.x))) * 1.298701;
				float edge = e * e * (3.0 - 2.0 * e);
				ww = ww / (WaterfallDepthFade(i.positionCS) * edge) + _WhiteWaterRange.x;
				float3 wwMask = step(_WhiteWaterStep, ww);

				PeakMainLight light = PeakGetMainLight(positionWS);
				float3 wwLit = saturate((light.atten * 0.5 + 0.5) * wwMask);

				// refraction through the opaque texture
				float2 grabUV = GetNormalizedScreenSpaceUV(i.positionCS.xy) + normalTS.xy * _GrabPassNormalStrength;
				float3 color = _GrabPassTint * SampleSceneColor(grabUV) + ambient * wwLit;

				float3 H = normalize(V + _MainLightPosition.xyz);
				float spec = step(_SpecularStep, saturate(dot(H, nWS)));
				color += spec * _SpecColor.rgb * light.hue * light.atten;
				color += light.atten * light.hue * wwLit;
				color += (light.atten * 0.8 + 0.2) * _SSS.rgb * light.hue;

				float4 lv = PeakSampleLightVolume(positionWS + n * 2.0);
				PeakFogResult fog = PeakFog(positionWS, n, V, lv, false);
				color = lerp(color, fog.color, fog.amount);
				return half4(color, alpha);
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode" = "ShadowCaster" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			#pragma multi_compile_instancing

			float3 _LightDirection;
			float3 _LightPosition;

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
				float3 normalWS = TransformObjectToWorldNormal(v.normalOS);
			#if defined(_CASTING_PUNCTUAL_LIGHT_SHADOW)
				float3 lightDirectionWS = normalize(_LightPosition - positionWS);
			#else
				float3 lightDirectionWS = _LightDirection;
			#endif
				o.positionCS = ApplyShadowClamping(TransformWorldToHClip(ApplyShadowBias(positionWS, normalWS, lightDirectionWS)));
				o.positionWS = positionWS;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				PeakAlphaClip(WaterfallAlpha(i.positionCS, i.positionWS), _Cutoff);
				return 0;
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

			struct Attributes { float4 positionOS : POSITION; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				PeakAlphaClip(WaterfallAlpha(i.positionCS, i.positionWS), _Cutoff);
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
			struct Varyings { float4 positionCS : SV_POSITION; float3 normalWS : TEXCOORD0; float3 positionWS : TEXCOORD1; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				clip(WaterfallAlpha(i.positionCS, i.positionWS) - _Cutoff);
				return half4(normalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
