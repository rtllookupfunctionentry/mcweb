// NickPost/Poison: translated from PEAK's D3D11 programs (Shader Graph Unlit, transparent).
// Pixelated scrolling texture (pixel size from _Pixels - _Intensity), distorted by a second scroll, over an edge vignette.
// Drawn on a quad just in front of the camera (built-in Quad + CameraQuad.cs); ScreenVFX.cs tweens _Intensity. Also used by the Spores/Thorns/Petrify2 materials.
Shader "NickPost/Poison" {
	Properties {
		_Texture ("Texture", 2D) = "white" {}
		_Edge ("Edge", Float) = 4.34
		[HDR] _Color ("Color", Vector) = (1,0,0,1)
		_TextureStrength ("TextureStrength", Range(0, 1)) = 1
		_EdgeAdd ("EdgeAdd", Float) = 0
		_Intensity ("Intensity", Range(0, 1)) = 1
		_Pixels ("Pixels", Float) = 0.005
		_T_Scroll ("T_Scroll", Vector) = (0,0,0,0)
		_D_Scroll ("D_Scroll", Vector) = (0,0,0,0)
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Color;
			float2 _T_Scroll;
			float2 _D_Scroll;
			float _Pixels;
			float _Intensity;
			float _TextureStrength;
			float _Edge;
			float _EdgeAdd;
		CBUFFER_END

		TEXTURE2D(_Texture); SAMPLER(sampler_Texture);

		#include "Assets/MCWeb/Shaders/PeakScreenF.hlsl"
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex PSFVert
			#pragma fragment frag

			half4 frag(PSFVaryings input) : SV_Target {
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float t = _TimeParameters.x;
				float2 uv = input.uv0.xy;
				float2 res = (_Pixels - _Intensity + 1.0) * _ScaledScreenParams.xy;
				float2 texUV = uv + _T_Scroll * t;
				float2 distortUV = uv + _D_Scroll * t;
				float distort = SAMPLE_TEXTURE2D_LOD(_Texture, sampler_Texture, distortUV, 0).r;
				float2 pixelUV = floor(res * texUV) / res + distort * 0.05;
				float tex = SAMPLE_TEXTURE2D_LOD(_Texture, sampler_Texture, pixelUV, 0).r;
				float alpha = saturate(length(uv - 0.5) * _Edge + _EdgeAdd) * _Intensity;
				return half4(_Color.rgb * (_TextureStrength * (tex - 1.0) + 1.0), alpha);
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode"="ShadowCaster" }
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex PSFShadowVert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW

			half4 frag(PSFVaryings input) : SV_Target {
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode"="DepthOnly" }
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex PSFVert
			#pragma fragment frag

			half4 frag(PSFVaryings input) : SV_Target {
				return 0;
			}
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex PSFVert
			#pragma fragment frag

			half4 frag(PSFVaryings input) : SV_Target {
				return half4(normalize(input.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
