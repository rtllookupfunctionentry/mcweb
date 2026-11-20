// GD/FoliageGD-Opaque: translated from the game's D3D11 programs (Shader Graph, Unlit target, PEAK lighting).
// Opaque variant of GD/FoliageGD: no alpha, no rim, no vertex AO, simple-noise wind (no GlobalWind).
// Differences from the original:
//  - _TRIPLANARn_TOPDOWN: only UV and Triplanar variants were compiled; top-down is guessed as positionWS.xz * 0.1
//    (same as GD/FoliageGD).
//  - _Interactable is not read by the compiled programs (no interactable variant); it sits in a padding slot
//    of UnityPerMaterial so the cbuffer keeps the original 240-byte layout.
//  - MotionVectors pass left out (web build).
Shader "GD/FoliageGD-Opaque" {
	Properties {
		_AddSpecular ("Add Specular", Float) = 0
		_UVWindAmount ("UV Wind Amount", Float) = 0
		_Interactable ("_Interactable", Float) = 0
		[Toggle( _INTERACTABLE_ON )] _INTERACTABLE ("INTERACTABLE", Float) = 0
		_VertexWindAmount ("Vertex Wind Amount", Vector) = (0,0,0,0)
		_VertexOffsetMaskAmount ("Vertex Offset Mask Amount", Range(0, 1)) = 0
		_Shape ("Shape", 2D) = "white" {}
		_TextureInfluence ("TextureInfluence", Range(0, 1)) = 1
		_UVWorldOffset ("UV World Offset", Float) = 0
		[Toggle( _USESIMPLEMASK_ON )] _UseSimpleMask ("Use Simple Mask", Float) = 0
		[HDR] _Tint ("Tint", Vector) = (1,1,1,1)
		[Header(BASE)] [Header(.)] [HDR] _BaseColor ("BaseColor", Vector) = (1,1,1,0)
		_BaseSmooth ("BaseSmooth", Range(0, 1)) = 0
		[Header(1)] [Header(.)] [HDR] _Color1 ("Color1", Vector) = (1,1,1,0)
		_Smooth1 ("Smooth1", Range(0, 1)) = 0
		_Height1 ("Height1", Float) = 0
		[SingleLineTexture] _Texture1 ("Texture1", 2D) = "white" {}
		[KeywordEnum( UV,Triplanar,TopDown )] _Triplanar1 ("Triplanar1", Float) = 0
		_UV1 ("UV1", Float) = 1
		[RemapSliders] _Remap1 ("Remap1", Vector) = (0,1,0,0)
		[Header(2)] [Header(.)] [HDR] _Color2 ("Color2", Vector) = (1,1,1,0)
		_Smooth2 ("Smooth2", Range(0, 1)) = 0
		_Height2 ("Height2", Float) = 0
		[SingleLineTexture] _Texture2 ("Texture2", 2D) = "white" {}
		[KeywordEnum( UV,Triplanar,TopDown )] _Triplanar2 ("Triplanar2", Float) = 0
		_UV2 ("UV2", Float) = 1
		[RemapSliders] _Remap2 ("Remap2", Vector) = (0,1,0,0)
		[Header(3)] [Header(.)] [HDR] _Color3 ("Color3", Vector) = (1,1,1,0)
		_Smooth3 ("Smooth3", Range(0, 1)) = 0
		_Height3 ("Height3", Float) = 0
		[SingleLineTexture] _Texture3 ("Texture3", 2D) = "white" {}
		[KeywordEnum( UV,Triplanar,TopDown )] _Triplanar3 ("Triplanar3", Float) = 0
		_UV3 ("UV3", Float) = 1
		[Toggle] _Flip2 ("Flip 2", Float) = 0
		[Toggle] _Flip1 ("Flip 1", Float) = 0
		[Toggle] _FlipLightOnbackFaces ("Flip Light On back Faces", Float) = 0
		[Toggle] _UsePlayerSquish ("Use Player Squish", Float) = 0
		[Toggle] _Flip3 ("Flip 3", Float) = 0
		[RemapSliders] _Remap3 ("Remap3", Vector) = (0,1,0,0)
		_HueShiftStr ("HueShiftStr", Range(0, 1)) = 0
		_HueShifts ("HueShifts", Vector) = (0,0,0,0)
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry" "UniversalMaterialType" = "Unlit" "AlwaysRenderMotionVectors" = "False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _HueShifts;
			float4 _Tint;
			float4 _BaseColor;
			float4 _Color3;
			float4 _Color2;
			float4 _Color1;
			float3 _VertexWindAmount;
			float _FoliageOpaquePad108;
			float2 _Remap1;
			float2 _Remap3;
			float2 _Remap2;
			float _FlipLightOnbackFaces;
			float _Height1;
			float _Height3;
			float _AddSpecular;
			float _UVWindAmount;
			float _TextureInfluence;
			float _Height2;
			float _UV3;
			float _Smooth3;
			float _HueShiftStr;
			float _UV2;
			float _Flip2;
			float _Smooth2;
			float _UV1;
			float _UVWorldOffset;
			float _Flip1;
			float _Smooth1;
			float _BaseSmooth;
			float _UsePlayerSquish;
			float _VertexOffsetMaskAmount;
			float _Flip3;
			float _Interactable; // padding in the original
		CBUFFER_END

		TEXTURE2D(_Shape); SAMPLER(sampler_Shape);
		TEXTURE2D(_Texture1); SAMPLER(sampler_Texture1);
		TEXTURE2D(_Texture2); SAMPLER(sampler_Texture2);
		TEXTURE2D(_Texture3); SAMPLER(sampler_Texture3);

		#define PEAK_NO_FOG
		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"
		#include "Assets/MCWeb/Shaders/PeakCharacterC.hlsl"

		// Vertex wind (simple noise) and the player squish. Object space.
		float3 FoliageOpaqueDeform(float3 positionOS, float3 positionWS, float vertexR)
		{
			float noise = PeakCSimpleNoise(positionWS.xz + _TimeParameters.x, 1.0) * 2.0 - 1.0;
			float3 wind = noise * _VertexWindAmount * 0.5 * (0.5 / PeakCObjectScale()) * (vertexR * _VertexOffsetMaskAmount);
			float squish = 1.0 - min(length(positionWS - PlayerPos) * 0.8, 1.0);
			float3 squishOffset = (_UsePlayerSquish != 0.0) ? float3(0.0, 0.0, -positionOS.z * squish) : float3(0.0, 0.0, 0.0);
			return positionOS + wind + squishOffset;
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForwardOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile _ _ADDITIONAL_LIGHTS
			#pragma multi_compile_fragment _ _ADDITIONAL_LIGHT_SHADOWS
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#pragma shader_feature_local _TRIPLANAR1_UV _TRIPLANAR1_TRIPLANAR _TRIPLANAR1_TOPDOWN
			#pragma shader_feature_local _TRIPLANAR2_UV _TRIPLANAR2_TRIPLANAR _TRIPLANAR2_TOPDOWN
			#pragma shader_feature_local _TRIPLANAR3_UV _TRIPLANAR3_TRIPLANAR _TRIPLANAR3_TOPDOWN
			#pragma shader_feature_local _USESIMPLEMASK_ON
			#pragma multi_compile_instancing

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				float4 color : COLOR;
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 uv : TEXCOORD2; // xy = uv0, z = vertex colour r
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionWS = TransformObjectToWorld(FoliageOpaqueDeform(v.positionOS.xyz, positionWS, v.color.r));
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv = float4(v.uv0.xy, v.color.r, 0);
				return o;
			}

			float FoliageLayerMask(TEXTURE2D_PARAM(tex, samp), float2 uv, float flip, float2 remap, float strength)
			{
				float s = SAMPLE_TEXTURE2D(tex, samp, uv).r;
				s = (flip != 0.0) ? 1.0 - s : s;
				return smoothstep(remap.x, remap.y, s) * strength;
			}

			half4 frag(Varyings i, FRONT_FACE_TYPE isFrontFace : FRONT_FACE_SEMANTIC) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				float3 positionWS = i.positionWS;
				float2 uv0 = i.uv.xy;
				float vertexR = i.uv.z;
				float3 normalGeo = SafeNormalize(i.normalWS);

				// shape texture only tints (UV wind from simple noise)
				float uvWind = PeakCSimpleNoise(positionWS.xz + _TimeParameters.x, 1.0) * _UVWindAmount * vertexR;
				float3 shape = SAMPLE_TEXTURE2D(_Shape, sampler_Shape, uv0 + uvWind / PeakCObjectScaleXY()).rgb;
				float3 shapeTint = lerp(1.0, shape, _TextureInfluence);

				// colour layers
				float2 uvMesh = uv0 + PeakCObjectRandom() * _UVWorldOffset;
				float2 uvPlanar = PeakPlanarUV(positionWS, normalGeo, 0.1);
				float2 uvTop = positionWS.xz * 0.1;
			#if defined(_TRIPLANAR1_TRIPLANAR)
				float2 luv1 = uvPlanar;
			#elif defined(_TRIPLANAR1_TOPDOWN)
				float2 luv1 = uvTop;
			#else
				float2 luv1 = uvMesh;
			#endif
			#if defined(_TRIPLANAR2_TRIPLANAR)
				float2 luv2 = uvPlanar;
			#elif defined(_TRIPLANAR2_TOPDOWN)
				float2 luv2 = uvTop;
			#else
				float2 luv2 = uvMesh;
			#endif
			#if defined(_TRIPLANAR3_TRIPLANAR)
				float2 luv3 = uvPlanar;
			#elif defined(_TRIPLANAR3_TOPDOWN)
				float2 luv3 = uvTop;
			#else
				float2 luv3 = uvMesh;
			#endif
				float m1 = FoliageLayerMask(TEXTURE2D_ARGS(_Texture1, sampler_Texture1), luv1 * _UV1, _Flip1, _Remap1, _Color1.a);
				float m2 = FoliageLayerMask(TEXTURE2D_ARGS(_Texture2, sampler_Texture2), luv2 * _UV2, _Flip2, _Remap2, _Color2.a);
				float m3 = FoliageLayerMask(TEXTURE2D_ARGS(_Texture3, sampler_Texture3), luv3 * _UV3, _Flip3, _Remap3, _Color3.a);

				float3 albedo = lerp(_BaseColor.rgb, _Color1.rgb, m1);
				albedo = lerp(albedo, _Color2.rgb, m2);
				albedo = lerp(albedo, _Color3.rgb, m3);
				albedo *= _Tint.rgb;
				albedo = lerp(albedo, PeakHue(albedo, m1 * _HueShifts.x + m2 * _HueShifts.y + m3 * _HueShifts.z), _HueShiftStr);

				float smoothness = lerp(_BaseSmooth, _Smooth1, m1);
				smoothness = lerp(smoothness, _Smooth2, m2);
				smoothness = lerp(smoothness, _Smooth3, m3);

				float height = m1 * _Height1 + m2 * _Height2 + m3 * _Height3;
				float3 normalWS = PeakCNormalFromHeight(height, positionWS, normalGeo, 0.015);
				float4 lv = PeakSampleLightVolume(positionWS + normalGeo * 2.0);
				bool frontFace = IS_FRONT_VFACE(isFrontFace, true, false);
				normalWS = (_FlipLightOnbackFaces != 0.0 && !frontFace) ? -normalWS : normalWS;
				float3 viewDirWS = PeakViewDirWS(positionWS);

				PeakMainLight light = PeakGetMainLight(positionWS);
				float diffuse = PeakWrapDiffuse(dot(normalWS, light.direction), light.atten);
				float D = PeakSpecularD(normalWS, light.direction, viewDirWS, smoothness);
				// specular power 1, no "no shadow" specular in this graph
				float3 lighting = PeakMainLightSpecular(D, 0.0, 1.0, _AddSpecular, 0.0, diffuse, light);
				lighting += PeakAdditionalLights(positionWS, normalWS, smoothness);
				lighting += lv.rgb;

				float3 sss = light.color * pow(saturate(dot(-light.direction, viewDirWS)), 33.0);
				float3 surface = albedo * (1.0 + sss * sss * sss * light.atten);
				return half4(shapeTint * lighting * surface, 1.0);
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

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
				float3 normalWS = TransformObjectToWorldNormal(v.normalOS);
				float3 deformedWS = TransformObjectToWorld(FoliageOpaqueDeform(v.positionOS.xyz, positionWS, v.color.r));
			#if defined(_CASTING_PUNCTUAL_LIGHT_SHADOW)
				float3 lightDirectionWS = normalize(_LightPosition - deformedWS);
			#else
				float3 lightDirectionWS = _LightDirection;
			#endif
				o.positionCS = ApplyShadowClamping(TransformWorldToHClip(ApplyShadowBias(deformedWS, normalWS, lightDirectionWS)));
				return o;
			}

			half4 frag(Varyings i) : SV_Target { return 0; }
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

			struct Attributes { float4 positionOS : POSITION; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformObjectToHClip(FoliageOpaqueDeform(v.positionOS.xyz, positionWS, v.color.r));
				return o;
			}

			half4 frag(Varyings i) : SV_Target { return 0; }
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
			#pragma multi_compile_instancing

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 normalWS : TEXCOORD0; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformObjectToHClip(FoliageOpaqueDeform(v.positionOS.xyz, positionWS, v.color.r));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				return half4(SafeNormalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
