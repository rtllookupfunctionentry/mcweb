// Shader Graphs/Screen Space Fog: translated from PEAK's D3D11 programs (Shader Graph Fullscreen).
// Height fog from the depth-rebuilt world position with scrolling world-XZ noise and colour variation.
// Drawn by FullScreenPassRendererFeature_1 (inactive in the shipped renderer).
// _Fog_Tightness, _Fog_Depth, _Noise_TexelSize and _Textture_Height_Offset are used by no program.
// Shader Graph Fullscreen target: pass 0 "DrawProcedural" (what FullScreenPassRendererFeature draws),
// pass 1 "Blit"; both run the same graph. The colour input is the URP Sample Buffer node (BlitSource).
Shader "Shader Graphs/Screen Space Fog" {
	Properties {
		_Fog_Tightness ("Fog Tightness", Vector) = (0,1,0,0)
		_Fog_Depth ("Fog Depth", Float) = 0
		[HDR] _Fog_Color ("Fog Color", Vector) = (0,0,0,0)
		_Height_Fog_Position ("Height Fog Position", Float) = 0
		[NoScaleOffset] _Noise ("Noise", 2D) = "white" {}
		_Noise_Scale ("Noise Scale", Float) = 0
		_Noise_Amount ("Noise Amount", Float) = 0
		_Noise_Speed ("Noise Speed", Vector) = (0,0,0,0)
		_Color_Variation ("Color Variation", Float) = 0
		[HDR] _Fog_Variation_Color ("Fog Variation Color", Vector) = (0,0,0,0)
		_Textture_Height_Offset ("Textture Height Offset", Float) = 0
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "ShaderGraphShader"="true" "ShaderGraphTargetId"="UniversalFullscreenSubTarget" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
		#include "Packages/com.unity.render-pipelines.core/ShaderLibrary/DebugMipmapStreamingMacros.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float2 _Fog_Tightness;
			float _Fog_Depth;
			float _SSFogPad12;   // unused
			float4 _Fog_Color;
			float _Height_Fog_Position;
			float3 _SSFogPad36;  // unused
			float4 _Noise_TexelSize;
			float _Noise_Scale;
			float _Noise_Amount;
			float2 _Noise_Speed;
			float _Color_Variation;
			float3 _SSFogPad84;  // unused
			float4 _Fog_Variation_Color;
			float _Textture_Height_Offset;
			float3 _SSFogPad116; // unused
			UNITY_TEXTURE_STREAMING_DEBUG_VARS;
		CBUFFER_END

		TEXTURE2D(_Noise); SAMPLER(sampler_Noise);

		#define PSF_FULLSCREEN
		#include "Assets/MCWeb/Shaders/PeakScreenF.hlsl"

		float4 FullscreenColor(PSFFullscreenVaryings input)
		{
			float2 uv = input.texCoord0.xy;
			float3 V = normalize(input.texCoord1.xyz);
			float eye = LinearEyeDepth(SampleSceneDepth(uv), _ZBufferParams);
			float dist = eye / dot(V, PSFCameraForwardWS()); // negative: V points at the camera
			float3 positionWS = V * dist + _WorldSpaceCameraPos.xyz;
			float height = positionWS.y - _Height_Fog_Position;
			float noise = SAMPLE_TEXTURE2D(_Noise, sampler_Noise, (positionWS.xz + _TimeParameters.x * _Noise_Speed) * (_Noise_Scale * 0.01)).r;
			float fog = 1.0 - saturate((noise * 2.0 - 1.0) * _Noise_Amount + height);
			float3 fogColor = lerp(_Fog_Color.rgb, _Fog_Variation_Color.rgb, noise * _Color_Variation);
			return float4(lerp(PSFBlitSource(uv).rgb, fogColor, fog), 1.0);
		}
		ENDHLSL

		Pass {
			Name "DrawProcedural"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Off
			Cull Off

			HLSLPROGRAM
			#pragma vertex PSFFullscreenVertDrawProcedural
			#pragma fragment frag

			half4 frag(PSFFullscreenVaryings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				return half4(FullscreenColor(input));
			}
			ENDHLSL
		}

		Pass {
			Name "Blit"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Off
			Cull Off

			HLSLPROGRAM
			#pragma vertex PSFFullscreenVertBlit
			#pragma fragment frag

			half4 frag(PSFFullscreenVaryings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				return half4(FullscreenColor(input));
			}
			ENDHLSL
		}
	}
	Fallback Off
}
