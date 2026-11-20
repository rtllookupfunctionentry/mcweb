// PEAK "SmokeParticle" (Shader Graph Unlit, transparent), translated from the
// game's D3D11 programs for WebGL 2. Lit by PEAK's light volume and the main
// light's shadow, fogged with PEAK's sky fog (PeakParticlesE.hlsl).
Shader "SmokeParticle" {
	Properties {
		_Opacity ("Opacity", Range(0, 1)) = 1
		_ShadowStr ("ShadowStr", Range(0, 1)) = 0.5
		_DepthFadeDistance ("DepthFadeDistance", Float) = 1
		_Roundness ("Roundness", Float) = 0
		_RoundnessExp ("RoundnessExp", Float) = 1
		_Textureu ("Textureu", 2D) = "white" {}
		_TexScroll ("TexScroll", Vector) = (0,0,0,0)
		[Toggle( _FLIP_ON )] _Flip ("Flip", Float) = 0
		[RemapSliders] _AlphaRemap ("AlphaRemap", Vector) = (0,0,0,0)
		_TextureInfluence ("TextureInfluence", Range(0, 1)) = 0.5
		[HDR] _Color ("Color", Vector) = (0,0,0,0)
		[HDR] _Color2 ("Color2", Vector) = (0,0,0,0)
		[RemapSliders] _Color2Remap ("Color2Remap", Vector) = (1,1,0,0)
		[HDR] _Color3 ("Color3", Vector) = (0,0,0,0)
		[RemapSliders] _Color3Remap ("Color3Remap", Vector) = (1,1,0,0)
		_DistortionTexture ("DistortionTexture", 2D) = "white" {}
		_DistortionScale ("DistortionScale", Float) = 1
		_Distortion ("Distortion", Float) = 0.1
		_DistortionScroll ("DistortionScroll", Vector) = (0,0,0,0)
		_TextureRotateSpeed ("Texture Rotate Speed", Float) = 0
		_SunGlowLighting ("Sun Glow Lighting", Float) = 0
		[RemapSliders] _FinalAlphaRemap ("FinalAlphaRemap", Vector) = (0,1,0,0)
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Color2;
			float4 _Textureu_ST;
			float4 _Color3;
			float4 _Color;
			float2 _AlphaRemap;
			float2 _Color3Remap;
			float2 _Color2Remap;
			float2 _FinalAlphaRemap;
			float2 _TexScroll;
			float2 _DistortionScroll;
			float _Opacity;
			float _Distortion;
			float _Roundness;
			float _RoundnessExp;
			float _DistortionScale;
			float _SunGlowLighting;
			float _DepthFadeDistance;
			float _TextureRotateSpeed;
			float _TextureInfluence;
			float _ShadowStr;
		CBUFFER_END

		TEXTURE2D(_Textureu); SAMPLER(sampler_Textureu);
		TEXTURE2D(_DistortionTexture); SAMPLER(sampler_DistortionTexture);
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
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
				float4 color      : COLOR;
				float4 uv0        : TEXCOORD0;
				float4 uv2        : TEXCOORD2;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS   : TEXCOORD1;
				float4 color      : COLOR;
				float4 uv0        : TEXCOORD3;
				float4 uv2        : TEXCOORD4;
				float3 normalOS   : TEXCOORD5;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.color = v.color;
				o.uv0 = float4(v.uv0.xyz, 0);
				o.uv2 = v.uv2;
				o.normalOS = v.normalOS;
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				float t = _TimeParameters.x;
				float3 N = normalize(i.normalWS);
				float3 viewDir = GetWorldSpaceNormalizeViewDir(i.positionWS);
				float4 lv = PeakE_SampleLightVolume(i.positionWS + N * 2.0);
				PeakEFog fog = PeakE_Fog(i.positionWS, N, viewDir, lv, -50.0);

				// Distortion texture on a sphere around the view direction.
				float2 dUV = (float2(atan2(viewDir.x, viewDir.z), asin(viewDir.y)) * 0.159155 + t * _DistortionScroll) * _DistortionScale;
				float distort = SAMPLE_TEXTURE2D(_DistortionTexture, sampler_DistortionTexture, dUV).r - 0.5;

				float2 uv = PeakE_RotateUV(i.uv0.xy * _Textureu_ST.xy + _Textureu_ST.zw, t * _TextureRotateSpeed);
				uv = uv + distort * _Distortion + t * _TexScroll;
				float tex = SAMPLE_TEXTURE2D(_Textureu, sampler_Textureu, uv).r;
			#if defined(_FLIP_ON)
				tex = 1.0 - tex;
			#endif

				float roundness = pow(length(0.5 - i.uv0.xy) * _Roundness, _RoundnessExp);
				float3 texDir = tex * viewDir * (1.0 - roundness);
				float alphaT = saturate((tex - roundness - _AlphaRemap.x) / (_AlphaRemap.y - _AlphaRemap.x));

				// Sun glow through the smoke.
				float3 lightTint = PeakE_MainLightTint();
				float maxC = max(max(_MainLightColor.g, _MainLightColor.r), _MainLightColor.b);
				float3 sunGlow = lightTint * pow(saturate(dot(-_MainLightPosition.xyz, texDir)), 11.0) * maxC * (1.0 - roundness);

				float3 skyMix = lerp(PeakE_SkyGradient(texDir), 0.698113, 0.6);
				float3 col = lerp(_Color.rgb, _Color2.rgb, PeakE_SS(saturate((tex - _Color2Remap.x) / (_Color2Remap.y - _Color2Remap.x))));
				// Light-side gradient: particle rotation (TEXCOORD2.y) and the light's direction.
				float rot = i.uv2.y;
				float grad = dot(i.uv0.xy - 0.5, float2(sin(-rot), cos(rot))) + 0.5;
				grad = saturate(saturate(dot(_MainLightPosition.xz, i.normalOS.xz)) * _MainLightPosition.y * tex + grad);
				float c3 = PeakE_SS(saturate((tex - _Color3Remap.x) / (_Color3Remap.y - _Color3Remap.x)));
				float3 baseColor = lerp(col * skyMix, lightTint + _Color3.rgb, grad * c3);
				baseColor += sunGlow * lerp(1.0, grad, _SunGlowLighting);

				float shadow = lerp(1.0 - _ShadowStr, 1.0, PeakE_MainLightAtten(i.positionWS));
				float3 ambient = lerp(_AmbienceMin, 1.0, lv.rgb * _AmbienceStrength);
				float3 lit = baseColor * (ambient * shadow * i.color.rgb * lerp(1.0, tex, _TextureInfluence));
				float3 color = lerp(lit, fog.color, fog.amount);

				float alpha = PeakE_SS(alphaT) * _Opacity;
				alpha = (alpha * i.color.a - _FinalAlphaRemap.x) / (_FinalAlphaRemap.y - _FinalAlphaRemap.x);
				alpha *= min(abs((PeakE_SceneEyeDepth(i.positionCS) - PeakE_FragEyeDepth(i.positionCS)) / _DepthFadeDistance), 1.0);
				alpha *= PeakE_SS(saturate((fog.dist - 0.5) * 0.4));
				alpha = saturate(PeakE_FogSphereAlpha(i.positionWS) * alpha);
				return float4(color, alpha);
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
