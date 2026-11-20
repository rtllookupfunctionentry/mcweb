// NickPost/Heat: translated from PEAK's D3D11 programs (Shader Graph Unlit, transparent).
// Scrolling texture over an edge vignette, pulsing with sin(time * _TimeScale); _INVERT_ON uses 1 - texture for alpha.
// Drawn on a quad just in front of the camera (built-in Quad + CameraQuad.cs); ScreenVFX.cs tweens _Intensity. Also used by the Petrify materials.
// UnityPerMaterial bytes 48..63 are used by no program (kept as padding for the original size).
Shader "NickPost/Heat" {
	Properties {
		_Texture ("Texture", 2D) = "white" {}
		_Edge ("Edge", Float) = 4.34
		[HDR] _Color ("Color", Vector) = (1,0,0,1)
		_TextureStrength ("TextureStrength", Range(0, 1)) = 1
		_EdgeAdd ("EdgeAdd", Float) = 0
		_Intensity ("Intensity", Range(0, 1)) = 1
		_ScrollSpeed ("ScrollSpeed", Float) = 1
		_TimeScale ("TimeScale", Float) = 0
		_MinAlpha ("MinAlpha", Float) = 0
		_MinTextureAlpha ("MinTextureAlpha", Float) = 0
		[Toggle( _INVERT_ON )] _Invert ("Invert", Float) = 0
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[ToggleUI] [HideInInspector] _ReceiveShadows ("Receive Shadows", Float) = 1
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _Color;
			float _ScrollSpeed;
			float _MinTextureAlpha;
			float _TextureStrength;
			float _Edge;
			float _EdgeAdd;
			float _Intensity;
			float _TimeScale;
			float _MinAlpha;
			float4 _HeatPad48;  // unused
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
			#pragma shader_feature_local_fragment _ _INVERT_ON

			half4 frag(PSFVaryings input) : SV_Target {
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float t = _TimeParameters.x;
				float2 uv = input.uv0.xy;
				float pulse = (sin(t * _TimeScale) + 1.0) * (1.0 - _MinAlpha) * 0.5 + _MinAlpha;
				float edge = saturate(length(uv - 0.5) * _Edge + _EdgeAdd) * _Intensity * saturate(_Intensity * 50.0);
				float tex = SAMPLE_TEXTURE2D(_Texture, sampler_Texture, uv + float2(0.0, t * _ScrollSpeed)).r;
				#if defined(_INVERT_ON)
				float alpha = saturate(pulse * edge * (1.0 - tex));
				#else
				float alpha = saturate(pulse * edge * tex);
				#endif
				float shade = tex * (1.0 - _MinTextureAlpha) + _MinTextureAlpha;
				return half4(_Color.rgb * (_TextureStrength * (shade - 1.0) + 1.0), alpha);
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
