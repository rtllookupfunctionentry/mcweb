// PEAK "Particle_Cutout" (Shader Graph Unlit, alpha clipped), translated from
// the game's D3D11 programs for WebGL 2: texture * vertex colour * _Color,
// clipped at _Clip with Shader Graph's alpha-to-coverage aware clip.
Shader "Particle_Cutout" {
	Properties {
		_Texture ("Texture", 2D) = "white" {}
		[HDR] _Color ("Color", Vector) = (0,0,0,0)
		_Clip ("Clip", Range(0, 1)) = 0.1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[ToggleUI] [HideInInspector] _ReceiveShadows ("Receive Shadows", Float) = 1
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="TransparentCutout" "Queue"="AlphaTest" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Color;
			float4 _Texture_ST;
			float _Clip;
		CBUFFER_END

		TEXTURE2D(_Texture); SAMPLER(sampler_Texture);

		// Shader Graph's clip: with alpha-to-coverage available the alpha is
		// sharpened by its screen derivative, otherwise alpha - threshold.
		void CutoutClip(float alpha)
		{
			float d = abs(ddy(alpha)) + abs(ddx(alpha));
			float sharp = saturate((alpha - _Clip - d * 0.5) / max(d, 0.0001) + 1.0) - 0.0001;
			if (_Clip <= 0.0) sharp = 0.9999;
			bool useSharp = !(_Clip <= 0.0) && (_AlphaToMaskAvailable != 0.0);
			clip(useSharp ? sharp : alpha - _Clip);
		}

		half4 CutoutZeroFrag(PeakEDepthVaryings input) : SV_Target
		{
			CutoutClip(SAMPLE_TEXTURE2D(_Texture, sampler_Texture, input.uv0.xy * _Texture_ST.xy + _Texture_ST.zw).a);
			return 0;
		}

		half4 CutoutDepthNormalsFrag(PeakEDepthVaryings input) : SV_Target
		{
			clip(SAMPLE_TEXTURE2D(_Texture, sampler_Texture, input.uv0.xy * _Texture_ST.xy + _Texture_ST.zw).a - _Clip);
			return half4(normalize(input.normalWS), 0.0);
		}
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

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS   : NORMAL;
				float4 tangentOS  : TANGENT;
				float4 color      : COLOR;
				float4 uv0        : TEXCOORD0;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float4 color      : COLOR;
				float4 uv0        : TEXCOORD3;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				o.color = v.color;
				o.uv0 = float4(v.uv0.xy, 0, 0);
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				float4 tex = SAMPLE_TEXTURE2D(_Texture, sampler_Texture, i.uv0.xy * _Texture_ST.xy + _Texture_ST.zw);
				CutoutClip(tex.a);
				float alpha = (_AlphaToMaskAvailable != 0.0) ? tex.a : 1.0;
				return float4(tex.rgb * (i.color.rgb * _Color.rgb), alpha);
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
			#pragma fragment CutoutZeroFrag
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
			#pragma fragment CutoutZeroFrag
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
			#pragma fragment CutoutDepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
