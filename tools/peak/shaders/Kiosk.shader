// "Kiosk" (Shader Graph Unlit), translated from PEAK's D3D11 programs for URP / WebGL 2.
// A screen: _MainUI over a scrolling two-colour tile pattern; the part above _TopSection
// (uv.y > _TopSection) bobs by sin(time) * _TopSectionBounce. Times _Glow.
Shader "Kiosk" {
	Properties {
		_MainUI ("Main UI", 2D) = "white" {}
		_TopSection ("Top Section", Float) = 0
		_BGColor ("BG Color", Vector) = (0.7735849,0.7735849,0.7735849,0)
		_BGPatternColor ("BG Pattern Color", Vector) = (1,1,1,0)
		_BGTileTexture ("BG Tile Texture", 2D) = "white" {}
		_PatternScrollSpeed ("Pattern Scroll Speed", Float) = 0.5
		_TopSectionBounce ("Top Section Bounce", Vector) = (0,0,0,0)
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
			float4 _BGColor;
			float4 _BGPatternColor;
			float4 _BGTileTexture_ST;
			float4 _MainUI_ST;
			float2 _TopSectionBounce;
			float _PatternScrollSpeed;
			float _TopSection;
			float _Glow;
		CBUFFER_END

		TEXTURE2D(_BGTileTexture); SAMPLER(sampler_BGTileTexture);
		TEXTURE2D(_MainUI); SAMPLER(sampler_MainUI);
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
				float top = (_TopSection >= uv.y) ? 1.0 : 0.0;
				float2 uiUV = uv * _MainUI_ST.xy + _MainUI_ST.zw;
				float4 uiStill = SAMPLE_TEXTURE2D(_MainUI, sampler_MainUI, uiUV);
				float4 uiBounce = SAMPLE_TEXTURE2D(_MainUI, sampler_MainUI, uiUV + _TimeParameters.y * _TopSectionBounce);
				float4 ui = lerp(uiBounce, uiStill, top);
				float pattern = SAMPLE_TEXTURE2D(_BGTileTexture, sampler_BGTileTexture,
					uv * _BGTileTexture_ST.xy + _BGTileTexture_ST.zw + _TimeParameters.x * _PatternScrollSpeed).a;
				float3 bg = lerp(_BGColor.rgb, _BGPatternColor.rgb, pattern);
				return half4(lerp(bg, ui.rgb, ui.a) * _Glow, 1.0);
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
