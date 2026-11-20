// W/Peak_Transparent: translated from PEAK's D3D11 programs (Shader Graph, Unlit target with
// PEAK's own lighting and PEAK's sky-fog subgraph). Differences from the original:
//  - DBuffer decals (_DBUFFER_MRT3) left out, as are Forward+ / DOTS variants.
//  - Additional lights: the original loops the Forward+ light lists; here the same per-light
//    math runs over URP's per-object lights under _ADDITIONAL_LIGHTS.
//  - MotionVectors pass left out.
Shader "W/Peak_Transparent" {
	Properties {
		_SpecularPower ("Specular Power", Float) = 1
		_AddSpecular ("Add Specular", Float) = 0
		_NoShadowSpec ("No Shadow Spec", Float) = 0
		_Interactable ("_Interactable", Float) = 0
		[Toggle( _INTERACTABLE_ON )] _INTERACTABLE ("INTERACTABLE", Float) = 0
		_BaseMetallic ("Base Metallic", Range(0, 1)) = 0
		_BaseTexture ("Base Texture", 2D) = "white" {}
		_BaseTexAmount ("Base Tex Fade", Range(0, 1)) = 1
		[Header(MAIN SHADER)] [Header(.)] [HDR] _Tint ("Tint", Vector) = (1,1,1,1)
		_HueStr2 ("Cavity Map Hue Shift", Float) = 0
		_HueStr1 ("HueStr", Range(0, 1)) = 1
		_HueShifts1 ("HueShifts", Vector) = (0,0,0,0)
		[Header(BASE)] [Header(.)] [HDR] _BaseColor ("BaseColor", Vector) = (1,1,1,0)
		_BaseSmooth ("BaseSmooth", Range(0, 1)) = 0
		[Header(1)] [Header(.)] [HDR] _Color1 ("Color1", Vector) = (1,1,1,0)
		_Smooth1 ("Smooth1", Range(0, 1)) = 0
		[SingleLineTexture] _Texture1 ("Texture1", 2D) = "white" {}
		_UV1 ("UV1", Float) = 1
		[Toggle] _Flip1 ("Flip 1", Float) = 0
		[Toggle] _Mask1 ("Mask 1", Float) = 0
		[RemapSliders] _Remap1 ("Remap1", Vector) = (0,1,0,0)
		_MoveAmount1 ("MoveAmount1", Vector) = (0,0,0,0)
		[Header(2)] [Header(.)] [HDR] _Color21 ("Color2", Vector) = (1,1,1,0)
		_Smooth2 ("Smooth2", Range(0, 1)) = 0
		[SingleLineTexture] _Texture2 ("Texture2", 2D) = "white" {}
		_UV2 ("UV2", Float) = 1
		[Toggle] _Flip2 ("Flip 2", Float) = 0
		[RemapSliders] _Remap2 ("Remap2", Vector) = (0,1,0,0)
		_MoveAmount2 ("MoveAmount2", Vector) = (0,0,0,0)
		[Header(3)] [Header(.)] [HDR] _Color3 ("Color3", Vector) = (1,1,1,0)
		_Smooth3 ("Smooth3", Range(0, 1)) = 0
		[SingleLineTexture] _Texture3 ("Texture3", 2D) = "white" {}
		_UV3 ("UV3", Float) = 1
		[Toggle] _Flip3 ("Flip 3", Float) = 0
		[RemapSliders] _Remap3 ("Remap3", Vector) = (0,1,0,0)
		_MoveAmount3 ("MoveAmount3", Vector) = (0,0,0,0)
		_VertexColorAmount ("Vertex Color Amount", Range(0, 1)) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Transparent" "Queue" = "Transparent" "UniversalMaterialType" = "Unlit" }

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _BaseColor;
			float4 _BaseTexture_ST;
			float4 _Tint;
			float4 _Color1;
			float4 _Color3;
			float4 _Color21;
			float4 _HueShifts1;
			float2 _MoveAmount3;
			float2 _Remap3;
			float2 _MoveAmount2;
			float2 _Remap2;
			float2 _MoveAmount1;
			float2 _Remap1;
			float _Smooth3;
			float _Smooth2;
			float _NoShadowSpec;
			float _AddSpecular;
			float _Smooth1;
			float _BaseSmooth;
			float _BaseMetallic;
			float _SpecularPower;
			float _HueStr1;
			float _Flip3;
			float _UV3;
			float _VertexColorAmount;
			float _UV2;
			float _Flip2;
			float _Mask1;
			float _UV1;
			float _Flip1;
			float _BaseTexAmount;
			float _HueStr2;
			float _Interactable;
		CBUFFER_END

		TEXTURE2D(_BaseTexture); SAMPLER(sampler_BaseTexture);
		TEXTURE2D(_Texture1); SAMPLER(sampler_Texture1);
		TEXTURE2D(_Texture2); SAMPLER(sampler_Texture2);
		TEXTURE2D(_Texture3); SAMPLER(sampler_Texture3);

		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
		#include "Assets/MCWeb/Shaders/PeakSurfaceB.hlsl"
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile _ _ADDITIONAL_LIGHTS
			#pragma multi_compile_fragment _ _ADDITIONAL_LIGHT_SHADOWS
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#pragma shader_feature_local _INTERACTABLE_ON

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				float4 uv1 : TEXCOORD1;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 uv0 : TEXCOORD2;
				float4 uv1 : TEXCOORD3;
				float4 color : COLOR;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xyz, 0);
				o.uv1 = float4(v.uv1.xy, 0, 0);
				o.color = v.color;
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				float3 n = normalize(i.normalWS);
				float3 viewDir = GetWorldSpaceNormalizeViewDir(i.positionWS);
				float4 lv = PeakB_LightVolume(i.positionWS, n);
				PeakBFog fog = PeakB_Fog(i.positionWS, n, viewDir, lv, true, 0.0);

				// this graph's layers all read the second UV set
				float2 uv = i.uv1.xy;
				float m2 = PeakB_LayerMask(TEXTURE2D_ARGS(_Texture2, sampler_Texture2), uv, uv, uv,
					0, 0, _UV2, _MoveAmount2, _Flip2, _Remap2, _Color21.a);
				float m1 = PeakB_LayerMask(TEXTURE2D_ARGS(_Texture1, sampler_Texture1), uv, uv, uv,
					0, 0, _UV1, _MoveAmount1, _Flip1, _Remap1, _Color1.a);
				m2 = (_Mask1 != 0) ? m2 * m1 : m2;
				float m3 = PeakB_LayerMask(TEXTURE2D_ARGS(_Texture3, sampler_Texture3), uv, uv, uv,
					0, 0, _UV3, _MoveAmount3, _Flip3, _Remap3, _Color3.a);

				float smooth = lerp(_BaseSmooth, _Smooth1, m1);
				smooth = lerp(smooth, _Smooth2, m2);
				smooth = lerp(smooth, _Smooth3, m3);
				float rough = 1.0 - smooth;
				rough = clamp(rough * rough, 0.001, 1.0);

				float Dp;
				float3 light = PeakB_MainLight(i.positionWS, n, viewDir, rough, _BaseMetallic,
					_SpecularPower, _AddSpecular, _NoShadowSpec, Dp);
				light += PeakB_AdditionalLights(i.positionWS, n, smooth);
				light += lv.rgb;

				float hue = m1 * _HueShifts1.x + m2 * _HueShifts1.y + m3 * _HueShifts1.z
					+ PeakB_DarkFactor(lv.a) * _HueStr2;
				float4 baseTex = SAMPLE_TEXTURE2D(_BaseTexture, sampler_BaseTexture, i.uv0.xy * _BaseTexture_ST.xy + _BaseTexture_ST.zw);
				float3 col = lerp(_BaseColor.rgb, baseTex.rgb * _BaseColor.rgb, _BaseTexAmount);
				col = lerp(col, _Color1.rgb, m1);
				col = lerp(col, _Color21.rgb, m2);
				col = lerp(col, _Color3.rgb, m3);
				col *= _Tint.rgb;
				col = lerp(col, PeakB_Hue(col, hue), _HueStr1);

				float3 rgb = light * col;
				rgb *= lerp(1.0, i.color.rgb, _VertexColorAmount);
				rgb *= baseTex.rgb;
				rgb = lerp(rgb, fog.color, fog.amount);
			#if defined(_INTERACTABLE_ON)
				rgb += PeakB_InteractableGlow(i.positionCS, i.positionWS, n) * _Interactable * PeakB_InteractableColor;
			#endif
				return float4(rgb, baseTex.a * PeakB_FogSphereAlpha(i.positionWS));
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

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; };
			struct Varyings { float4 positionCS : SV_POSITION; };

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionCS = PeakB_ShadowPositionCS(TransformObjectToWorld(v.positionOS.xyz), TransformObjectToWorldDir(v.normalOS)); // the graph uses the object-to-world matrix for the normal here
				return o;
			}
			float4 frag(Varyings i) : SV_Target { return 0; }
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

			struct Attributes { float4 positionOS : POSITION; };
			struct Varyings { float4 positionCS : SV_POSITION; };

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				return o;
			}
			float4 frag(Varyings i) : SV_Target { return 0; }
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode" = "DepthNormalsOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; };
			struct Varyings { float4 positionCS : SV_POSITION; float3 normalWS : TEXCOORD0; };

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				return o;
			}
			float4 frag(Varyings i) : SV_Target { return float4(normalize(i.normalWS), 0); }
			ENDHLSL
		}
	}
	Fallback Off
}
