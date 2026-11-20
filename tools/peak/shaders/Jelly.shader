// "Jelly" (Shader Graph Unlit, transparent), translated from PEAK's D3D11 programs for URP / WebGL 2.
// _Color -> _Color2 over _Remap of _Texture.r, _Texture2Color where _Texture2 (uv1 * _Texture2Scale)
// is dark, laid over the refracted opaque scene (view-space normal * _Texture.r * _Zoom) by depth fade
// * colour alpha, tinted by vertex colour (_VertexColor), plus PEAK's main-light glint, then PEAK's
// fog (no sun glow). Alpha = FogSphere mask * soft intersection edge (vertex green), clipped at 0.001.
// _INVERT_TEX_2_ON had no compiled variant in the game: its effect (1 - _Texture2) is inferred.
// The original lights no additional lights (none in its Forward+ variant either), so the
// _ADDITIONAL_LIGHT_SHADOWS keyword is left out, as are _FORWARD_PLUS / _DBUFFER_MRT3 /
// LOD_FADE_CROSSFADE / DOTS. _Outline is never read; its cbuffer slot is a guess.
Shader "Jelly" {
	Properties {
		_Zoom ("Zoom", Float) = 0
		_Metalic ("Metalic", Range(0, 1)) = 0
		_Outline ("Outline", Float) = 1
		_Texture2Scale ("Texture2Scale", Float) = 0
		[Toggle( _INVERT_TEX_2_ON )] _INVERT_TEX_2 ("INVERT_TEX_2", Float) = 0
		_VertexColor ("VertexColor", Range(0, 1)) = 0
		_Texture2Color ("Texture2Color", Vector) = (0,0,0,0)
		_Texture2 ("Texture2", 2D) = "white" {}
		_Texture ("Texture", 2D) = "white" {}
		[RemapSliders] _Remap ("Remap", Vector) = (0,1,0,0)
		_Color ("Color", Vector) = (0,0,0,0)
		_Color2 ("Color2", Vector) = (0,0,0,0)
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

		CBUFFER_START(UnityPerMaterial)
			float4 _Texture2Color;
			float4 _Color;
			float4 _Color2;
			float2 _Remap;
			float _Zoom;
			float _Texture2Scale;
			float _VertexColor;
			float _Outline;            // @68 (guessed slot: never read by any pass)
			float _Metalic;
			float _JellyUnused76;      // @76, never read
			float4 _JellyUnused80;     // @80, never read (the original block is 96 bytes)
		CBUFFER_END

		TEXTURE2D(_Texture); SAMPLER(sampler_Texture);
		TEXTURE2D(_Texture2); SAMPLER(sampler_Texture2);

		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"

		// min(|scene eye depth - fragment eye depth| * 2, 1): 0 where the jelly touches what is behind it
		float JellyDepthFade(float4 positionCS)
		{
			float2 uv = GetNormalizedScreenSpaceUV(positionCS.xy);
			float d = PeakSceneEyeDepth(uv) - LinearEyeDepth(positionCS.z, _ZBufferParams);
			return min(abs(d * 2.0), 1.0);
		}

		// FogSphere mask * soft edge (vertex green thins the jelly out near intersections)
		float JellyAlpha(float4 positionCS, float3 positionWS, float4 color, float depthFade)
		{
			return PeakFogSphere(positionWS) * saturate(depthFade * 5.0 - color.g + 1.0);
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#pragma shader_feature_local_fragment _ _INVERT_TEX_2_ON
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareOpaqueTexture.hlsl"
			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float2 uv0 : TEXCOORD0;
				float2 uv1 : TEXCOORD1;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float2 uv0 : TEXCOORD2;
				float2 uv1 : TEXCOORD3;
				float4 color : TEXCOORD4;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = v.uv0;
				o.uv1 = v.uv1;
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				float3 positionWS = i.positionWS;
				float3 N = normalize(i.normalWS);
				float depthFade = JellyDepthFade(i.positionCS);
				float alpha = JellyAlpha(i.positionCS, positionWS, i.color, depthFade);
				PeakAlphaClip(alpha, 0.001);

				// colour: _Color -> _Color2 over _Remap of _Texture.r, then _Texture2Color where _Texture2 is dark
				float tex = SAMPLE_TEXTURE2D(_Texture, sampler_Texture, i.uv0).r;
				float tex2 = SAMPLE_TEXTURE2D(_Texture2, sampler_Texture2, i.uv1 * _Texture2Scale).r;
			#if defined(_INVERT_TEX_2_ON)
				tex2 = 1.0 - tex2; // no compiled variant had this keyword: inferred from its name
			#endif
				float4 col = lerp(_Color, _Color2, smoothstep(_Remap.x, _Remap.y, tex));
				float3 surface = lerp(_Texture2Color.rgb, col.rgb, tex2);

				// refraction: the opaque scene behind, pushed by the view-space normal * _Texture.r * _Zoom
				float2 screenUV = GetNormalizedScreenSpaceUV(i.positionCS.xy);
				float2 viewN = mul((float3x3)UNITY_MATRIX_V, N).xy;
				float3 scene = SampleSceneColor(screenUV + viewN * (tex * _Zoom));
				surface = lerp(scene, surface, depthFade * col.a);

				// PEAK's main-light glint only (no diffuse term); smoothness = _Texture.r / 2
				float k = saturate(1.0 - tex);
				float s = 1.0 - ((1.0 - k) * 0.5 + k);
				float edge = (1.0 - s * s) * 1.9999 - 1.0;
				PeakMainLight light = PeakGetMainLight(positionWS);
				float3 V = PeakViewDirWS(positionWS);
				float NdotL = dot(light.direction, N);
				float RdotV = dot(normalize(reflect(light.direction, N)), V);
				float spec = PeakSmooth01(saturate((-RdotV - edge) / (1.0 - edge)))
					* ((1.0 / (1.0 - edge)) * 0.01 + 0.005)
					* PeakSmooth01(saturate((NdotL - 0.1) * 3.333333)) * 10.0;
				float3 specColor = spec * light.hue * light.intensity * light.atten
					* (_Metalic + 1.0) * (1.0 - max(s, _Metalic));

				float3 color = surface * lerp(1.0, i.color.rgb, _VertexColor) + specColor;

				float4 lv = PeakSampleLightVolume(positionWS + N * 2.0);
				PeakFogResult fog = PeakFog(positionWS, N, V, lv, false);
				color = lerp(color, fog.color, fog.amount);
				return half4(color, alpha);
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
			#define PEAK_UIH_SHADOW
			#include "Assets/MCWeb/Shaders/PeakUiH.hlsl"
			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 color : TEXCOORD2;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.positionCS = PeakShadowPositionCS(o.positionWS, o.normalWS);
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				PeakAlphaClip(JellyAlpha(i.positionCS, i.positionWS, i.color, JellyDepthFade(i.positionCS)), 0.001);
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
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 color : TEXCOORD2;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				PeakAlphaClip(JellyAlpha(i.positionCS, i.positionWS, i.color, JellyDepthFade(i.positionCS)), 0.001);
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
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 color : TEXCOORD2;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				clip(JellyAlpha(i.positionCS, i.positionWS, i.color, JellyDepthFade(i.positionCS)) - 0.001);
				return half4(normalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
