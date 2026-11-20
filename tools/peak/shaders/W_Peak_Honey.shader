// W/Peak_Honey: the _INTERACTABLE toggle has no compiled _INTERACTABLE_ON variant in the game's build
// (the keyword is never used), so it has no effect here either.
Shader "W/Peak_Honey" {
	Properties {
		[HideInInspector] _Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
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
		_OpacityFresnelBias ("OpacityFresnelBias", Float) = 0
		_Opacity ("Opacity", Float) = 0
		_VertexColorAmount ("Vertex Color Amount", Range(0, 1)) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Transparent" "Queue" = "Transparent" "UniversalMaterialType" = "Unlit" "AlwaysRenderMotionVectors" = "False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _BaseColor;
			float4 _BaseTexture_ST;
			float4 _HueShifts1;
			float4 _Color1;
			float4 _Tint;
			float4 _Color3;
			float4 _Color21;
			float2 _MoveAmount3;
			float2 _MoveAmount2;
			float2 _Remap2;
			float2 _MoveAmount1;
			float2 _Remap3;
			float2 _Remap1;
			float _UnusedField160; // unnamed fields (@160, @280) are never read by any pass
			float _VertexColorAmount;
			float _BaseMetallic;
			float _AddSpecular;
			float _NoShadowSpec;
			float _SpecularPower;
			float _Smooth3;
			float _Smooth2;
			float _Smooth1;
			float _BaseSmooth;
			float _HueStr1;
			float _HueStr2;
			float _BaseTexAmount;
			float _UV1;
			float _UseUV2;
			float _UV3;
			float _Triplanar3On;
			float _TopDown3On;
			float _Flip3;
			float _OpacityFresnelBias;
			float _TopDown1On;
			float _Triplanar1On;
			float _UV2;
			float _Triplanar2On;
			float _TopDown2On;
			float _Flip2;
			float _ViewDirBlend;
			float _Mask1;
			float _Flip1;
			float _Opacity;
			float _UnusedField280;
			float _Cutoff;
		CBUFFER_END

		TEXTURE2D(_BaseTexture); SAMPLER(sampler_BaseTexture);
		TEXTURE2D(_Texture1); SAMPLER(sampler_Texture1);
		TEXTURE2D(_Texture2); SAMPLER(sampler_Texture2);
		TEXTURE2D(_Texture3); SAMPLER(sampler_Texture3);

		// Honey opacity: a sharp sun highlight (pow 100) plus a fresnel rim scaled by the base texture alpha,
		// made opaque where the vertex colour's blue is low (and by _Opacity).
		// nSpec = normal for the highlight, nFresnel = normal for the fresnel (the passes differ in normalising).
		float HoneyAlpha(float3 nSpec, float3 nFresnel, float3 V, float3 L, float baseAlpha, float vertexBlue)
		{
			float3 H = normalize(V + L);
			float highlight = pow(saturate(dot(H, nSpec)), 100.0);
			float fr = max(1.0 - dot(nFresnel, V), 0.0001);
			float fresnel = fr * fr * fr * fr * fr + _OpacityFresnelBias;
			float a = 2.0 * fresnel * baseAlpha + highlight;
			float opaque = saturate(1.0 - vertexBlue + _Opacity);
			return lerp(a, 1.0, opaque);
		}

		float HoneyDepthAlpha(float3 normalWSRaw, float3 positionWS, float2 uv0, float vertexBlue)
		{
			float3 V = GetWorldSpaceNormalizeViewDir(positionWS);
			float baseAlpha = SAMPLE_TEXTURE2D(_BaseTexture, sampler_BaseTexture, uv0 * _BaseTexture_ST.xy + _BaseTexture_ST.zw).a;
			return HoneyAlpha(normalize(normalWSRaw), normalWSRaw, V, _MainLightPosition.xyz, baseAlpha, vertexBlue);
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile _ _ADDITIONAL_LIGHTS
			#pragma multi_compile_fragment _ _ADDITIONAL_LIGHT_SHADOWS
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#pragma multi_compile_instancing

			#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 tangentOS : TANGENT;
				float4 uv0 : TEXCOORD0;
				float4 uv1 : TEXCOORD1;
				float4 color : COLOR;
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 uv01 : TEXCOORD3;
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
				o.uv01 = float4(v.uv0.xy, v.uv1.xy);
				o.color = v.color;
				return o;
			}

			float HoneyLayerMask(TEXTURE2D_PARAM(tex, samp), float2 uv, float flip, float2 remap, float strength)
			{
				float m = SAMPLE_TEXTURE2D(tex, samp, uv).r;
				m = (flip != 0.0) ? 1.0 - m : m;
				return smoothstep(remap.x, remap.y, m) * strength;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				float3 positionWS = i.positionWS;
				float3 n = SafeNormalize(i.normalWS);
				float3 V = PeakViewDirWS(positionWS);
				PeakMainLight light = PeakGetMainLight(positionWS);

				float4 baseTex = SAMPLE_TEXTURE2D(_BaseTexture, sampler_BaseTexture, i.uv01.xy * _BaseTexture_ST.xy + _BaseTexture_ST.zw);
				float alpha = HoneyAlpha(n, n, V, light.direction, baseTex.a, i.color.b);
				PeakAlphaClip(alpha, _Cutoff);

				// layers (same set-up as W/Peak_Standard)
				float f = 1.0 - dot(n, V);
				float uvShift = (1.0 - saturate(f * f * f * f * f)) * _ViewDirBlend;
				float2 uvTri = PeakPlanarUV(positionWS, n, 0.1) + uvShift;
				float2 uvMesh = ((_UseUV2 != 0.0) ? i.uv01.zw : i.uv01.xy) + uvShift;
				float2 uvTop = positionWS.xz + uvShift;
				float t = _TimeParameters.x;

				float2 uv1 = (_TopDown1On != 0.0) ? uvTop : ((_Triplanar1On != 0.0) ? uvTri : uvMesh);
				float m1 = HoneyLayerMask(TEXTURE2D_ARGS(_Texture1, sampler_Texture1), uv1 * _UV1 + t * _MoveAmount1, _Flip1, _Remap1, _Color1.a);
				float2 uv2 = (_TopDown2On != 0.0) ? uvTop : ((_Triplanar2On != 0.0) ? uvTri : uvMesh);
				float m2 = HoneyLayerMask(TEXTURE2D_ARGS(_Texture2, sampler_Texture2), uv2 * _UV2 + t * _MoveAmount2, _Flip2, _Remap2, _Color21.a);
				m2 = (_Mask1 != 0.0) ? m1 * m2 : m2;
				float2 uv3 = (_TopDown3On != 0.0) ? uvTop : ((_Triplanar3On != 0.0) ? uvTri : uvMesh);
				float m3 = HoneyLayerMask(TEXTURE2D_ARGS(_Texture3, sampler_Texture3), uv3 * _UV3 + t * _MoveAmount3, _Flip3, _Remap3, _Color3.a);

				float4 lv = PeakSampleLightVolume(positionWS + n * 2.0);
				float hueOffset = m1 * _HueShifts1.x + m2 * _HueShifts1.y + m3 * _HueShifts1.z + PeakLightVolumeCavity(lv.a) * _HueStr2;
				float3 albedo = lerp(_BaseColor.rgb, baseTex.rgb * _BaseColor.rgb, _BaseTexAmount);
				albedo = lerp(albedo, _Color1.rgb, m1);
				albedo = lerp(albedo, _Color21.rgb, m2);
				albedo = lerp(albedo, _Color3.rgb, m3);
				albedo *= _Tint.rgb;
				albedo = lerp(albedo, PeakHue(albedo, hueOffset), _HueStr1);

				float smoothness = lerp(_BaseSmooth, _Smooth1, m1);
				smoothness = lerp(smoothness, _Smooth2, m2);
				smoothness = lerp(smoothness, _Smooth3, m3);

				float NdotL = dot(n, light.direction);
				float diffuse = PeakWrapDiffuse(NdotL, light.atten);
				float D = PeakSpecularD(n, light.direction, V, smoothness);
				float3 lighting = PeakMainLightSpecular(D, _BaseMetallic, _SpecularPower, _AddSpecular, _NoShadowSpec, diffuse, light);
				lighting += PeakAdditionalLights(positionWS, n, smoothness);
				lighting += lv.rgb;

				float3 color = lighting * albedo * lerp(1.0, i.color.rgb, _VertexColorAmount) * baseTex.rgb;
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
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			#pragma multi_compile_instancing
			#define PEAK_NO_FOG
			#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"

			float3 _LightDirection;
			float3 _LightPosition;

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float4 uv0 : TEXCOORD2; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };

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
				o.normalWS = normalWS;
				o.uv0 = float4(v.uv0.xy, 0, 0);
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				PeakAlphaClip(HoneyDepthAlpha(i.normalWS, i.positionWS, i.uv0.xy, i.color.b), _Cutoff);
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
			#define PEAK_NO_FOG
			#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float4 uv0 : TEXCOORD2; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xy, 0, 0);
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				PeakAlphaClip(HoneyDepthAlpha(i.normalWS, i.positionWS, i.uv0.xy, i.color.b), _Cutoff);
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

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float4 uv0 : TEXCOORD2; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xy, 0, 0);
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				clip(HoneyDepthAlpha(i.normalWS, i.positionWS, i.uv0.xy, i.color.b) - _Cutoff);
				return half4(normalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
