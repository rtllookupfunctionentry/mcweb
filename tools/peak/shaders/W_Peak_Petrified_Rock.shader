Shader "W/Peak_Petrified_Rock" {
	Properties {
		[HideInInspector] _Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
		_VertexColorAmount ("Vertex Color Amount", Range(0, 1)) = 1
		_SpecularPower ("Specular Power", Float) = 1
		_AddSpecular ("Add Specular", Float) = 0
		_NoShadowSpec ("No Shadow Spec", Float) = 0
		[Toggle] _DebugTopSurface ("Debug Top Surface", Float) = 0
		_Metallic ("Metallic", Range(0, 1)) = 1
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
		[Toggle] _FlipCavityMap ("Flip Cavity Map", Float) = 1
		[RemapSliders] _CavityMapTightness ("Cavity Map Tightness", Vector) = (0,0,0,0)
		_SparkleAmount ("Sparkle Amount", Float) = 0
		[Header(Sparkle)] _SparkleTex ("Sparkle Tex", 2D) = "white" {}
		_SparkleSize ("Sparkle Size", Float) = 22
		[RemapSliders] _SparkleSmoothstep1 ("Sparkle Smoothstep", Vector) = (0,1,0,0)
		[RemapSliders] _SparkleRangeSmoothstep ("Sparkle Range Smoothstep", Vector) = (0,1,0,0)
		[RemapSliders] _CavityMapGlowSmoothstep ("Cavity Map Glow Smoothstep", Vector) = (0,0,0,0)
		[RemapSliders] _CavityMapGlowFresnelSmoothstep ("Cavity Map Glow Fresnel Smoothstep", Vector) = (0,1,0,0)
		[HDR] _CavityMapGlow ("Cavity Map Glow", Vector) = (0,0,0,0)
		_Petrify ("Petrify", Range(0, 1)) = 0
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
			float4 _BaseTexture_ST;
			float4 _HueShifts1;
			float4 _CavityMapGlow;
			float4 _Color21;
			float4 _Color3;
			float4 _Color1;
			float4 _BaseColor;
			float2 _UnusedField128; // unnamed fields (@128, @244, @248, @344) are never read by any pass
			float2 _MoveAmount3;
			float2 _MoveAmount1;
			float2 _CavityMapTightness;
			float2 _Remap2;
			float2 _Remap1;
			float2 _CavityMapGlowFresnelSmoothstep;
			float2 _MoveAmount2;
			float2 _CavityMapGlowSmoothstep;
			float2 _Remap3;
			float _HueStr2;
			float _HueStr1;
			float _AddSpecular;
			float _SpecularPower;
			float _NoShadowSpec;
			float _Metallic;
			float _VertexColorAmount;
			float _UnusedField244;
			float _UnusedField248;
			float _FlipCavityMap;
			float _DebugTopSurface;
			float _BaseSmooth;
			float _UV3;
			float _Triplanar3On;
			float _Smooth1;
			float _Flip1;
			float _TopDown1On;
			float _Triplanar1On;
			float _ViewDirBlend;
			float _UseUV2;
			float _UV1;
			float _BaseTexAmount;
			float _Smooth2;
			float _Flip2;
			float _TopDown2On;
			float _Triplanar2On;
			float _UV2;
			float _Smooth3;
			float _Flip3;
			float _TopDown3On;
			float _Mask1;
			float _Petrify;
			float _UnusedField344;
			float _Cutoff;
		CBUFFER_END

		TEXTURE2D(_Texture1); SAMPLER(sampler_Texture1);
		TEXTURE2D(_Texture2); SAMPLER(sampler_Texture2);
		TEXTURE2D(_Texture3); SAMPLER(sampler_Texture3);
		TEXTURE2D(_BaseTexture); SAMPLER(sampler_BaseTexture);
		TEXTURE2D(_SparkleTex); SAMPLER(sampler_SparkleTex); // declared property, not sampled by the original

		float PetrifiedLayerMask(TEXTURE2D_PARAM(tex, samp), float2 uv, float flip, float2 remap, float strength)
		{
			float m = SAMPLE_TEXTURE2D(tex, samp, uv).r;
			m = (flip != 0.0) ? 1.0 - m : m;
			return smoothstep(remap.x, remap.y, m) * strength;
		}

		// The three mask layers (same set-up as W/Peak_Standard). Every pass computes them: the petrify
		// dissolve clips where smoothness + _Petrify < 1.
		void PetrifiedLayers(float3 positionWS, float3 normalWS, float2 uv0, float2 uv1, out float m1, out float m2, out float m3)
		{
			float3 p = positionWS * 0.1;
			float2 uvTri = p.xy;
			uvTri = lerp(uvTri, p.zy, abs(normalWS.x) >= abs(normalWS.z) ? 1.0 : 0.0);
			uvTri = lerp(uvTri, p.xz, abs(normalWS.y) >= 0.7 ? 1.0 : 0.0);
			float3 V = GetWorldSpaceNormalizeViewDir(positionWS);
			float f = 1.0 - dot(normalWS, V);
			float uvShift = (1.0 - saturate(f * f * f * f * f)) * _ViewDirBlend;
			uvTri += uvShift;
			float2 uvMesh = ((_UseUV2 != 0.0) ? uv1 : uv0) + uvShift;
			float2 uvTop = positionWS.xz + uvShift;
			float t = _TimeParameters.x;

			float2 uvA = (_TopDown1On != 0.0) ? uvTop : ((_Triplanar1On != 0.0) ? uvTri : uvMesh);
			m1 = PetrifiedLayerMask(TEXTURE2D_ARGS(_Texture1, sampler_Texture1), uvA * _UV1 + t * _MoveAmount1, _Flip1, _Remap1, _Color1.a);
			float2 uvB = (_TopDown2On != 0.0) ? uvTop : ((_Triplanar2On != 0.0) ? uvTri : uvMesh);
			m2 = PetrifiedLayerMask(TEXTURE2D_ARGS(_Texture2, sampler_Texture2), uvB * _UV2 + t * _MoveAmount2, _Flip2, _Remap2, _Color21.a);
			m2 = (_Mask1 != 0.0) ? m1 * m2 : m2;
			float2 uvC = (_TopDown3On != 0.0) ? uvTop : ((_Triplanar3On != 0.0) ? uvTri : uvMesh);
			m3 = PetrifiedLayerMask(TEXTURE2D_ARGS(_Texture3, sampler_Texture3), uvC * _UV3 + t * _MoveAmount3, _Flip3, _Remap3, _Color3.a);
		}

		float PetrifiedSmoothness(float m1, float m2, float m3)
		{
			float s = lerp(_BaseSmooth, _Smooth1, m1);
			s = lerp(s, _Smooth2, m2);
			return lerp(s, _Smooth3, m3);
		}

		float PetrifiedAlpha(float smoothness)
		{
			return (smoothness + _Petrify >= 1.0) ? 1.0 : 0.0;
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
			#pragma multi_compile_instancing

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
				float4 uv12 : TEXCOORD4;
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

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				float3 positionWS = i.positionWS;
				float3 n = SafeNormalize(i.normalWS);
				float3 V = PeakViewDirWS(positionWS);

				float m1, m2, m3;
				PetrifiedLayers(positionWS, n, i.uv0.xy, i.uv12.xy, m1, m2, m3);
				float smoothness = PetrifiedSmoothness(m1, m2, m3);
				float alpha = PetrifiedAlpha(smoothness);
				PeakAlphaClip(alpha, _Cutoff);

				float dist = length(_WorldSpaceCameraPos.xyz - positionWS);
				float4 lv = PeakSampleLightVolume(positionWS + n * 2.0);
				float f = 1.0 - dot(n, V);

				float3 baseTex = SAMPLE_TEXTURE2D(_BaseTexture, sampler_BaseTexture, i.uv0.xy * _BaseTexture_ST.xy + _BaseTexture_ST.zw).rgb;
				float3 albedo = lerp(_BaseColor.rgb, baseTex * _BaseColor.rgb, _BaseTexAmount);
				albedo = lerp(albedo, _Color1.rgb, m1);
				albedo = lerp(albedo, _Color21.rgb, m2);
				albedo = lerp(albedo, _Color3.rgb, m3);
				albedo *= _Tint.rgb;
				float hueOffset = m1 * _HueShifts1.x + m2 * _HueShifts1.y + m3 * _HueShifts1.z + PeakLightVolumeCavity(lv.a) * _HueStr2;
				albedo = lerp(albedo, PeakHue(albedo, hueOffset), _HueStr1);

				PeakMainLight light = PeakGetMainLight(positionWS);
				float NdotL = dot(n, light.direction);
				float diffuse = PeakWrapDiffuse(NdotL, light.atten);
				float D = PeakSpecularD(n, light.direction, V, smoothness);
				float3 lighting = PeakMainLightSpecular(D, _Metallic, _SpecularPower, _AddSpecular, _NoShadowSpec, diffuse, light);
				lighting += PeakAdditionalLights(positionWS, n, smoothness);
				lighting += lv.rgb;
				float3 lit = albedo * lighting * lerp(1.0, i.color.r, _VertexColorAmount);

				// the fog is only part of the "Debug Top Surface" view in this graph
				float3 color = lit;
				if (_DebugTopSurface != 0.0)
				{
					PeakFogResult fog = PeakFog(positionWS, n, V, lv, false);
					float topBand = PeakSmooth01(saturate((n.y - 0.6) * 20.000019));
					color = saturate(lerp(lit, fog.color, fog.amount) + topBand * float3(0.004207, 0.393621, 0.078497));
				}

				// fresnel rim (RimFresnelIntensity), faded in past 22 m
				float rimF = min(pow(f, (smoothness * 0.8 + 0.2) * 22.0) * 5.0, 1.0);
				float3 rimFresnel = light.hue * rimF * light.intensity * RimFresnelIntensity * min(smoothstep(22.0, 55.0, dist), 1.0);
				color += rimFresnel * rimFresnel * albedo * rimFresnel;

				// screen-space rim (half strength here)
				float rim = PeakRim(i.positionCS.xy, positionWS, light.direction, smoothness);
				color += albedo * rim * light.color * PeakRimShade(light.atten, NdotL) * 0.5;

				// cavity glow
				float cavity = smoothstep(_CavityMapTightness.x, _CavityMapTightness.y, saturate((lv.r + lv.g + lv.b) * 0.333333));
				cavity = (_FlipCavityMap != 0.0) ? cavity : 1.0 - cavity;
				float glowMask = 1.0 - smoothstep(_CavityMapGlowSmoothstep.x, _CavityMapGlowSmoothstep.y, cavity * 0.1);
				float fresnel2 = 1.0 - min(pow(f, 1.09) * 1.43, 1.0);
				glowMask *= smoothstep(_CavityMapGlowFresnelSmoothstep.x, _CavityMapGlowFresnelSmoothstep.y,
					(albedo.r + albedo.g + albedo.b) * fresnel2 * 0.333333);
				color += glowMask * _CavityMapGlow.rgb * (NdotL * 0.5 + 0.5) * _CavityMapGlow.a;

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
			#define PEAK_NO_FOG
			#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"

			float3 _LightDirection;
			float3 _LightPosition;

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 uv1 : TEXCOORD1; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float4 uv01 : TEXCOORD2; UNITY_VERTEX_INPUT_INSTANCE_ID };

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
				o.uv01 = float4(v.uv0.xy, v.uv1.xy);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				float m1, m2, m3;
				PetrifiedLayers(i.positionWS, i.normalWS, i.uv01.xy, i.uv01.zw, m1, m2, m3);
				PeakAlphaClip(PetrifiedAlpha(PetrifiedSmoothness(m1, m2, m3)), _Cutoff);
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

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 uv1 : TEXCOORD1; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float4 uv01 : TEXCOORD2; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv01 = float4(v.uv0.xy, v.uv1.xy);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				float m1, m2, m3;
				PetrifiedLayers(i.positionWS, i.normalWS, i.uv01.xy, i.uv01.zw, m1, m2, m3);
				PeakAlphaClip(PetrifiedAlpha(PetrifiedSmoothness(m1, m2, m3)), _Cutoff);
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

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 uv1 : TEXCOORD1; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float3 normalWS : TEXCOORD1; float4 uv01 : TEXCOORD2; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv01 = float4(v.uv0.xy, v.uv1.xy);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				float m1, m2, m3;
				PetrifiedLayers(i.positionWS, i.normalWS, i.uv01.xy, i.uv01.zw, m1, m2, m3);
				clip(PetrifiedAlpha(PetrifiedSmoothness(m1, m2, m3)) - _Cutoff);
				return half4(normalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
