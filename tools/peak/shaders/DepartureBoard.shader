// "DepartureBoard" (Shader Graph Unlit), translated from PEAK's D3D11 programs for URP / WebGL 2.
// A split-flap board: _Rows x _Columns cells each show a slice of the _BaseTexture array picked by
// simplex noise; every 10 s (offset per cell) the slice flips with a short roll. A header strip
// (uv.y >= _HeaderMaskV, u <= _HeaderMaskU) shows slice 0. Checkered _Background/_Background2
// behind. _Rows, _Columns and _slices are read as integers in the original (itof), so they are
// declared int here.
Shader "DepartureBoard" {
	Properties {
		_BaseTexture ("BaseTexture", 2DArray) = "white" {}
		_Rows ("Rows", Float) = 0
		_Columns ("Columns", Float) = 0
		_HeaderTilingOffset ("Header Tiling Offset", Vector) = (0,0,0,0)
		_SlotsTilingOffset ("Slots Tiling Offset", Vector) = (0,0,0,0)
		_HeaderMaskV ("Header Mask V", Float) = 0
		_HeaderMaskU ("Header Mask U", Float) = 0
		_Background ("Background", Vector) = (0,0,0,0)
		_Background2 ("Background 2", Vector) = (0,0,0,0)
		_slices ("slices", Float) = 8
		_Glow ("Glow", Float) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Opaque" "Queue"="Geometry" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Background2;
			float4 _Background;
			float4 _SlotsTilingOffset;
			float4 _HeaderTilingOffset;
			float _HeaderMaskV;
			int _Rows;
			int _Columns;
			int _slices;
			float _HeaderMaskU;
			float _Glow;
		CBUFFER_END

		TEXTURE2D_ARRAY(_BaseTexture); SAMPLER(sampler_BaseTexture);
		#include "Assets/MCWeb/Shaders/PeakUiH.hlsl"
		float3 SgVertexOS(float3 positionOS, float3 normalOS, float4 color) { return positionOS; }
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag

			struct Attributes { float4 positionOS : POSITION; float4 uv0 : TEXCOORD0; };
			struct Varyings { float4 positionCS : SV_POSITION; float4 uv0 : TEXCOORD0; };

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				o.uv0 = v.uv0;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				float2 uv = i.uv0.xy;
				float rows = (float)_Rows;
				float columns = (float)_Columns;
				float slices = (float)_slices;
				float cellY = ceil(uv.y * rows) / rows;
				float cellX = ceil(uv.x * columns) / columns;
				float w = _TimeParameters.x * 0.1 + cellY + cellX;
				float flip = saturate((w - ceil(w) + 0.008) / 0.008);
				float seed = ceil(w) + saturate(cellY * cellX);
				float noise = PeakSimplex2D(float2(seed, seed)) * 0.5 + 0.5;

				float2 slotUV = uv * float2(columns, rows) * _SlotsTilingOffset.xy + _SlotsTilingOffset.zw;
				slotUV.y += flip * flip * (3.0 - 2.0 * flip);
				float slice = slices * noise * 0.875 + 1.0;
				float4 slot = SAMPLE_TEXTURE2D_ARRAY_BIAS(_BaseTexture, sampler_BaseTexture, slotUV, slice, _GlobalMipBias.x);
				float4 header = SAMPLE_TEXTURE2D_ARRAY_BIAS(_BaseTexture, sampler_BaseTexture,
					uv * _HeaderTilingOffset.xy + _HeaderTilingOffset.zw, 0.0, _GlobalMipBias.x);
				float maskV = (uv.y >= _HeaderMaskV) ? 1.0 : 0.0;
				float maskU = (_HeaderMaskU >= uv.x) ? 1.0 : 0.0;
				float4 board = lerp(slot, header * maskU, maskV);

				float checker = fmod(rows * (cellY + cellX), 2.0) * (1.0 - maskV);
				float3 bg = lerp(_Background2.rgb, _Background.rgb, checker);
				return half4(lerp(bg, board.rgb, board.a) * _Glow, 1.0);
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
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
			#define PEAK_UIH_SHADOW
			#include "Assets/MCWeb/Shaders/PeakUiH.hlsl"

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
				float3 positionWS = TransformObjectToWorld(SgVertexOS(v.positionOS.xyz, v.normalOS, v.color));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.positionCS = PeakShadowPositionCS(positionWS, o.normalWS);
				o.uv0 = v.uv0;
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				return 0;
			}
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
			Cull Back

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
				return half4(normalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
