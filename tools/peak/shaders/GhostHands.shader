// "GhostHands" (Shader Graph Unlit, additive), translated from PEAK's D3D11 programs for
// URP / WebGL 2. Vertex wobble (all passes) and a fresnel glow: lerp(_FresnelRemap.x, .y,
// (1-N.V)^1.33) * vertex green^3 * vertex alpha * _Color.
Shader "GhostHands" {
	Properties {
		[RemapSliders] _FresnelRemap ("Fresnel Remap", Vector) = (0,1,0,0)
		[HDR] _Color ("Color", Vector) = (0,0,0,0)
		_Vector0 ("Vector 0", Vector) = (0,0,0,0)
		_Vector1 ("Vector 0", Vector) = (0,0,0,0)
		_NoiseSample ("Noise Sample", 2D) = "white" {}
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[ToggleUI] [HideInInspector] _ReceiveShadows ("Receive Shadows", Float) = 1
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Color;
			float3 _Vector1;
			float3 _Vector0;
			float2 _FresnelRemap;
		CBUFFER_END

		TEXTURE2D(_NoiseSample); SAMPLER(sampler_NoiseSample);

		// Shader Graph Rotate About Axis (radians)
		float3 SgRotateAboutAxisRadians(float3 v, float3 axis, float rotation)
		{
			float s = sin(rotation);
			float c = cos(rotation);
			float oc = 1.0 - c;
			axis = normalize(axis);
			float3x3 m = float3x3(
				oc * axis.x * axis.x + c,          oc * axis.x * axis.y - axis.z * s, oc * axis.z * axis.x + axis.y * s,
				oc * axis.x * axis.y + axis.z * s, oc * axis.y * axis.y + c,          oc * axis.y * axis.z - axis.x * s,
				oc * axis.z * axis.x - axis.y * s, oc * axis.y * axis.z + axis.x * s, oc * axis.z * axis.z + c);
			return mul(m, v);
		}

		// Wobble: world-xz noise pushes x/z by 0.2, and _Vector0 rotated about the world-space
		// _Vector1 axis by (vertex alpha * pi) is added, scaled by (1 - vertex red).
		float3 SgVertexOS(float3 positionOS, float3 normalOS, float4 color)
		{
			float3 positionWS = TransformObjectToWorld(positionOS);
			float n = SAMPLE_TEXTURE2D_LOD(_NoiseSample, sampler_NoiseSample, positionWS.xz * 0.1 + _TimeParameters.x * 0.01, 0).r * 2.0 - 1.0;
			float3 axis = TransformObjectToWorldDir(_Vector1);
			float3 rotated = SgRotateAboutAxisRadians(_Vector0, axis, color.a * PI);
			return positionOS + rotated * (1.0 - color.r) + n * float3(0.2, 0.0, 0.2);
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend One One, One OneMinusSrcAlpha
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 color : COLOR; };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float4 color : COLOR; };

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionWS = TransformObjectToWorld(SgVertexOS(v.positionOS.xyz, v.normalOS, v.color));
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				float3 N = normalize(i.normalWS);
				float3 V = GetWorldSpaceNormalizeViewDir(i.positionWS);
				float f = min(pow(1.0 - dot(N, V), 1.33), 1.0);
				f = lerp(_FresnelRemap.x, _FresnelRemap.y, f) * (i.color.g * i.color.g * i.color.g) * i.color.a;
				return half4(f * _Color.rgb, 1.0);
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode"="ShadowCaster" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
			#define PEAK_UIH_SHADOW
			#include "Assets/MCWeb/Shaders/PeakUiH.hlsl"

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 normalWS : TEXCOORD0;
				float4 uv0 : TEXCOORD1;
				float4 color : COLOR;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				float3 positionWS = TransformObjectToWorld(SgVertexOS(v.positionOS.xyz, v.normalOS, v.color));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.positionCS = PeakShadowPositionCS(positionWS, o.normalWS);
				o.uv0 = v.uv0;
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode"="DepthOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 normalWS : TEXCOORD0;
				float4 uv0 : TEXCOORD1;
				float4 color : COLOR;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionCS = TransformObjectToHClip(SgVertexOS(v.positionOS.xyz, v.normalOS, v.color));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = v.uv0;
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 normalWS : TEXCOORD0;
				float4 uv0 : TEXCOORD1;
				float4 color : COLOR;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionCS = TransformObjectToHClip(SgVertexOS(v.positionOS.xyz, v.normalOS, v.color));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = v.uv0;
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				return half4(normalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
