// PEAK "GD/FireParticle" (Shader Graph Unlit, additive), translated from the
// game's D3D11 programs for WebGL 2: a distorted, rotating flame texture lit
// by PEAK's light volume and the main light's shadow, with a sun glow, a
// background glow and a smoothstepped soft-particle fade.
Shader "GD/FireParticle" {
	Properties {
		_Opacity ("Opacity", Range(0, 1)) = 1
		_ShadowStr ("ShadowStr", Range(0, 1)) = 0.5
		_DepthFadeDistance ("DepthFadeDistance", Float) = 1
		[RemapSliders] _DepthFadeSmoothstep ("Depth Fade Smoothstep", Vector) = (0,0,0,0)
		_Roundness ("Roundness", Float) = 0
		_RoundnessExp ("RoundnessExp", Float) = 1
		_Textureu ("Textureu", 2D) = "white" {}
		[Toggle( _FLIP_ON )] _Flip ("Flip", Float) = 0
		[RemapSliders] _AlphaRemap ("AlphaRemap", Vector) = (0,0,0,0)
		_TextureInfluence ("TextureInfluence", Float) = 0.5
		[HDR] _Color ("Color", Vector) = (0,0,0,0)
		_DistortionTexture ("DistortionTexture", 2D) = "white" {}
		_DistortionScale ("DistortionScale", Float) = 1
		_Distortion ("Distortion", Float) = 0.1
		_DistortionScroll ("DistortionScroll", Vector) = (0,0,0,0)
		_TextureRotateSpeed ("Texture Rotate Speed", Float) = 0
		_SunGlowLighting ("Sun Glow Lighting", Float) = 0
		_Glow ("Glow", Float) = 0
		_BackgroundGlow ("Background Glow", Float) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Color;
			float4 _Textureu_ST;
			float2 _DepthFadeSmoothstep;
			float2 _DistortionScroll;
			float2 _AlphaRemap;
			float _Opacity;
			float _SunGlowLighting;
			float _RoundnessExp;
			float _Roundness;
			float _BackgroundGlow;
			float _TextureInfluence;
			float _Distortion;
			float _DistortionScale;
			float _TextureRotateSpeed;
			float _ShadowStr;
			float _DepthFadeDistance;
			float _Glow;
		CBUFFER_END

		TEXTURE2D(_Textureu); SAMPLER(sampler_Textureu);
		TEXTURE2D(_DistortionTexture); SAMPLER(sampler_DistortionTexture);
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend One One, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#pragma shader_feature_local _ _FLIP_ON

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS   : NORMAL;
				float4 tangentOS  : TANGENT;
				float4 uv0        : TEXCOORD0;
				float4 color      : COLOR;
				float4 uv2        : TEXCOORD2;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS   : TEXCOORD1;
				float4 uv0        : TEXCOORD3;
				float4 color      : COLOR;
				float4 uv2        : TEXCOORD4;
				float3 normalOS   : TEXCOORD5;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xyz, 0);
				o.color = v.color;
				o.uv2 = v.uv2;
				o.normalOS = v.normalOS;
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				float t = _TimeParameters.x;
				float3 viewDir = GetWorldSpaceNormalizeViewDir(i.positionWS);

				// Distortion texture on a sphere around the view direction.
				float2 dUV = (float2(atan2(viewDir.x, viewDir.z), asin(viewDir.y)) * 0.159155 + t * _DistortionScroll) * _DistortionScale;
				float distort = SAMPLE_TEXTURE2D(_DistortionTexture, sampler_DistortionTexture, dUV).r - 0.5;
				float2 uv = PeakE_RotateUV(i.uv0.xy * _Textureu_ST.xy + _Textureu_ST.zw, t * _TextureRotateSpeed) + distort * _Distortion;
				float tex = SAMPLE_TEXTURE2D(_Textureu, sampler_Textureu, uv).r;
			#if defined(_FLIP_ON)
				tex = 1.0 - tex;
			#endif

				float l = length(0.5 - i.uv0.xy);
				float3 backGlow = (1.0 - min(l, 1.0) * 4.0) * i.color.rgb * i.color.a * _BackgroundGlow;
				float roundness = pow(l * _Roundness, _RoundnessExp);
				float alphaT = (1.0 - min(roundness, 1.0)) * tex - _AlphaRemap.x;
				float3 texDir = tex * viewDir * (1.0 - roundness);

				// Sun glow.
				float maxC = max(max(_MainLightColor.g, _MainLightColor.r), _MainLightColor.b);
				float3 sunGlow = pow(saturate(dot(-_MainLightPosition.xyz, texDir)), 11.0) * PeakE_MainLightTint() * maxC * (1.0 - roundness);
				// Light-side gradient: particle rotation (TEXCOORD2.y) and the light's direction.
				float rot = i.uv2.y;
				float grad = dot(i.uv0.xy - 0.5, float2(sin(-rot), cos(rot))) + 0.5;
				grad = saturate(saturate(dot(_MainLightPosition.xz, i.normalOS.xz)) * _MainLightPosition.y * tex + grad);
				float3 baseColor = sunGlow * lerp(1.0, grad, _SunGlowLighting) + _Color.rgb;

				float shadow = lerp(1.0 - _ShadowStr, 1.0, PeakE_MainLightAtten(i.positionWS));
				float3 N = normalize(i.normalWS);
				float3 ambient = lerp(_AmbienceMin, 1.0, PeakE_SampleLightVolume(i.positionWS + N * 2.0).rgb * _AmbienceStrength);
				float3 color = baseColor * (shadow * ambient * i.color.rgb * (tex * _TextureInfluence));
				color = saturate(PeakE_SS(saturate(alphaT / (_AlphaRemap.y - _AlphaRemap.x))) * color);
				color = backGlow * 0.1 + color;
				color = color * i.color.a * _Opacity;

				float depthFade = min(abs((PeakE_SceneEyeDepth(i.positionCS) - PeakE_FragEyeDepth(i.positionCS)) / _DepthFadeDistance), 1.0);
				depthFade = PeakE_SS(saturate((depthFade - _DepthFadeSmoothstep.x) / (_DepthFadeSmoothstep.y - _DepthFadeSmoothstep.x)));
				return float4(saturate(depthFade * color) * _Glow, 1.0);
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
			#pragma vertex PeakE_ShadowVert
			#pragma fragment PeakE_ZeroFrag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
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
			#pragma vertex PeakE_DepthVert
			#pragma fragment PeakE_ZeroFrag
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
			#pragma vertex PeakE_DepthVert
			#pragma fragment PeakE_DepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
