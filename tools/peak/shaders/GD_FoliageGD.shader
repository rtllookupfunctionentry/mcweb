// GD/FoliageGD: translated from the game's D3D11 programs (Shader Graph, Unlit target, PEAK lighting).
// Differences from the original:
//  - _TRIPLANARn_TOPDOWN variants were not in the dumped programs; the top-down UV is taken as
//    positionWS.xz * 0.1 (the planar UV's top face). UV and Triplanar are as compiled.
//  - The wind global at $Globals[132].x is taken to be GlobalWind (StormVisual.cs); the vertex program's texture
//    sampled at positionWS.xy * 10 + time is taken to be _Texture1 (the fragment program samples _Texture1 there).
//  - The 8x8 close-camera dither is indexed from URP's normalized screen UV (pattern may be mirrored vertically).
//  - The interactable glow is added twice, as in the compiled graph.
//  - MotionVectors pass left out (web build).
Shader "GD/FoliageGD" {
	Properties {
		[Toggle] _DisableEdgeHilghlight ("Disable Edge Hilghlight", Float) = 0
		_SpecularPower ("Specular Power", Float) = 1
		_AddSpecular ("Add Specular", Float) = 0
		_NoShadowSpec ("No Shadow Spec", Float) = 0
		_UVWindAmount ("UV Wind Amount", Float) = 0
		_Interactable ("_Interactable", Float) = 0
		[Toggle( _INTERACTABLE_ON )] _INTERACTABLE ("INTERACTABLE", Float) = 0
		_VertexWindAmount ("Vertex Wind Amount", Vector) = (0,0,0,0)
		_VertexAOAmount ("Vertex AO Amount", Range(0, 1)) = 0
		_VertexOffsetMaskAmount ("Vertex Offset Mask Amount", Range(0, 1)) = 0
		_Shape ("Shape", 2D) = "white" {}
		_TextureInfluence ("TextureInfluence", Range(0, 1)) = 1
		_UVWorldOffset ("UV World Offset", Float) = 0
		[Toggle( _USESIMPLEMASK_ON )] _UseSimpleMask ("Use Simple Mask", Float) = 0
		_AlphaClip ("AlphaClip", Range(0, 1)) = 0.5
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
		[Toggle] _UseCloseDither ("Use Close Dither", Float) = 0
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
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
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
			float4 _Color1;
			float4 _Color3;
			float4 _Color2;
			float3 _VertexWindAmount;
			float _FoliagePad108;
			float2 _Remap1;
			float2 _Remap3;
			float2 _Remap2;
			float _Height2;
			float _Height3;
			float _SpecularPower;
			float _UVWindAmount;
			float _AddSpecular;
			float _TextureInfluence;
			float _VertexAOAmount;
			float _HueShiftStr;
			float _Interactable;
			float _NoShadowSpec;
			float _Height1;
			float _UV3;
			float _DisableEdgeHilghlight;
			float _Flip3;
			float _Smooth3;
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
			float _FlipLightOnbackFaces;
			float _UseCloseDither;
			float _AlphaClip;
		CBUFFER_END

		TEXTURE2D(_Shape); SAMPLER(sampler_Shape);
		TEXTURE2D(_Texture1); SAMPLER(sampler_Texture1);
		TEXTURE2D(_Texture2); SAMPLER(sampler_Texture2);
		TEXTURE2D(_Texture3); SAMPLER(sampler_Texture3);

		#define PEAK_NO_FOG
		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"
		#include "Assets/MCWeb/Shaders/PeakCharacterC.hlsl"

		// 0.15 close to the camera .. 1.2 from 40 m on
		float FoliageDistanceFactor(float3 positionWS)
		{
			float camDist = length(_WorldSpaceCameraPos.xyz - positionWS);
			return min(PeakSmooth01(saturate((camDist - 15.0) * 0.04)), 1.0) * 1.05 + 0.15;
		}

		// Vertex wind (simplex noise + storm gusts in the open) and the player squish. Object space.
		float3 FoliageDeform(float3 positionOS, float3 positionWS, float3 normalWS, float vertexR)
		{
			float noise = PeakCSimplex01((positionWS.xz + _TimeParameters.x) * 0.2);
			float exposure = PeakSmooth01(saturate((PeakCSampleLightVolumeLod(positionWS + normalWS * 2.0).a - 0.2) * 5.0)) * GlobalWind;
			float gust = SAMPLE_TEXTURE2D_LOD(_Texture1, sampler_Texture1, positionWS.xy * 10.0 + _TimeParameters.x, 0).r;
			float w = (noise * 0.1 + exposure * FoliageDistanceFactor(positionWS) * gust * 3.0) * 2.0 - 1.0;
			float3 wind = w * _VertexWindAmount * 0.5 * (0.5 / PeakCObjectScale());
			float squish = 1.0 - min(length(positionWS - PlayerPos) * 0.8, 1.0);
			float3 squishOffset = (_UsePlayerSquish != 0.0) ? float3(0.0, 0.0, -positionOS.z * squish) : float3(0.0, 0.0, 0.0);
			return positionOS + wind * (vertexR * _VertexOffsetMaskAmount) + squishOffset;
		}

		// Shape texture (UV wind) and alpha. lvA = light volume alpha at positionWS + normal * 2.
		float FoliageShape(float2 uv0, float3 positionWS, float vertexR, float lvA, out float3 shapeTint)
		{
			float noise = PeakCSimplex01((positionWS.xz + _TimeParameters.x) * 0.2);
			float gust = SAMPLE_TEXTURE2D(_Texture1, sampler_Texture1, positionWS.xy * 10.0 + _TimeParameters.x).r;
			float exposure = PeakSmooth01(saturate((lvA - 0.2) * 5.0)) * GlobalWind;
			float wind = (noise * 0.1 + FoliageDistanceFactor(positionWS) * exposure * gust * 3.0) * _UVWindAmount * vertexR;
			float4 shapeTex = SAMPLE_TEXTURE2D(_Shape, sampler_Shape, uv0 + wind / PeakCObjectScaleXY());
			shapeTint = lerp(1.0, shapeTex.rgb, _TextureInfluence);
		#if defined(_USESIMPLEMASK_ON)
			float shape = shapeTex.a;
		#else
			float shape = shapeTex.r - min(length(0.5 - uv0) * 1.5, 1.0) + 1.0;
			shape = max((uv0.x + uv0.y <= 0.01) ? 1.0 : 0.0, shape);
		#endif
			return shape;
		}

		float FoliageCloseDither(float2 positionCSxy, float3 positionWS)
		{
			float threshold = PeakCBayer8(positionCSxy);
			float d = length(positionWS - _WorldSpaceCameraPos.xyz);
			float fade = min(PeakSmooth01(saturate((d - 0.4) * 0.909091)) * 1.00001, 1.0);
			float dither = (fade >= threshold) ? 1.0 : 0.0;
			return (_UseCloseDither != 0.0) ? dither : 1.0;
		}

		float FoliageAlpha(float2 positionCSxy, float2 uv0, float3 positionWS, float3 normalWS, float vertexR)
		{
			float3 shapeTint;
			float lvA = PeakSampleLightVolume(positionWS + normalWS * 2.0).a;
			return FoliageShape(uv0, positionWS, vertexR, lvA, shapeTint) * FoliageCloseDither(positionCSxy, positionWS);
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
			#pragma shader_feature_local _INTERACTABLE_ON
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
				float3 normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.positionWS = TransformObjectToWorld(FoliageDeform(v.positionOS.xyz, positionWS, normalWS, v.color.r));
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = normalWS;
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
				float4 lv = PeakSampleLightVolume(positionWS + normalGeo * 2.0);

				float3 shapeTint;
				float alpha = FoliageShape(uv0, positionWS, vertexR, lv.a, shapeTint) * FoliageCloseDither(i.positionCS.xy, positionWS);
				PeakAlphaClip(alpha, _AlphaClip);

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
				albedo *= lerp(1.0, vertexR, _VertexAOAmount);

				float smoothness = lerp(_BaseSmooth, _Smooth1, m1);
				smoothness = lerp(smoothness, _Smooth2, m2);
				smoothness = lerp(smoothness, _Smooth3, m3);

				float height = m1 * _Height1 + m2 * _Height2 + m3 * _Height3;
				float3 normalWS = PeakCNormalFromHeight(height, positionWS, normalGeo, 0.015);
				bool frontFace = IS_FRONT_VFACE(isFrontFace, true, false);
				normalWS = (_FlipLightOnbackFaces != 0.0 && !frontFace) ? -normalWS : normalWS;
				float3 viewDirWS = PeakViewDirWS(positionWS);

				PeakMainLight light = PeakGetMainLight(positionWS);
				float NdotL = dot(normalWS, light.direction);
				float diffuse = PeakWrapDiffuse(NdotL, light.atten);
				float D = PeakSpecularD(normalWS, light.direction, viewDirWS, smoothness);
				float3 lighting = PeakMainLightSpecular(D, 0.0, _SpecularPower, _AddSpecular, _NoShadowSpec, diffuse, light);
				lighting += PeakAdditionalLights(positionWS, normalWS, smoothness);
				lighting += lv.rgb;

				// light shining through the leaves towards the camera
				float3 sss = light.color * pow(saturate(dot(-light.direction, viewDirWS)), 33.0);
				float3 surface = albedo * (1.0 + sss * sss * sss * light.atten);

				float3 color = shapeTint * lighting * surface;
			#if defined(_INTERACTABLE_ON)
				color += 2.0 * PeakInteractableGlow(i.positionCS.xy, positionWS, normalGeo) * _Interactable;
			#endif
				float rim = PeakRim(i.positionCS.xy, positionWS, light.direction, smoothness);
				float3 rimColor = albedo * rim * light.color * PeakRimShade(light.atten, dot(normalGeo, light.direction));
				color += (_DisableEdgeHilghlight != 0.0) ? float3(0.0, 0.0, 0.0) : rimColor;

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
			Cull Off
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			#pragma shader_feature_local _USESIMPLEMASK_ON
			#pragma multi_compile_instancing

			float3 _LightDirection;
			float3 _LightPosition;

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float4 uv : TEXCOORD2; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
				float3 normalWS = TransformObjectToWorldNormal(v.normalOS);
				float3 deformedWS = TransformObjectToWorld(FoliageDeform(v.positionOS.xyz, positionWS, normalWS, v.color.r));
			#if defined(_CASTING_PUNCTUAL_LIGHT_SHADOW)
				float3 lightDirectionWS = normalize(_LightPosition - deformedWS);
			#else
				float3 lightDirectionWS = _LightDirection;
			#endif
				o.positionCS = ApplyShadowClamping(TransformWorldToHClip(ApplyShadowBias(deformedWS, normalWS, lightDirectionWS)));
				o.positionWS = deformedWS;
				o.normalWS = normalWS;
				o.uv = float4(v.uv0.xy, v.color.r, 0);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				PeakAlphaClip(FoliageAlpha(i.positionCS.xy, i.uv.xy, i.positionWS, SafeNormalize(i.normalWS), i.uv.z), _AlphaClip);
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
			#pragma shader_feature_local _USESIMPLEMASK_ON
			#pragma multi_compile_instancing

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float4 uv : TEXCOORD2; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
				float3 normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.positionWS = TransformObjectToWorld(FoliageDeform(v.positionOS.xyz, positionWS, normalWS, v.color.r));
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = normalWS;
				o.uv = float4(v.uv0.xy, v.color.r, 0);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				PeakAlphaClip(FoliageAlpha(i.positionCS.xy, i.uv.xy, i.positionWS, SafeNormalize(i.normalWS), i.uv.z), _AlphaClip);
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
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma shader_feature_local _USESIMPLEMASK_ON
			#pragma multi_compile_instancing

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float4 uv : TEXCOORD2; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
				float3 normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.positionWS = TransformObjectToWorld(FoliageDeform(v.positionOS.xyz, positionWS, normalWS, v.color.r));
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = normalWS;
				o.uv = float4(v.uv0.xy, v.color.r, 0);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				float3 normalWS = SafeNormalize(i.normalWS);
				clip(FoliageAlpha(i.positionCS.xy, i.uv.xy, i.positionWS, normalWS, i.uv.z) - _AlphaClip); // no alpha-to-coverage path here
				return half4(normalWS, 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
