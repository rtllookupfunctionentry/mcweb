Shader "W/Peak_Standard" {
	Properties {
		[Toggle] _UseAlpha ("UseAlpha", Float) = 0
		_SpecularPower ("Specular Power", Float) = 1
		_AddSpecular ("Add Specular", Float) = 0
		_NoShadowSpec ("No Shadow Spec", Float) = 0
		_Interactable ("_Interactable", Float) = 0
		[Toggle( _INTERACTABLE_ON )] _INTERACTABLE ("INTERACTABLE", Float) = 0
		_BaseMetallic ("Base Metallic", Range(0, 1)) = 0
		_ViewDirBlend ("View Dir Blend", Float) = 0
		[Toggle] _UseUV2 ("Use UV 2", Float) = 1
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
		[Toggle] _Triplanar1On ("Triplanar 1 On", Float) = 0
		[Toggle] _TopDown1On ("Top Down 1 On", Float) = 0
		_UV1 ("UV1", Float) = 1
		[Toggle] _Flip1 ("Flip 1", Float) = 0
		[Toggle] _Mask1 ("Mask 1", Float) = 0
		[RemapSliders] _Remap1 ("Remap1", Vector) = (0,1,0,0)
		_MoveAmount1 ("MoveAmount1", Vector) = (0,0,0,0)
		[Header(2)] [Header(.)] [HDR] _Color21 ("Color2", Vector) = (1,1,1,0)
		_Smooth2 ("Smooth2", Range(0, 1)) = 0
		[SingleLineTexture] _Texture2 ("Texture2", 2D) = "white" {}
		[Toggle] _Triplanar2On ("Triplanar 2 On", Float) = 0
		[Toggle] _TopDown2On ("Top Down 2 On", Float) = 0
		_UV2 ("UV2", Float) = 1
		[Toggle] _Flip2 ("Flip 2", Float) = 0
		[RemapSliders] _Remap2 ("Remap2", Vector) = (0,1,0,0)
		_MoveAmount2 ("MoveAmount2", Vector) = (0,0,0,0)
		[Header(3)] [Header(.)] [HDR] _Color3 ("Color3", Vector) = (1,1,1,0)
		_Smooth3 ("Smooth3", Range(0, 1)) = 0
		[SingleLineTexture] _Texture3 ("Texture3", 2D) = "white" {}
		[Toggle] _Triplanar3On ("Triplanar 3 On", Float) = 0
		[Toggle] _TopDown3On ("Top Down 3 On", Float) = 0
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
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry" "UniversalMaterialType" = "Unlit" "AlwaysRenderMotionVectors" = "False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _BaseColor;
			float4 _HueShifts1;
			float4 _Tint;
			float4 _Color21;
			float4 _Color3;
			float4 _BaseTexture_ST;
			float4 _Color1;
			float2 _MoveAmount3;
			float2 _Remap1;
			float2 _Remap3;
			float2 _MoveAmount2;
			float2 _MoveAmount1;
			float2 _Remap2;
			float _HueStr2;
			float _HueStr1;
			float _BaseSmooth;
			float _Smooth2;
			float _BaseTexAmount;
			float _Smooth3;
			float _SpecularPower;
			float _NoShadowSpec;
			float _AddSpecular;
			float _BaseMetallic;
			float _VertexColorAmount;
			float _Smooth1;
			float _Flip1;
			float _TopDown3On;
			float _Triplanar3On;
			float _Flip3;
			float _Interactable;
			float _UV2;
			float _Triplanar2On;
			float _TopDown2On;
			float _Flip2;
			float _Mask1;
			float _UV1;
			float _UseUV2;
			float _ViewDirBlend;
			float _Triplanar1On;
			float _TopDown1On;
			float _UV3;
			float _UseAlpha;
		CBUFFER_END

		TEXTURE2D(_BaseTexture); SAMPLER(sampler_BaseTexture);
		TEXTURE2D(_Texture1); SAMPLER(sampler_Texture1);
		TEXTURE2D(_Texture2); SAMPLER(sampler_Texture2);
		TEXTURE2D(_Texture3); SAMPLER(sampler_Texture3);

		float PeakStandardAlpha(float2 uv0)
		{
			float a = SAMPLE_TEXTURE2D(_BaseTexture, sampler_BaseTexture, uv0 * _BaseTexture_ST.xy + _BaseTexture_ST.zw).a;
			return (_UseAlpha != 0.0) ? a : 1.0;
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForwardOnly" }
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
			#pragma shader_feature_local _INTERACTABLE_ON
			#pragma multi_compile_instancing

			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
			#define PEAK_NO_FOG
			#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 tangentOS : TANGENT;
				float4 uv0 : TEXCOORD0;
				float4 uv1 : TEXCOORD1;
				float4 uv2 : TEXCOORD2;
				float4 color : COLOR;
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 uv0 : TEXCOORD3;
				float4 uv12 : TEXCOORD4;   // xy = uv1, zw = uv2
				float4 color : COLOR;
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
				o.uv0 = float4(v.uv0.xyz, 0);
				o.uv12 = float4(v.uv1.xy, v.uv2.xy);
				o.color = v.color;
				return o;
			}

			float PeakLayerMask(TEXTURE2D_PARAM(tex, samp), float2 uv, float flip, float2 remap, float strength)
			{
				float m = SAMPLE_TEXTURE2D(tex, samp, uv).r;
				m = (flip != 0.0) ? 1.0 - m : m;
				return smoothstep(remap.x, remap.y, m) * strength;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);

				float4 baseTex = SAMPLE_TEXTURE2D(_BaseTexture, sampler_BaseTexture, i.uv0.xy * _BaseTexture_ST.xy + _BaseTexture_ST.zw);
				float alpha = (_UseAlpha != 0.0) ? baseTex.a : 1.0;
				PeakAlphaClip(alpha, 0.5);

				float3 positionWS = i.positionWS;
				float3 normalWS = SafeNormalize(i.normalWS);
				float3 viewDirWS = PeakViewDirWS(positionWS);

				// UVs: mesh UV (uv0 or uv1), planar "triplanar" UV, top-down UV; all shifted by fresnel * _ViewDirBlend
				float f = 1.0 - dot(normalWS, viewDirWS);
				float fresnel = 1.0 - saturate(f * f * f * f * f);
				float uvShift = fresnel * _ViewDirBlend;
				float2 uvTri = PeakPlanarUV(positionWS, normalWS, 0.1) + uvShift;
				float2 uvMesh = ((_UseUV2 != 0.0) ? i.uv12.xy : i.uv0.xy) + uvShift;
				float2 uvTop = positionWS.xz + uvShift;
				float t = _TimeParameters.x;

				float2 uv2 = (_TopDown2On != 0.0) ? uvTop : ((_Triplanar2On != 0.0) ? uvTri : uvMesh);
				float m2 = PeakLayerMask(TEXTURE2D_ARGS(_Texture2, sampler_Texture2), uv2 * _UV2 + t * _MoveAmount2, _Flip2, _Remap2, _Color21.a);
				float2 uv1 = (_TopDown1On != 0.0) ? uvTop : ((_Triplanar1On != 0.0) ? uvTri : uvMesh);
				float m1 = PeakLayerMask(TEXTURE2D_ARGS(_Texture1, sampler_Texture1), uv1 * _UV1 + t * _MoveAmount1, _Flip1, _Remap1, _Color1.a);
				m2 = (_Mask1 != 0.0) ? m2 * m1 : m2;
				float2 uv3 = (_TopDown3On != 0.0) ? uvTop : ((_Triplanar3On != 0.0) ? uvTri : uvMesh);
				float m3 = PeakLayerMask(TEXTURE2D_ARGS(_Texture3, sampler_Texture3), uv3 * _UV3 + t * _MoveAmount3, _Flip3, _Remap3, _Color3.a);

				float4 lv = PeakSampleLightVolume(positionWS + normalWS * 2.0);
				float hueOffset = m1 * _HueShifts1.x + m2 * _HueShifts1.y + m3 * _HueShifts1.z
					+ PeakLightVolumeCavity(lv.a) * _HueStr2;

				float3 albedo = lerp(_BaseColor.rgb, baseTex.rgb * _BaseColor.rgb, _BaseTexAmount);
				albedo = lerp(albedo, _Color1.rgb, m1);
				albedo = lerp(albedo, _Color21.rgb, m2);
				albedo = lerp(albedo, _Color3.rgb, m3);
				albedo *= _Tint.rgb;
				albedo = lerp(albedo, PeakHue(albedo, hueOffset), _HueStr1);

				float smoothness = lerp(_BaseSmooth, _Smooth1, m1);
				smoothness = lerp(smoothness, _Smooth2, m2);
				smoothness = lerp(smoothness, _Smooth3, m3);

				PeakMainLight light = PeakGetMainLight(positionWS);
				float NdotL = dot(normalWS, light.direction);
				float diffuse = PeakWrapDiffuse(NdotL, light.atten);
				float D = PeakSpecularD(normalWS, light.direction, viewDirWS, smoothness);
				float3 lighting = PeakMainLightSpecular(D, _BaseMetallic, _SpecularPower, _AddSpecular, _NoShadowSpec, diffuse, light);
				lighting += PeakAdditionalLights(positionWS, normalWS, smoothness);
				lighting += lv.rgb;

				float3 vertexColor = lerp(1.0, i.color.rgb, _VertexColorAmount);
				float3 color = lighting * albedo * vertexColor * baseTex.rgb;
			#if defined(_INTERACTABLE_ON)
				color += PeakInteractableGlow(i.positionCS.xy, positionWS, normalWS) * _Interactable;
			#endif
				float rim = PeakRim(i.positionCS.xy, positionWS, light.direction, smoothness);
				color += albedo * rim * light.color * PeakRimShade(light.atten, NdotL);

				return half4(color, (_AlphaToMaskAvailable != 0.0) ? alpha : 1.0);
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode" = "ShadowCaster" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			#pragma multi_compile_instancing
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
			#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"

			float3 _LightDirection;
			float3 _LightPosition;

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float4 uv0 : TEXCOORD0; UNITY_VERTEX_INPUT_INSTANCE_ID };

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
				o.uv0 = float4(v.uv0.xy, 0, 0);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				PeakAlphaClip(PeakStandardAlpha(i.uv0.xy), 0.5);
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
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_instancing
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
			#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"

			struct Attributes { float4 positionOS : POSITION; float4 uv0 : TEXCOORD0; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float4 uv0 : TEXCOORD0; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				o.uv0 = float4(v.uv0.xy, 0, 0);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				PeakAlphaClip(PeakStandardAlpha(i.uv0.xy), 0.5);
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode" = "DepthNormalsOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_instancing

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 normalWS : TEXCOORD0; float4 uv0 : TEXCOORD1; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xy, 0, 0);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				clip(PeakStandardAlpha(i.uv0.xy) - 0.5); // this pass clips without the alpha-to-coverage path
				return half4(normalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
