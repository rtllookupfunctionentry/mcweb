Shader "W/Peak_Ice" {
	Properties {
		[HideInInspector] _Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
		_SpecularPower ("Specular Power", Float) = 1
		_AddSpecular ("Add Specular", Float) = 0
		_NoShadowSpec ("No Shadow Spec", Float) = 0
		[Toggle( _USELOCALTOPCOLOR_ON )] _UseLocalTopColor ("Use Local Top Color", Float) = 0
		_LocalTopDirection ("Local Top Direction", Vector) = (0,0,0,0)
		_TriplanarScale ("Triplanar Scale", Float) = 1
		_TopColorTex ("Top Color Tex", 2D) = "white" {}
		[RemapSliders] _TopColorRemap ("Top Color Remap", Vector) = (0,0,0,0)
		_TopColorTexInfuence ("Top Color Tex Infuence", Float) = 1
		_TopColorTexScale ("Top Color Tex Scale", Float) = 1
		_TopColorAlpha ("Top Color Alpha", Range(0, 1)) = 0
		_TopColor ("Top Color", Vector) = (0.02118193,0.6415094,0.2101335,0)
		_TopColorSecondary ("Top Color Secondary", Vector) = (0.02118193,0.6415094,0.2101335,0)
		_CavityTopColorAlpha ("Cavity Top Color Alpha", Range(0, 1)) = 0
		_CavityTopColor ("Cavity Top Color", Vector) = (0.02118193,0.6415094,0.2101335,0)
		_CavityTopColorSecondary ("Cavity Top Color Secondary", Vector) = (0.02118193,0.6415094,0.2101335,0)
		_SnowPuff ("Snow Puff", Float) = 0
		[RemapSliders] _SpecularTightness ("Specular Tightness", Vector) = (0,0,0,0)
		[Toggle] _DebugTopSurface ("Debug Top Surface", Float) = 0
		_SpecularAmount ("Specular Amount", Float) = 0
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
		[Header(Sparkle)] _SparkleTex ("Sparkle Tex", 2D) = "white" {}
		[RemapSliders] _SparkleRangeSmoothstep ("Sparkle Range Smoothstep", Vector) = (0,1,0,0)
		[RemapSliders] _SparkleSmoothstep1 ("Sparkle Smoothstep", Vector) = (0,1,0,0)
		_SparkleSize ("Sparkle Size", Float) = 22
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
			float4 _TopColor;
			float4 _TopColorSecondary;
			float4 _Color3;
			float4 _Color21;
			float4 _BaseTexture_ST;
			float4 _CavityTopColorSecondary;
			float4 _Color1;
			float4 _CavityTopColor;
			float3 _LocalTopDirection;
			float2 _Remap2;
			float2 _MoveAmount2;
			float2 _TopColorRemap;
			float2 _MoveAmount3;
			float2 _SpecularTightness;
			float2 _SparkleSmoothstep1;
			float2 _Remap3;
			float2 _MoveAmount1;
			float2 _SparkleRangeSmoothstep;
			float2 _Remap1;
			float _UseUV2;
			float _TopColorTexInfuence;
			float _HueStr2;
			float _HueStr1;
			float _BaseSmooth;
			float _Smooth1;
			float _TopColorAlpha;
			float _Smooth2;
			float _SpecularPower;
			float _NoShadowSpec;
			float _AddSpecular;
			float _TopColorTexScale;
			float _SpecularAmount;
			float _TriplanarScale;
			float _Smooth3;
			float _CavityTopColorAlpha;
			float _UV3;
			float _Triplanar3On;
			float _Mask1;
			float _ViewDirBlend;
			float _Flip2;
			float _TopDown2On;
			float _Triplanar2On;
			float _SparkleSize;
			float _UV1;
			float _Triplanar1On;
			float _Flip1;
			float _BaseTexAmount;
			float _DebugTopSurface;
			float _SnowPuff;
			float _Flip3;
			float _TopDown3On;
			float _TopDown1On;
			float _UV2;
			float _UnusedField408; // unnamed field at byte 408 in the original (never read)
			float _Cutoff;
		CBUFFER_END

		TEXTURE2D(_BaseTexture); SAMPLER(sampler_BaseTexture);
		TEXTURE2D(_Texture1); SAMPLER(sampler_Texture1);
		TEXTURE2D(_Texture2); SAMPLER(sampler_Texture2);
		TEXTURE2D(_Texture3); SAMPLER(sampler_Texture3);
		TEXTURE2D(_TopColorTex); SAMPLER(sampler_TopColorTex);
		TEXTURE2D(_SparkleTex); SAMPLER(sampler_SparkleTex);

		// Ice has no fog; every pass shares the light volume (snow puff) and PEAK's lighting helpers.
		#define PEAK_NO_FOG
		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"

		// "Up" for the top colour: world normal Y, or (_USELOCALTOPCOLOR_ON) the object normal along _LocalTopDirection.
		float IceUp(float3 normalWS, float3 normalOS)
		{
		#if defined(_USELOCALTOPCOLOR_ON)
			return dot(normalOS, normalize(_LocalTopDirection));
		#else
			return normalWS.y;
		#endif
		}

		// 0..1, 1 in dark (cavity) spots of the light volume
		float IceCavity(float lightVolumeAlpha)
		{
			return PeakSmooth01(saturate((0.3 - saturate(lightVolumeAlpha)) * 9.999998));
		}

		// Snow puff: pushes the top-coloured part of the mesh out along the normal (vertex stage of every pass).
		float3 IceSnowPuff(float3 positionOS, float3 normalOS)
		{
			float3 positionWS = TransformObjectToWorld(positionOS);
			float3 n = TransformObjectToWorldNormal(normalOS);
			float2 uvTop = PeakPlanarUV(positionWS, n, _TriplanarScale) * _TopColorTexScale;
			float topTex = SAMPLE_TEXTURE2D_LOD(_TopColorTex, sampler_TopColorTex, uvTop, 0).r * _TopColorTexInfuence;
			float lvA = SAMPLE_TEXTURE3D_LOD(_LightMap, sampler_LightMap, PeakLightVolumeUVW(positionWS + n * 2.0), 0).a * _AmbienceStrength;
			lvA = lvA * (1.0 - _AmbienceMin) + _AmbienceMin;
			float topMask = smoothstep(_TopColorRemap.x, _TopColorRemap.y, IceUp(normalize(n), normalOS) + topTex);
			float topAlpha = lerp(_TopColorAlpha, _CavityTopColorAlpha, IceCavity(lvA));
			return positionOS + normalOS * (topAlpha * topMask) * _SnowPuff;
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
			#pragma shader_feature_local _USELOCALTOPCOLOR_ON
			#pragma multi_compile_instancing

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
				float3 normalOS : TEXCOORD5;
				float4 color : COLOR;
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionWS = TransformObjectToWorld(IceSnowPuff(v.positionOS.xyz, v.normalOS));
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xyz, 0);
				o.uv12 = float4(v.uv1.xy, v.uv2.xy);
				o.normalOS = v.normalOS;
				o.color = v.color;
				return o;
			}

			float IceLayerMask(TEXTURE2D_PARAM(tex, samp), float2 uv, float flip, float2 remap, float strength)
			{
				float m = SAMPLE_TEXTURE2D(tex, samp, uv).r;
				m = (flip != 0.0) ? 1.0 - m : m;
				return smoothstep(remap.x, remap.y, m) * strength;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				PeakAlphaClip(1.0, _Cutoff);

				float3 positionWS = i.positionWS;
				float3 n = SafeNormalize(i.normalWS);
				float3 V = PeakViewDirWS(positionWS);
				float dist = length(_WorldSpaceCameraPos.xyz - positionWS);
				float NdotV = dot(n, V);

				// layers (same UV set-up as W/Peak_Standard)
				float f = 1.0 - NdotV;
				float uvShift = (1.0 - saturate(f * f * f * f * f)) * _ViewDirBlend;
				float2 uvTri = PeakPlanarUV(positionWS, n, 0.1) + uvShift;
				float2 uvMesh = ((_UseUV2 != 0.0) ? i.uv12.xy : i.uv0.xy) + uvShift;
				float2 uvTop = positionWS.xz + uvShift;
				float t = _TimeParameters.x;

				float2 uvL2 = (_TopDown2On != 0.0) ? uvTop : ((_Triplanar2On != 0.0) ? uvTri : uvMesh);
				float m2 = IceLayerMask(TEXTURE2D_ARGS(_Texture2, sampler_Texture2), uvL2 * _UV2 + t * _MoveAmount2, _Flip2, _Remap2, _Color21.a);
				float2 uvL1 = (_TopDown1On != 0.0) ? uvTop : ((_Triplanar1On != 0.0) ? uvTri : uvMesh);
				float m1 = IceLayerMask(TEXTURE2D_ARGS(_Texture1, sampler_Texture1), uvL1 * _UV1 + t * _MoveAmount1, _Flip1, _Remap1, _Color1.a);
				m2 = (_Mask1 != 0.0) ? m1 * m2 : m2;
				float2 uvL3 = (_TopDown3On != 0.0) ? uvTop : ((_Triplanar3On != 0.0) ? uvTri : uvMesh);
				float m3 = IceLayerMask(TEXTURE2D_ARGS(_Texture3, sampler_Texture3), uvL3 * _UV3 + t * _MoveAmount3, _Flip3, _Remap3, _Color3.a);

				float3 baseTex = SAMPLE_TEXTURE2D(_BaseTexture, sampler_BaseTexture, i.uv0.xy * _BaseTexture_ST.xy + _BaseTexture_ST.zw).rgb;
				float3 albedo = lerp(_BaseColor.rgb, baseTex * _BaseColor.rgb, _BaseTexAmount);
				albedo = lerp(albedo, _Color1.rgb, m1);
				albedo = lerp(albedo, _Color21.rgb, m2);

				// top (snow) colour, with a cavity variant in dark spots of the light volume
				float topTex = SAMPLE_TEXTURE2D(_TopColorTex, sampler_TopColorTex, PeakPlanarUV(positionWS, n, _TriplanarScale) * _TopColorTexScale).r;
				float3 topColor = lerp(_TopColor.rgb, _TopColorSecondary.rgb, topTex * _TopColorSecondary.a);
				float3 cavityTopColor = lerp(_CavityTopColor.rgb, _CavityTopColorSecondary.rgb, topTex * _CavityTopColorSecondary.a);
				float4 lv = PeakSampleLightVolume(positionWS + n * 2.0);
				float lvA = saturate(lv.a);
				float cavity = IceCavity(lv.a);
				float darken = lerp(0.2, 1.0, PeakSmooth01(saturate((lvA - 0.1) * 4.0)));
				topColor = lerp(topColor, cavityTopColor, cavity);
				float topMask = smoothstep(_TopColorRemap.x, _TopColorRemap.y, topTex * _TopColorTexInfuence + IceUp(n, i.normalOS));
				float top = topMask * lerp(_TopColorAlpha, _CavityTopColorAlpha, cavity);
				albedo = lerp(albedo, topColor, top);
				albedo = lerp(albedo, _Color3.rgb, m3);
				albedo *= _Tint.rgb;
				float hueOffset = m1 * _HueShifts1.x + m2 * _HueShifts1.y + m3 * _HueShifts1.z + PeakLightVolumeCavity(lv.a) * _HueStr2;
				albedo = lerp(albedo, PeakHue(albedo, hueOffset), _HueStr1);

				PeakMainLight light = PeakGetMainLight(positionWS);
				float shadowSoft = light.atten * 0.9 + 0.1;

				// ice glint: reflection vs light, both nudged by the top texture, off the snow only
				float3 R = normalize(reflect(-V, n)) + topTex;
				float3 Lt = light.direction + topTex;
				float glint = saturate(dot(Lt, R));
				glint = smoothstep(_SpecularTightness.x, _SpecularTightness.y, glint * glint);
				float3 iceSpec = lerp(light.hue, albedo, 0.5) * glint * _SpecularAmount * shadowSoft * (1.0 - top);

				float smoothness = lerp(_BaseSmooth, _Smooth1, m1);
				smoothness = lerp(smoothness, _Smooth2, m2);
				smoothness = lerp(smoothness, _Smooth3, m3);

				float NdotL = dot(n, light.direction);
				float diffuse = PeakWrapDiffuse(NdotL, light.atten);
				float D = PeakSpecularD(n, light.direction, V, smoothness);
				float3 lighting = PeakMainLightSpecular(D, 0.0, _SpecularPower, _AddSpecular, _NoShadowSpec, diffuse, light);
				lighting += PeakAdditionalLights(positionWS, n, smoothness);
				lighting += lv.rgb;
				lighting += iceSpec * light.intensity;

				float3 lit = lighting * saturate(albedo) * i.color.r * darken;

				// screen-space rim, driven by layer 1's mask instead of the smoothness
				float rim = PeakRim(i.positionCS.xy, positionWS, light.direction, m1);
				float3 color = lit + albedo * rim * light.color * PeakRimShade(light.atten, NdotL);

				// sparkles on the snow, close up
				float2 uvS = PeakPlanarUV(positionWS, n, _SparkleSize);
				float2 sp = SAMPLE_TEXTURE2D(_SparkleTex, sampler_SparkleTex, uvS).ra;
				float sp2 = SAMPLE_TEXTURE2D(_SparkleTex, sampler_SparkleTex, uvS + V.y * 0.5).g * 2.0 - 1.0;
				float sparkle = smoothstep(_SparkleSmoothstep1.x, _SparkleSmoothstep1.y, (2.0 * sp.x * sp.y - 1.0) * sp2);
				sparkle *= smoothstep(_SparkleRangeSmoothstep.x, _SparkleRangeSmoothstep.y, NdotV);
				sparkle *= top * PeakSmooth01(saturate((dist - 8.0) * -0.2)) * 20.0;
				color += light.hue * sparkle * i.color.r * (1.0 - lvA) * shadowSoft;

				if (_DebugTopSurface != 0.0)
					color = saturate(lit + PeakSmooth01(saturate((n.y - 0.6) * 20.000019)) * float3(0.004207, 0.393621, 0.078497));

				return half4(color, 1.0);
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
			#pragma shader_feature_local _USELOCALTOPCOLOR_ON
			#pragma multi_compile_instancing

			float3 _LightDirection;
			float3 _LightPosition;

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				float3 positionWS = TransformObjectToWorld(IceSnowPuff(v.positionOS.xyz, v.normalOS));
				float3 normalWS = TransformObjectToWorldNormal(v.normalOS);
			#if defined(_CASTING_PUNCTUAL_LIGHT_SHADOW)
				float3 lightDirectionWS = normalize(_LightPosition - positionWS);
			#else
				float3 lightDirectionWS = _LightDirection;
			#endif
				o.positionCS = ApplyShadowClamping(TransformWorldToHClip(ApplyShadowBias(positionWS, normalWS, lightDirectionWS)));
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				PeakAlphaClip(1.0, _Cutoff);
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
			#pragma shader_feature_local _USELOCALTOPCOLOR_ON
			#pragma multi_compile_instancing

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionCS = TransformObjectToHClip(IceSnowPuff(v.positionOS.xyz, v.normalOS));
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				PeakAlphaClip(1.0, _Cutoff);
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
			#pragma shader_feature_local _USELOCALTOPCOLOR_ON
			#pragma multi_compile_instancing

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 normalWS : TEXCOORD0; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionCS = TransformObjectToHClip(IceSnowPuff(v.positionOS.xyz, v.normalOS));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				clip(1.0 - _Cutoff);
				return half4(normalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
