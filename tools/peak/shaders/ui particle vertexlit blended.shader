// "UI Extensions/Particles/VertexLit Blended", translated from PEAK's D3D11 programs (built-in
// pipeline shader) for URP / WebGL 2. Vertex lighting: colour * ambient + _EmisColor + the
// built-in pipeline's vertex lights (unity_LightColor / unity_LightPosition, up to
// unity_VertexLightParams.x), times the texture.
// Differences: the POINT / SPOT variants are left out (directional vertex-light math only, as in
// the no-keyword variant). URP doesn't fill the built-in vertex-light arrays, so they read 0 there.
// The LightMode "Vertex" tag is kept; uGUI canvases draw the pass directly.
Shader "UI Extensions/Particles/VertexLit Blended" {
	Properties {
		_EmisColor ("Emissive Color", Vector) = (0.2,0.2,0.2,0)
		_MainTex ("Particle Texture", 2D) = "white" {}
		_StencilComp ("Stencil Comparison", Float) = 8
		_Stencil ("Stencil ID", Float) = 0
		_StencilOp ("Stencil Operation", Float) = 0
		_StencilWriteMask ("Stencil Write Mask", Float) = 255
		_StencilReadMask ("Stencil Read Mask", Float) = 255
		_ColorMask ("Color Mask", Float) = 15
		[Toggle(UNITY_UI_ALPHACLIP)] _UseUIAlphaClip ("Use Alpha Clip", Float) = 0
	}
	SubShader {
		Tags { "Queue"="Transparent" "IgnoreProjector"="True" "RenderType"="Transparent" "PreviewType"="Plane" "CanUseSpriteAtlas"="True" "LightMode"="Vertex" }
		LOD 0

		Pass {
			Tags { "LightMode"="Vertex" }
			Stencil {
				Ref [_Stencil]
				Comp [_StencilComp]
				Pass [_StencilOp]
				ReadMask [_StencilReadMask]
				WriteMask [_StencilWriteMask]
			}
			Blend SrcAlpha OneMinusSrcAlpha, SrcAlpha OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Off
			ColorMask RGB

			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex vert
			#pragma fragment frag
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

			// $Globals
			float4 _EmisColor;
			int4 unity_VertexLightParams;
			float4 _MainTex_ST;
			// built-in UnityLighting arrays (not declared by URP)
			float4 unity_LightColor[8];
			float4 unity_LightPosition[8];
			TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);

			struct Attributes {
				float3 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 color : COLOR;
				float3 uv : TEXCOORD0;
			};

			struct Varyings {
				float4 color : COLOR;
				float2 uv : TEXCOORD0;
				float4 positionCS : SV_POSITION;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				// UNITY_MATRIX_IT_MV * normal
				float3 normalVS = normalize(mul(v.normalOS, (float3x3)mul(UNITY_MATRIX_I_M, UNITY_MATRIX_I_V)));
				float3 lighting = v.color.rgb * glstate_lightmodel_ambient.rgb + _EmisColor.rgb;
				for (int l = 0; l < 8; l++)
				{
					if (l >= unity_VertexLightParams.x)
						break;
					float ndotl = max(dot(normalVS, unity_LightPosition[l].xyz), 0.0);
					lighting += min(ndotl * v.color.rgb * unity_LightColor[l].rgb * 0.5, 1.0);
				}
				o.color = saturate(float4(lighting, v.color.a));
				o.uv = TRANSFORM_TEX(v.uv.xy, _MainTex);
				o.positionCS = TransformObjectToHClip(v.positionOS);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				return SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, i.uv) * i.color;
			}
			ENDHLSL
		}
	}
	Fallback Off
}
