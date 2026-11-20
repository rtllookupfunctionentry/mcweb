// "TurtleShell" (Shader Graph Unlit, alpha clipped), translated from PEAK's D3D11 programs for
// URP / WebGL 2. Dithered (_Opacity) noisy cut-out in _Color, brightness remapped from vertex red,
// back faces at half brightness. The original has no ShadowCaster pass.
// The dither uses URP's normalized screen uv (the graph's flipped-y screen position may mirror the
// 4x4 pattern vertically; the pattern is the same).
Shader "TurtleShell" {
	Properties {
		[HideInInspector] _Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
		[HDR] _Color ("Color", Vector) = (0,0,0,0)
		_TextureSample0 ("Texture Sample 0", 2D) = "white" {}
		_Remap ("Remap", Vector) = (0,0,0,0)
		_Float3 ("Float 3", Float) = 0
		_Opacity ("Opacity", Float) = 0
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="TransparentCutout" "Queue"="AlphaTest" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Color;
			float2 _Remap;
			float _Float3;
			float _Opacity;
			float _TurtleShellUnused32; // @32, never read
			float _Cutoff;
			float2 _TurtleShellUnused40; // @40, never read
		CBUFFER_END

		TEXTURE2D(_TextureSample0); SAMPLER(sampler_TextureSample0);

		#define PEAK_NO_FOG
		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"
		float3 SgVertexOS(float3 positionOS, float3 normalOS, float4 color) { return positionOS; }

		// 4x4 ordered dither of _Opacity times a scrolling noise masked by vertex red.
		float TurtleAlpha(float4 positionCS, float2 uv0, float4 color)
		{
			static const float bayer[16] = { 1, 9, 3, 11, 13, 5, 15, 7, 4, 12, 2, 10, 16, 8, 14, 6 };
			float2 pixel = GetNormalizedScreenSpaceUV(positionCS.xy) * _ScaledScreenParams.xy;
			uint2 p = (uint2)(frac(pixel * 0.25) * 4.0);
			uint index = min(p.x + p.y * 4u, 15u);
			float threshold = bayer[index] * 0.0625;
			float dither = (saturate(_Opacity * 1.00001) >= threshold) ? 1.0 : 0.0;
			float n = SAMPLE_TEXTURE2D(_TextureSample0, sampler_TextureSample0, uv0 * 10.0 + _TimeParameters.x * _Float3).r;
			return dither * ((n + color.r) * color.r);
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes { float4 positionOS : POSITION; float4 uv0 : TEXCOORD0; float4 color : COLOR; };
			struct Varyings { float4 positionCS : SV_POSITION; float4 color : COLOR; float4 uv0 : TEXCOORD3; };

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				o.color = v.color;
				o.uv0 = v.uv0;
				return o;
			}

			half4 frag(Varyings i, FRONT_FACE_TYPE isFront : FRONT_FACE_SEMANTIC) : SV_Target
			{
				float alpha = TurtleAlpha(i.positionCS, i.uv0.xy, i.color);
				PeakAlphaClip(alpha, _Cutoff);
				float face = IS_FRONT_VFACE(isFront, 1.0, 0.5);
				float3 color = face * _Color.rgb * max(lerp(_Remap.x, _Remap.y, i.color.r), 0.0);
				return half4(color, alpha);
			}
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode"="DepthOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 normalWS : TEXCOORD0;
				float4 uv0 : TEXCOORD1;
				float4 color : COLOR;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionCS = TransformObjectToHClip(SgVertexOS(v.positionOS.xyz, v.normalOS, v.color));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = v.uv0;
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				PeakAlphaClip(TurtleAlpha(i.positionCS, i.uv0.xy, i.color), _Cutoff);
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 normalWS : TEXCOORD0;
				float4 uv0 : TEXCOORD1;
				float4 color : COLOR;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionCS = TransformObjectToHClip(SgVertexOS(v.positionOS.xyz, v.normalOS, v.color));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = v.uv0;
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				clip(TurtleAlpha(i.positionCS, i.uv0.xy, i.color) - _Cutoff);
				return half4(normalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
