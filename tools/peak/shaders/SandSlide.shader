// PEAK "SandSlide" (Shader Graph Unlit, transparent, alpha clip), translated
// from the game's D3D11 programs for WebGL 2. Refraction of the opaque scene
// (needs URP's Opaque Texture) by a polar texture around uv0's centre, kept
// only where the shifted point is not in front of the scene; brightened by
// the same texture. Vertex colour .g scales the effect. The clip at
// _Str * colour.g - 0.01 was compiled into every shipped variant, so it is
// always on here.
Shader "SandSlide" {
	Properties {
		[HideInInspector] _AlphaCutoff ("Alpha Cutoff ", Range(0, 1)) = 0.5
		[HideInInspector] _EmissionColor ("Emission Color", Vector) = (1,1,1,1)
		_Texture ("Texture", 2D) = "white" {}
		_T_Scroll ("T_Scroll", Vector) = (0,0,0,0)
		_T_Str ("T_Str", Float) = 0
		_T_Scale ("T_Scale", Vector) = (1,1,0,0)
		_Dist ("Dist", 2D) = "white" {}
		_D_Scroll ("D_Scroll", Vector) = (0,0,0,0)
		_D_Scale ("D_Scale", Vector) = (1,1,0,0)
		_D_Str ("D_Str", Float) = 0
		_Str ("Str", Range(0, 1)) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[ToggleOff] [HideInInspector] _ReceiveShadows ("Receive Shadows", Float) = 1
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"

		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareOpaqueTexture.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float2 _T_Scale;
			float2 _T_Scroll;
			float2 _D_Scale;
			float2 _D_Scroll;
			float _D_Str;
			float _T_Str;
			float _Str;
		CBUFFER_END

		TEXTURE2D(_Texture); SAMPLER(sampler_Texture);
		TEXTURE2D(_Dist); SAMPLER(sampler_Dist);

		half4 SandSlideZeroFrag(PeakEDepthVaryings input) : SV_Target {
			clip(_Str * input.color.g - 0.01);
			return 0;
		}

		half4 SandSlideDepthNormalsFrag(PeakEDepthVaryings input) : SV_Target {
			clip(_Str * input.color.g - 0.01);
			return half4(normalize(input.normalWS), 0.0);
		}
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

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS   : NORMAL;
				float4 tangentOS  : TANGENT;
				float4 uv0        : TEXCOORD0;
				float4 color      : COLOR;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS   : TEXCOORD1;
				float4 uv0        : TEXCOORD3;
				float4 color      : COLOR;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xy, 0, 0);
				o.color = v.color;
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				clip(_Str * i.color.g - 0.01);
				float t = _TimeParameters.x;

				// Polar uv around the centre of uv0.
				float2 d = i.uv0.xy - 0.5;
				float2 polar = float2(atan2(d.x, d.y) * 0.318310, length(d));
				float dist = SAMPLE_TEXTURE2D(_Dist, sampler_Dist, polar * _D_Scale + t * _D_Scroll).r;
				float tex = SAMPLE_TEXTURE2D(_Texture, sampler_Texture, polar * _T_Scale + t * _T_Scroll + dist * _D_Str).r;

				// Shift the screen uv; keep the shift only where the shifted
				// point is not nearer than the scene here.
				float shift = tex * _T_Str * i.color.g * _Str;
				float2 screenUV = GetNormalizedScreenSpaceUV(i.positionCS);
				float eyeHere = LinearEyeDepth(SampleSceneDepth(screenUV), _ZBufferParams);
				float eyeShifted = LinearEyeDepth(SampleSceneDepth(screenUV + shift), _ZBufferParams);
				float keep = (eyeShifted >= eyeHere) ? 1.0 : 0.0;
				float3 scene = SampleSceneColor(screenUV + keep * shift);

				return float4(scene * (tex * 0.3 + 0.85), i.color.g * _Str);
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
			#pragma vertex PeakE_ShadowVertW
			#pragma fragment SandSlideZeroFrag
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
			#pragma fragment SandSlideZeroFrag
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
			#pragma fragment SandSlideDepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
