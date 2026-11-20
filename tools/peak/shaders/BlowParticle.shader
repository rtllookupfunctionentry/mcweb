// PEAK "BlowParticle" (Shader Graph Unlit, transparent, alpha clipped),
// translated from the game's D3D11 programs for WebGL 2: a noise-eroded
// circle that bends the opaque scene colour behind it and whitens it along
// a "line" band. Every shipped variant has _ALPHATEST_ON, so the clip is
// always compiled in. Needs the URP opaque texture (_CameraOpaqueTexture).
Shader "BlowParticle" {
	Properties {
		[HideInInspector] _AlphaCutoff ("Alpha Cutoff ", Range(0, 1)) = 0.5
		[HideInInspector] _EmissionColor ("Emission Color", Vector) = (1,1,1,1)
		_Texture ("Texture", 2D) = "white" {}
		_Scroll ("Scroll", Vector) = (0,0,0,0)
		_Dist ("Dist", Float) = 0
		_ScreenDistort ("ScreenDistort", Float) = 0
		_Scale ("Scale", Vector) = (1,1,0,0)
		[RemapSliders] _T_Remap ("T_Remap", Vector) = (0,1,0,0)
		[RemapSliders] _Line_Remap ("Line_Remap", Vector) = (0,1,0,0)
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
			float2 _Scroll;
			float2 _Scale;
			float2 _T_Remap;
			float2 _Line_Remap;
			float _Dist;
			float _ScreenDistort;
		CBUFFER_END

		TEXTURE2D(_Texture); SAMPLER(sampler_Texture);

		// The eroded circle: noise sampled twice (the first sample, scaled by
		// _Dist, offsets the second; vertex colour red offsets it too).
		float BlowNoise(float2 uv, float colorR)
		{
			float t = _TimeParameters.x;
			float n1 = SAMPLE_TEXTURE2D(_Texture, sampler_Texture, (t * _Scroll * 1.5 + uv) * _Scale).r * _Dist;
			return SAMPLE_TEXTURE2D(_Texture, sampler_Texture, (_Scroll * t + uv) * _Scale + n1 + colorR).r;
		}
		float BlowShape(float2 uv, float noise)
		{
			float circle = 1.0 - min(length(0.5 - uv) * 2.0, 1.0);
			return PeakE_SS(saturate((lerp(circle, noise, 0.5) - 0.2) * 5.0));
		}

		half4 BlowZeroFrag(PeakEDepthVaryings input) : SV_Target
		{
			float shape = min(BlowShape(input.uv0.xy, BlowNoise(input.uv0.xy, input.color.r)), 1.0);
			clip(input.color.a * shape - 0.01);
			return 0;
		}

		half4 BlowDepthNormalsFrag(PeakEDepthVaryings input) : SV_Target
		{
			float shape = min(BlowShape(input.uv0.xy, BlowNoise(input.uv0.xy, input.color.r)), 1.0);
			clip(input.color.a * shape - 0.01);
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
				float4 uv0        : TEXCOORD0;
				float4 uv1        : TEXCOORD1;
				float4 uv2        : TEXCOORD2;
				float4 color      : COLOR;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float4 uv0        : TEXCOORD5;
				float4 color      : COLOR;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				o.uv0 = float4(v.uv0.xy, 0, 0);
				o.color = v.color;
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				float2 uv = i.uv0.xy;
				float noise = BlowNoise(uv, i.color.r);
				float shape = BlowShape(uv, noise);
				float alphaShape = min(shape, 1.0);
				clip(i.color.a * alphaShape - 0.01);

				float tRemap = PeakE_SS(saturate((noise - _T_Remap.x) / (_T_Remap.y - _T_Remap.x)));
				float lineT = PeakE_SS(saturate((noise * i.color.g - _Line_Remap.x) / (_Line_Remap.y - _Line_Remap.x)));
				float distort = tRemap * (shape * (noise * _ScreenDistort));
				float2 screenUV = GetNormalizedScreenSpaceUV(i.positionCS) + distort * i.color.a;
				float3 scene = SampleSceneColor(screenUV);
				return float4(lerp(scene, 1.0, lineT), alphaShape * i.color.a);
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
			#pragma fragment BlowZeroFrag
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
			#pragma fragment BlowZeroFrag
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
			#pragma fragment BlowDepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
