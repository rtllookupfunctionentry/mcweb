// W/Vine: translated from the game's D3D11 programs (Shader Graph, Unlit target, PEAK lighting).
// Differences from the original:
//  - _TRIPLANARn_TOPDOWN was never compiled into the game's build (no material used it); it is kept as a
//    keyword with a top-down UV of positionWS.xz * 0.1 (the planar UV's top face).
//  - The vertex program's wind global at $Globals[132].x is taken to be GlobalWind (StormVisual.cs), the only
//    script-set global that fits.
//  - MotionVectors pass left out (web build).
Shader "W/Vine" {
	Properties {
		_SpecularPower ("Specular Power", Float) = 1
		_AddSpecular ("Add Specular", Float) = 0
		_NoShadowSpec ("No Shadow Spec", Float) = 0
		_UVWindAmount ("UV Wind Amount", Float) = 0
		_Interactable ("_Interactable", Float) = 0
		[Toggle( _INTERACTABLE_ON )] _INTERACTABLE ("INTERACTABLE", Float) = 0
		_Shape ("Shape", 2D) = "white" {}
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
		_Hang ("Hang", Float) = 0
		[Toggle] _Flip1 ("Flip 1", Float) = 0
		[Toggle] _Flip3 ("Flip 3", Float) = 0
		[RemapSliders] _Remap3 ("Remap3", Vector) = (0,1,0,0)
		_BreakPoint ("BreakPoint", Range(0, 1)) = 0.5
		_HueShiftStr ("HueShiftStr", Range(0, 1)) = 0
		_BreakAmount ("Break Amount", Range(0, 1)) = 0
		_LengthScale ("Length Scale", Float) = 0
		_HueShifts ("HueShifts", Vector) = (0,0,0,0)
		[Header(SHAKE)] [Header(.)] _JitterTexture ("Jitter Texture", 2D) = "black" {}
		_JitterScale ("Jitter Scale", Float) = 0
		_JitterAmount ("Jitter Amount", Float) = 0
		_JitterDirection ("Jitter Direction", Vector) = (0,0,0,0)
		_JitterSpeed ("Jitter Speed", Float) = 0
		_SwayAmount ("Sway Amount", Float) = 0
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
			float4 _Tint;
			float4 _BaseColor;
			float4 _Color1;
			float4 _Color3;
			float4 _HueShifts;
			float4 _Color2;
			float3 _JitterDirection;
			float _Interactable;      // unused by every program (no _INTERACTABLE_ON variant); placed in the padding
			float2 _Remap3;
			float2 _Remap1;
			float2 _Remap2;
			float _LengthScale;
			float _SwayAmount;
			float _BaseSmooth;
			float _Smooth1;
			float _Smooth3;
			float _Height1;
			float _Height2;
			float _Height3;
			float _SpecularPower;
			float _NoShadowSpec;
			float _AddSpecular;
			float _Smooth2;
			float _BreakPoint;
			float _Flip3;
			float _HueShiftStr;
			float _UV3;
			float _UVWindAmount;
			float _UV2;
			float _Flip2;
			float _UV1;
			float _UVWorldOffset;
			float _Flip1;
			float _JitterAmount;
			float _JitterScale;
			float _JitterSpeed;
			float _Hang;
			float _BreakAmount;
			float _VinePad244;
			float _AlphaClip;
			float _VinePad252;
		CBUFFER_END

		TEXTURE2D(_Shape); SAMPLER(sampler_Shape);
		TEXTURE2D(_Texture1); SAMPLER(sampler_Texture1);
		TEXTURE2D(_Texture2); SAMPLER(sampler_Texture2);
		TEXTURE2D(_Texture3); SAMPLER(sampler_Texture3);
		TEXTURE2D(_JitterTexture); SAMPLER(sampler_JitterTexture);

		#define PEAK_NO_FOG
		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"
		#include "Assets/MCWeb/Shaders/PeakCharacterC.hlsl"

		// Layer UVs: mesh UV (uv0 + per-object random * _UVWorldOffset), PEAK's planar UV, or top-down; times _UVn.
		void VineLayerUVs(float2 uv0, float3 positionWS, float3 normalWS, out float2 uv1, out float2 uv2, out float2 uv3)
		{
			float2 uvMesh = uv0 + PeakCObjectRandom() * _UVWorldOffset;
			float2 uvPlanar = PeakPlanarUV(positionWS, normalWS, 0.1);
			float2 uvTop = positionWS.xz * 0.1;
		#if defined(_TRIPLANAR1_TRIPLANAR)
			uv1 = uvPlanar;
		#elif defined(_TRIPLANAR1_TOPDOWN)
			uv1 = uvTop;
		#else
			uv1 = uvMesh;
		#endif
		#if defined(_TRIPLANAR2_TRIPLANAR)
			uv2 = uvPlanar;
		#elif defined(_TRIPLANAR2_TOPDOWN)
			uv2 = uvTop;
		#else
			uv2 = uvMesh;
		#endif
		#if defined(_TRIPLANAR3_TRIPLANAR)
			uv3 = uvPlanar;
		#elif defined(_TRIPLANAR3_TOPDOWN)
			uv3 = uvTop;
		#else
			uv3 = uvMesh;
		#endif
			uv1 *= _UV1;
			uv2 *= _UV2;
			uv3 *= _UV3;
		}

		float VineLayerMask(float s, float flip, float2 remap, float strength)
		{
			s = (flip != 0.0) ? 1.0 - s : s;
			return smoothstep(remap.x, remap.y, s) * strength;
		}

		float3 VineMasks(float s1, float s2, float s3)
		{
			return float3(VineLayerMask(s1, _Flip1, _Remap1, _Color1.a),
			              VineLayerMask(s2, _Flip2, _Remap2, _Color2.a),
			              VineLayerMask(s3, _Flip3, _Remap3, _Color3.a));
		}

		float3 VineAlbedo(float3 m)
		{
			float3 c = lerp(_BaseColor.rgb, _Color1.rgb, m.x);
			c = lerp(c, _Color2.rgb, m.y);
			c = lerp(c, _Color3.rgb, m.z);
			c *= _Tint.rgb;
			return lerp(c, PeakHue(c, dot(m, _HueShifts.xyz)), _HueShiftStr);
		}

		// Vertex animation: break (both halves fall away), jitter (shake texture along _JitterDirection, stronger
		// in the open and in storms), hang (sag in the middle), sway, and the length scale. Object space.
		float3 VineDeform(float3 positionOS, float3 positionWS, float3 normalWS, float2 uv0, float uv1y)
		{
			float2 luv1, luv2, luv3;
			VineLayerUVs(uv0, positionWS, normalWS, luv1, luv2, luv3);
			float3 m = VineMasks(SAMPLE_TEXTURE2D_LOD(_Texture1, sampler_Texture1, luv1, 0).r,
			                     SAMPLE_TEXTURE2D_LOD(_Texture2, sampler_Texture2, luv2, 0).r,
			                     SAMPLE_TEXTURE2D_LOD(_Texture3, sampler_Texture3, luv3, 0).r);
			float3 albedo = VineAlbedo(m);

			float invLength = 1.0 / _LengthScale;
			float t = uv1y * invLength; // 0 at the root, 1 at the tip

			// break (the graph adds the colour into this offset; kept as compiled)
			float3 breakBase = albedo * (1.0 - _BreakAmount) * 2.0;
			float r = 1.0 - t;
			float3 breakOffset = (_BreakPoint >= t) ? breakBase + t * t * float3(0.0, -40.0, -100.0)
			                                        : breakBase + r * r * float3(0.0, 40.0, -100.0);
			float breakFade = PeakSmooth01(saturate(_BreakAmount * 2.0));

			// jitter
			float exposure = PeakSmooth01(saturate((PeakCSampleLightVolumeLod(positionWS + normalWS * 2.0).a - 0.2) * 5.0));
			float jitterStrength = GlobalWind * exposure + _JitterAmount;
			float jitterSample = SAMPLE_TEXTURE2D_LOD(_JitterTexture, sampler_JitterTexture, (_TimeParameters.x * _JitterSpeed + t).xx, 0).r;
			float3 jitter = (jitterSample * 2.0 - 1.0) * _JitterScale * _JitterDirection * jitterStrength * (r * t);

			// hang: 0 at the ends, 1 in the middle
			float hangShape = 1.0 - 2.0 * abs(0.5 - lerp(saturate(2.0 * t), saturate(2.0 * t - 1.0), t));
			float3 hang = mul((float3x3)GetWorldToObjectMatrix(), float3(0.0, 1.0, 0.0)) * (hangShape * _Hang * 0.5);

			float3 offset = breakOffset * breakFade + jitter + hang;
			offset += positionOS * (invLength - 1.0); // (world -> object round trip of the position in the original)
			offset += float3(_SwayAmount, 0.0, 0.0) * sin(_TimeParameters.x * 0.5) * hangShape;
			return positionOS + offset;
		}

		struct VineSurface
		{
			float3 m;
			float3 albedo;
			float4 shapeTex;
			float alpha;
		};

		VineSurface VineGetSurface(float2 uv0, float uv1y, float3 positionWS, float3 normalWS, float vertexR)
		{
			VineSurface o;
			float2 luv1, luv2, luv3;
			VineLayerUVs(uv0, positionWS, normalWS, luv1, luv2, luv3);
			o.m = VineMasks(SAMPLE_TEXTURE2D(_Texture1, sampler_Texture1, luv1).r,
			                SAMPLE_TEXTURE2D(_Texture2, sampler_Texture2, luv2).r,
			                SAMPLE_TEXTURE2D(_Texture3, sampler_Texture3, luv3).r);
			o.albedo = VineAlbedo(o.m);

			// UV wind on the shape texture
			float wind = PeakCSimpleNoise(positionWS.xz + _TimeParameters.x, 1.0) * _UVWindAmount * vertexR;
			o.shapeTex = SAMPLE_TEXTURE2D(_Shape, sampler_Shape, uv0 + wind / PeakCObjectScaleXY());
		#if defined(_USESIMPLEMASK_ON)
			float shape = o.shapeTex.a;
		#else
			float shape = o.shapeTex.r - min(length(0.5 - uv0) * 1.5, 1.0) + 1.0;
			shape = max((uv0.x + uv0.y <= 0.01) ? 1.0 : 0.0, shape);
		#endif

			// break gap around the middle, tip cut-off
			float t = uv1y / _LengthScale;
			float gap = _BreakAmount * 0.5 + 0.5;
			float keep = ((1.0 - gap >= t) ? 1.0 : 0.0) + ((t >= gap) ? 1.0 : 0.0);
			float breakFade = PeakSmooth01(saturate(_BreakAmount * 5.0));
			float alpha = saturate(lerp(1.0, o.albedo.r, breakFade) * keep) * shape;
			o.alpha = alpha * ((1.01 >= t) ? 1.0 : 0.0);
			return o;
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
				float4 uv1 : TEXCOORD1;
				float4 color : COLOR;
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 uv : TEXCOORD2; // xy = uv0, z = uv1.y, w = vertex colour r
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
				float3 normalWS = TransformObjectToWorldNormal(v.normalOS);
				float3 deformedOS = VineDeform(v.positionOS.xyz, positionWS, normalWS, v.uv0.xy, v.uv1.y);
				o.positionWS = TransformObjectToWorld(deformedOS);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = normalWS;
				o.uv = float4(v.uv0.xy, v.uv1.y, v.color.r);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				float3 positionWS = i.positionWS;
				float3 normalGeo = SafeNormalize(i.normalWS);
				VineSurface s = VineGetSurface(i.uv.xy, i.uv.z, positionWS, normalGeo, i.uv.w);
				PeakAlphaClip(s.alpha, _AlphaClip);

				float height = s.m.x * _Height1 + s.m.y * _Height2 + s.m.z * _Height3;
				float3 normalWS = PeakCNormalFromHeight(height, positionWS, normalGeo, 0.015);
				float3 viewDirWS = PeakViewDirWS(positionWS);

				float smoothness = lerp(_BaseSmooth, _Smooth1, s.m.x);
				smoothness = lerp(smoothness, _Smooth2, s.m.y);
				smoothness = lerp(smoothness, _Smooth3, s.m.z);

				PeakMainLight light = PeakGetMainLight(positionWS);
				float NdotL = dot(normalWS, light.direction);
				float diffuse = PeakWrapDiffuse(NdotL, light.atten);
				float D = PeakSpecularD(normalWS, light.direction, viewDirWS, smoothness);
				float3 lighting = PeakMainLightSpecular(D, 0.0, _SpecularPower, _AddSpecular, _NoShadowSpec, diffuse, light);
				lighting += PeakAdditionalLights(positionWS, normalWS, smoothness);
				lighting += PeakSampleLightVolume(positionWS + normalGeo * 2.0).rgb;
			#if defined(_USESIMPLEMASK_ON)
				lighting *= s.shapeTex.rgb;
			#endif

				float3 color = lighting * s.albedo;
				float rim = PeakRim(i.positionCS.xy, positionWS, light.direction, smoothness);
				color += s.albedo * rim * light.color * PeakRimShade(light.atten, dot(normalGeo, light.direction));

				return half4(color, (_AlphaToMaskAvailable != 0.0) ? s.alpha : 1.0);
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
			#pragma shader_feature_local _TRIPLANAR1_UV _TRIPLANAR1_TRIPLANAR _TRIPLANAR1_TOPDOWN
			#pragma shader_feature_local _TRIPLANAR2_UV _TRIPLANAR2_TRIPLANAR _TRIPLANAR2_TOPDOWN
			#pragma shader_feature_local _TRIPLANAR3_UV _TRIPLANAR3_TRIPLANAR _TRIPLANAR3_TOPDOWN
			#pragma shader_feature_local _USESIMPLEMASK_ON
			#pragma multi_compile_instancing

			float3 _LightDirection;
			float3 _LightPosition;

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 uv1 : TEXCOORD1; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float4 uv : TEXCOORD2; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
				float3 normalWS = TransformObjectToWorldNormal(v.normalOS);
				float3 deformedWS = TransformObjectToWorld(VineDeform(v.positionOS.xyz, positionWS, normalWS, v.uv0.xy, v.uv1.y));
			#if defined(_CASTING_PUNCTUAL_LIGHT_SHADOW)
				float3 lightDirectionWS = normalize(_LightPosition - deformedWS);
			#else
				float3 lightDirectionWS = _LightDirection;
			#endif
				o.positionCS = ApplyShadowClamping(TransformWorldToHClip(ApplyShadowBias(deformedWS, normalWS, lightDirectionWS)));
				o.positionWS = positionWS; // the original's fragment program reads the undeformed position here
				o.normalWS = normalWS;
				o.uv = float4(v.uv0.xy, v.uv1.y, v.color.r);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				VineSurface s = VineGetSurface(i.uv.xy, i.uv.z, i.positionWS, SafeNormalize(i.normalWS), i.uv.w);
				PeakAlphaClip(s.alpha, _AlphaClip);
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
			#pragma shader_feature_local _TRIPLANAR1_UV _TRIPLANAR1_TRIPLANAR _TRIPLANAR1_TOPDOWN
			#pragma shader_feature_local _TRIPLANAR2_UV _TRIPLANAR2_TRIPLANAR _TRIPLANAR2_TOPDOWN
			#pragma shader_feature_local _TRIPLANAR3_UV _TRIPLANAR3_TRIPLANAR _TRIPLANAR3_TOPDOWN
			#pragma shader_feature_local _USESIMPLEMASK_ON
			#pragma multi_compile_instancing

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 uv1 : TEXCOORD1; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float4 uv : TEXCOORD2; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
				float3 normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.positionCS = TransformWorldToHClip(TransformObjectToWorld(VineDeform(v.positionOS.xyz, positionWS, normalWS, v.uv0.xy, v.uv1.y)));
				o.positionWS = positionWS;
				o.normalWS = normalWS;
				o.uv = float4(v.uv0.xy, v.uv1.y, v.color.r);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				VineSurface s = VineGetSurface(i.uv.xy, i.uv.z, i.positionWS, SafeNormalize(i.normalWS), i.uv.w);
				PeakAlphaClip(s.alpha, _AlphaClip);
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
			#pragma shader_feature_local _TRIPLANAR1_UV _TRIPLANAR1_TRIPLANAR _TRIPLANAR1_TOPDOWN
			#pragma shader_feature_local _TRIPLANAR2_UV _TRIPLANAR2_TRIPLANAR _TRIPLANAR2_TOPDOWN
			#pragma shader_feature_local _TRIPLANAR3_UV _TRIPLANAR3_TRIPLANAR _TRIPLANAR3_TOPDOWN
			#pragma shader_feature_local _USESIMPLEMASK_ON
			#pragma multi_compile_instancing

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 uv1 : TEXCOORD1; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float4 uv : TEXCOORD2; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
				float3 normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.positionCS = TransformWorldToHClip(TransformObjectToWorld(VineDeform(v.positionOS.xyz, positionWS, normalWS, v.uv0.xy, v.uv1.y)));
				o.positionWS = positionWS;
				o.normalWS = normalWS;
				o.uv = float4(v.uv0.xy, v.uv1.y, v.color.r);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				float3 normalWS = SafeNormalize(i.normalWS);
				VineSurface s = VineGetSurface(i.uv.xy, i.uv.z, i.positionWS, normalWS, i.uv.w);
				clip(s.alpha - _AlphaClip); // this pass clips without the alpha-to-coverage path
				return half4(normalWS, 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
