// PEAK "SlideTrail" (Shader Graph Unlit, multiply blend), translated from the
// game's D3D11 programs for WebGL 2. Darkens the ground under a slide trail:
// a triplanar texture breaks up three stripes along uv0.y that fade in from
// uv0.x = 0.
Shader "SlideTrail" {
	Properties {
		_TriplanarScale ("Triplanar Scale", Float) = 1
		_TextureSample0 ("Texture Sample 0", 2D) = "white" {}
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
			float _TriplanarScale;
		CBUFFER_END

		TEXTURE2D(_TextureSample0); SAMPLER(sampler_TextureSample0);
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend DstColor Zero, One Zero
			ZWrite On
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
				// Triplanar uv picked by the world normal.
				float3 n = normalize(i.normalWS);
				float wSide = (abs(n.x) >= abs(n.z)) ? 1.0 : 0.0;
				float wTop = (abs(n.y) >= 0.7) ? 1.0 : 0.0;
				float3 P = i.positionWS;
				float2 uv = lerp(P.xy * _TriplanarScale, P.zy * _TriplanarScale, wSide);
				uv = lerp(uv, P.xz * _TriplanarScale, wTop);
				float tex = SAMPLE_TEXTURE2D(_TextureSample0, sampler_TextureSample0, uv).r;

				float f = frac(i.uv0.y * 3.0);
				bool inStripe = 0.6 >= tex * 0.3 + f;
				float base = inStripe ? 1.5 : 0.5;
				float scale = inStripe ? -0.5 : 0.5;
				float m = (1.0 - abs(f - 0.5) * 2.0) * saturate(i.uv0.x * 2.0) + tex * 0.25;
				m = 1.0 - PeakE_SS(saturate((m - 0.6) * 10.000004));
				m = (1.0 - m) * 0.5 + m;
				return float4((m * scale + base).xxx, 1.0);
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
