// "Flat" (Shader Graph Unlit, PEAK's own lighting), translated from PEAK's D3D11 programs for
// URP / WebGL 2. _Color hue/sat/value shifted by a planar-mapped mask _T (pixelated to 50/_TScale
// texels, colours quantised to 1/200), lit by the main light's GGX highlight (smoothness
// _T * _Smooth, shadowed, clamped to [0.1,1]) plus PEAK's light volume, then faded to
// unity_FogColor over the first 100 m (none past 1000 m).
// Additional lights: the original lit them only in its Forward+ loop (PEAK's per-light math with
// smoothness 0); here the same math runs over URP's plain Forward lights (_ADDITIONAL_LIGHTS).
// _FORWARD_PLUS / _DBUFFER_MRT3 / LOD_FADE_CROSSFADE / DOTS are left out.
Shader "Flat" {
	Properties {
		_Color ("Color", Vector) = (0,0,0,0)
		[Header(__________________________)] [Header(HSV Edits)] _H ("H", Range(-5, 5)) = 0
		_V ("V", Range(0, 4)) = 1
		_S ("S", Range(0, 2)) = 1
		_TriplanarScale ("Triplanar Scale", Float) = 1
		_Smooth ("Smooth", Range(0, 1)) = 1
		_TScale ("TScale", Float) = 0
		_T ("T", 2D) = "white" {}
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Opaque" "Queue"="Geometry" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Color;
			float _H;
			float _TriplanarScale;
			float _TScale;
			float _S;
			float _V;
			float _Smooth;
		CBUFFER_END

		TEXTURE2D(_T); SAMPLER(sampler_T);
		float3 SgVertexOS(float3 positionOS, float3 normalOS, float4 color) { return positionOS; }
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
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile _ _ADDITIONAL_LIGHTS
			#pragma multi_compile_fragment _ _ADDITIONAL_LIGHT_SHADOWS
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#define PEAK_NO_FOG
			#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; };

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				float3 positionWS = i.positionWS;
				float3 N = normalize(i.normalWS);
				float3 V = PeakViewDirWS(positionWS);
				float atten = clamp(PeakGetMainLight(positionWS).atten, 0.1, 1.0);

				// planar mask, pixelated
				float2 uv = PeakPlanarUV(positionWS, N, _TriplanarScale) * _TScale;
				float texels = 50.0 / _TScale;
				uv = round(uv * texels) / texels;
				float t = SAMPLE_TEXTURE2D(_T, sampler_T, uv).r;

				// GGX D with the unnormalised light vector (as the graph)
				float D = PeakSpecularD(N, _MainLightPosition.xyz, V, t * _Smooth);
				float3 lightVolume = PeakSampleLightVolume(positionWS + N * 2.0).rgb;
				float3 lighting = D * atten * _MainLightColor.rgb + lightVolume + PeakAdditionalLights(positionWS, N, 0.0);

				// RGB -> HSV of _Color, shift by the mask, back to RGB
				float4 K = float4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
				float4 P = lerp(float4(_Color.bg, K.wz), float4(_Color.gb, K.xy), step(_Color.b, _Color.g));
				float4 Q = lerp(float4(P.xyw, _Color.r), float4(_Color.r, P.yzx), step(P.x, _Color.r));
				float Dc = Q.x - min(Q.w, Q.y);
				float E = 1e-10;
				float hue = abs(Q.z + (Q.w - Q.y) / (6.0 * Dc + E)) + _H * t;
				float sat = Dc / (Q.x + E) * lerp(1.0, _S, t);
				float val = Q.x * lerp(1.0, _V, t);
				float3 rgb = val * lerp(1.0, saturate(abs(frac(hue + float3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0), sat);
				rgb = round(rgb * 200.0) * 0.005;

				float3 color = lighting * rgb;
				float dist = length(positionWS - _WorldSpaceCameraPos.xyz);
				float fog = min(smoothstep(0.0, 1.0, min(dist * 0.01, 1.0)), (dist <= 1000.0) ? 1.0 : 0.0);
				return half4(lerp(color, unity_FogColor.rgb, fog), 1.0);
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
