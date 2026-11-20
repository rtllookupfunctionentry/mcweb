// PEAK "LightRays" (Shader Graph Unlit, additive, alpha clip), translated
// from the game's D3D11 programs for WebGL 2. Soft discs tinted by the main
// light, broken up by a distorted world-space 3D noise and faded at
// intersections; uv1.x with _DistanceMask darkens them. The graph clips an
// alpha of 1 at _Cutoff (compiled into every shipped variant, so always on).
Shader "LightRays" {
	Properties {
		[HideInInspector] _Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
		_3DNoise ("3DNoise", 3D) = "white" {}
		_TextureScroll ("Texture Scroll", Vector) = (0,0,0,0)
		_TextureScale3d ("Texture Scale 3d", Vector) = (0,0,0,0)
		_TextureScale ("Texture Scale", Float) = 0
		[RemapSliders] _NoiseSmooethstep ("Noise Smooethstep", Vector) = (0,0,0,0)
		_DepthfadeDistance ("Depth fade Distance", Float) = 0
		_Distortion ("Distortion", 2D) = "white" {}
		_DistortionScroll ("Distortion Scroll", Vector) = (0,0,0,0)
		_DistortionScale ("Distortion Scale", Float) = 1
		_DistortionAmount ("Distortion Amount", Float) = 0
		_DistanceMask ("Distance Mask", Range(0, 1)) = 0
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Distortion_ST;
			float3 _TextureScale3d;
			float3 _TextureScroll;
			float2 _NoiseSmooethstep;
			float2 _DistortionScroll;
			float _DepthfadeDistance;
			float _TextureScale;
			float _DistortionScale;
			float _DistortionAmount;
			float _DistanceMask;
			float _Cutoff;
		CBUFFER_END

		TEXTURE3D(_3DNoise); SAMPLER(sampler_3DNoise);
		TEXTURE2D(_Distortion); SAMPLER(sampler_Distortion);

		// Shader Graph's alpha clip for an alpha of 1 (sharpened when
		// alpha-to-coverage is on).
		void LightRaysClip() {
			float x = 1.0 - _Cutoff;
			float sharp = (_Cutoff <= 0.0) ? 0.9999 : saturate(x * 10000.0 + 1.0) - 0.0001;
			clip((!(_Cutoff <= 0.0) && _AlphaToMaskAvailable != 0.0) ? sharp : x);
		}

		half4 LightRaysZeroFrag(PeakEDepthVaryings input) : SV_Target {
			LightRaysClip();
			return 0;
		}

		half4 LightRaysDepthNormalsFrag(PeakEDepthVaryings input) : SV_Target {
			clip(1.0 - _Cutoff);
			return half4(normalize(input.normalWS), 0.0);
		}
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

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS   : NORMAL;
				float4 tangentOS  : TANGENT;
				float4 uv0        : TEXCOORD0;
				float4 color      : COLOR;
				float4 uv1        : TEXCOORD1;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS   : TEXCOORD1;
				float4 uv0        : TEXCOORD3;
				float4 color      : COLOR;
				float4 uv1        : TEXCOORD4;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xy, 0, 0);
				o.color = v.color;
				o.uv1 = float4(v.uv1.xy, 0, 0);
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				LightRaysClip();
				float t = _TimeParameters.x;

				float disc = max(1.0 - PeakE_SS(min(min(length(i.uv0.xy - 0.5), 1.0) * 2.0, 1.0)), 0.0) * i.color.a;
				float maxC = max(max(_MainLightColor.g, _MainLightColor.r), _MainLightColor.b);
				float3 col = disc * PeakE_MainLightTint() * maxC * i.color.rgb;
				col *= min(abs((PeakE_SceneEyeDepth(i.positionCS) - PeakE_FragEyeDepth(i.positionCS)) / _DepthfadeDistance), 1.0);

				float2 dUV = (i.uv0.xy * _Distortion_ST.xy + _Distortion_ST.zw) * _DistortionScale + t * _DistortionScroll;
				float d = SAMPLE_TEXTURE2D(_Distortion, sampler_Distortion, dUV).r;
				float3 p = i.positionWS * _TextureScale * _TextureScale3d + t * _TextureScroll + d * _DistortionAmount;
				float n = SAMPLE_TEXTURE3D(_3DNoise, sampler_3DNoise, p).r;
				col *= PeakE_SS(saturate((n - _NoiseSmooethstep.x) / (_NoiseSmooethstep.y - _NoiseSmooethstep.x)));
				col *= 1.0 - _DistanceMask * i.uv1.x;
				return float4(col, 1.0);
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
			#pragma fragment LightRaysZeroFrag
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
			#pragma fragment LightRaysZeroFrag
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
			#pragma fragment LightRaysDepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
