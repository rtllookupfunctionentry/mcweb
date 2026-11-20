// W/Peak_Glass: translated from PEAK's D3D11 programs (Shader Graph, Unlit target with
// PEAK's own lighting, a refracted Scene Color read and PEAK's sky-fog subgraph).
// Differences from the original:
//  - DBuffer decals (_DBUFFER_MRT3) left out, as are Forward+ / DOTS variants.
//  - Additional lights: the original loops the Forward+ light lists; here the same per-light
//    math runs over URP's per-object lights under _ADDITIONAL_LIGHTS.
//  - Scene colour / screen position through URP's SampleSceneColor / GetNormalizedScreenSpaceUV
//    (needs the Opaque Texture on in the URP asset, as the original does).
//  - MotionVectors pass left out.
Shader "W/Peak_Glass" {
	Properties {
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
		_Opacity ("Opacity", Range(0, 1)) = 1
		_VertexGhost ("VertexGhost", Float) = 0
		_FresnelPower ("FresnelPower", Float) = 5
		_FresnelScale ("FresnelScale", Float) = 1
		_SphereFrenel ("SphereFrenel", Range(0, 1)) = 0
		_InnerGlowPower ("Inner Glow Power", Float) = 0
		_InnerGlowIntensity ("Inner Glow Intensity", Range(0, 1)) = 0
		_TransparencyDistortion ("Transparency Distortion", Float) = 0.1
		_MinTransparency ("Min Transparency", Range(0, 1)) = 0
		_MaxTransparency ("Max Transparency", Range(0, 1)) = 1
		_SpecularPower ("Specular Power", Float) = 0
		_SpecularIntensity ("Specular Intensity", Float) = 0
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
			float4 _Color3;
			float4 _BaseTexture_ST;
			float4 _Color21;
			float4 _Tint;
			float4 _HueShifts1;
			float4 _Color1;
			float2 _Remap2;
			float2 _MoveAmount1;
			float2 _Remap3;
			float2 _MoveAmount3;
			float2 _Remap1;
			float2 _MoveAmount2;
			float _HueStr2;
			float _HueStr1;
			float _BaseTexAmount;
			float _SphereFrenel;
			float _MinTransparency;
			float _InnerGlowIntensity;
			float _SpecularPower;
			float _NoShadowSpec;
			float _AddSpecular;
			float _BaseMetallic;
			float _FresnelScale;
			float _FresnelPower;
			float _SpecularIntensity;
			float _Interactable;
			float _MaxTransparency;
			float _InnerGlowPower;
			float _BaseSmooth;
			float _UV3;
			float _VertexGhost;
			float _Smooth1;
			float _Flip1;
			float _TopDown1On;
			float _Triplanar1On;
			float _ViewDirBlend;
			float _UseUV2;
			float _UV1;
			float _Smooth2;
			float _Mask1;
			float _Flip2;
			float _TopDown2On;
			float _Triplanar2On;
			float _UV2;
			float _Smooth3;
			float _Flip3;
			float _TopDown3On;
			float _Triplanar3On;
			float _TransparencyDistortion;
			float _Opacity;
		CBUFFER_END

		TEXTURE2D(_BaseTexture); SAMPLER(sampler_BaseTexture);
		TEXTURE2D(_Texture1); SAMPLER(sampler_Texture1);
		TEXTURE2D(_Texture2); SAMPLER(sampler_Texture2);
		TEXTURE2D(_Texture3); SAMPLER(sampler_Texture3);

		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareOpaqueTexture.hlsl"
		#include "Assets/MCWeb/Shaders/PeakSurfaceB.hlsl"
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, Zero Zero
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
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 uv0 : TEXCOORD2;
				float4 uv1 : TEXCOORD3;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xyz, 0);
				o.uv1 = float4(v.uv1.xy, 0, 0);
				return o;
			}

			float4 frag(Varyings i, FRONT_FACE_TYPE frontFace : FRONT_FACE_SEMANTIC) : SV_Target {
				bool isFront = IS_FRONT_VFACE(frontFace, true, false);
				float3 n = normalize(i.normalWS);
				float3 viewDir = GetWorldSpaceNormalizeViewDir(i.positionWS);

				float vb = PeakB_ViewBlend(n, viewDir) * _ViewDirBlend;
				float2 uvPlanar = PeakB_PlanarUV(i.positionWS, n, 0.1) + vb;
				float2 uvMesh = ((_UseUV2 != 0) ? i.uv1.xy : i.uv0.xy) + vb;
				float2 uvTop = i.positionWS.xz + vb;

				float m2 = PeakB_LayerMask(TEXTURE2D_ARGS(_Texture2, sampler_Texture2), uvMesh, uvPlanar, uvTop,
					_Triplanar2On, _TopDown2On, _UV2, _MoveAmount2, _Flip2, _Remap2, _Color21.a);
				float m1 = PeakB_LayerMask(TEXTURE2D_ARGS(_Texture1, sampler_Texture1), uvMesh, uvPlanar, uvTop,
					_Triplanar1On, _TopDown1On, _UV1, _MoveAmount1, _Flip1, _Remap1, _Color1.a);
				m2 = (_Mask1 != 0) ? m2 * m1 : m2;
				float3 baseTex = SAMPLE_TEXTURE2D(_BaseTexture, sampler_BaseTexture, i.uv0.xy * _BaseTexture_ST.xy + _BaseTexture_ST.zw).rgb;
				float3 col = lerp(_BaseColor.rgb, baseTex * _BaseColor.rgb, _BaseTexAmount);
				col = lerp(col, _Color1.rgb, m1);
				col = lerp(col, _Color21.rgb, m2);
				float m3 = PeakB_LayerMask(TEXTURE2D_ARGS(_Texture3, sampler_Texture3), uvMesh, uvPlanar, uvTop,
					_Triplanar3On, _TopDown3On, _UV3, _MoveAmount3, _Flip3, _Remap3, _Color3.a);
				col = lerp(col, _Color3.rgb, m3);
				col *= _Tint.rgb;

				float4 lv = PeakB_LightVolume(i.positionWS, n);
				float hue = m1 * _HueShifts1.x + m2 * _HueShifts1.y + m3 * _HueShifts1.z
					+ PeakB_DarkFactor(lv.a) * _HueStr2;
				float3 albedo = lerp(col, PeakB_Hue(col, hue), _HueStr1);

				float smooth = lerp(_BaseSmooth, _Smooth1, m1);
				smooth = lerp(smooth, _Smooth2, m2);
				smooth = lerp(smooth, _Smooth3, m3);

				// refracted scene colour seen through the glass
				float2 viewN = mul((float3x3)UNITY_MATRIX_V, n).xy;
				float2 suv = GetNormalizedScreenSpaceUV(i.positionCS) + (smooth + viewN) * _TransparencyDistortion;
				float3 behind = saturate(albedo * (SampleSceneColor(suv) + 0.169811));

				// inner glow: facing ratio against a blend of sphere and surface normal
				float3 objectPos = float3(UNITY_MATRIX_M._m03, UNITY_MATRIX_M._m13, UNITY_MATRIX_M._m23);
				float3 glowN = lerp(normalize(i.positionWS - objectPos), n, _SphereFrenel);
				float facing = saturate(dot(viewDir, glowN));
				facing = isFront ? facing : 1.0 - facing;
				float glow = saturate(pow(facing, _InnerGlowPower + 1.0 - lv.r) * _InnerGlowIntensity);
				float transp = glow * (1.0 - _MinTransparency) + _MinTransparency;
				float3 transmit = albedo * lerp(behind, 1.0, transp);

				// reflection highlight
				float3 R = reflect(-viewDir, n);
				float3 lp = _MainLightPosition.xyz;
				float3 L = lp * rsqrt(max(dot(lp, lp), 0.0));
				float NdotV1 = 1.0 - dot(n, viewDir);
				float f2 = NdotV1 * NdotV1;
				float fres5 = saturate(NdotV1 * f2 * f2);
				float fresnel = saturate(pow(NdotV1, _FresnelPower) * _FresnelScale);
				float reflSpec = min(pow(saturate(dot(L, normalize(R) + smooth) + (isFront ? fres5 : 1.0 - fres5)), _SpecularPower), 1.0);

				float3 lit = albedo * reflSpec * lv.rgb + smooth * reflSpec;
				lit *= _SpecularIntensity;
				float3 c = _MainLightColor.rgb;
				float mx = max(max(c.y, c.x), c.z) + 1e-7;
				float3 lightTint = c / mx;
				lit *= lightTint;

				float rough = 1.0 - smooth;
				rough = clamp(rough * rough, 0.001, 1.0);
				float Dp, atten;
				float3 light = PeakB_MainLightEx(i.positionWS, n, viewDir, rough, _BaseMetallic,
					_SpecularPower, _AddSpecular, _NoShadowSpec, Dp, atten);
				light += PeakB_AdditionalLights(i.positionWS, n, 0.0); // this graph feeds smoothness 0 to the light loop
				light += isFront ? fresnel : 1.0 - fresnel;
				light += lv.rgb;
				float sun = pow(saturate(dot(-L, smooth * 0.2 + viewDir)), 10.0);
				light += lightTint * sun * mx * atten * smooth;
				lit += transmit * light;

				PeakBFog fog = PeakB_Fog(i.positionWS, n, viewDir, lv, false, 0.0);
				lit = lerp(lit, fog.color, fog.amount);
				lit *= 1.0 - _MainLightPosition.w;
			#if defined(_INTERACTABLE_ON)
				lit += PeakB_InteractableGlow(i.positionCS, i.positionWS, n) * _Interactable * PeakB_InteractableColor;
			#endif

				// alpha: fresnel opacity, ghosting near the camera, PEAK's fog sphere
				float3 toCam = _WorldSpaceCameraPos.xyz - i.positionWS;
				float ghost = PeakB_Smooth01(saturate((length(toCam.xz) - 1.0) * 4.999999));
				ghost = _VertexGhost * (ghost - 1.0) + 1.0;
				float fresA = isFront ? fresnel : 1.0 - fresnel;
				float alpha = lerp(fresA, 1.0, _MaxTransparency);
				float sphere = PeakB_FogSphereAlpha(i.positionWS);
				return float4(lit, ghost * alpha * sphere * _Opacity);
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
