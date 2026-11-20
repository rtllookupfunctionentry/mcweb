// PEAK "WaterSVFX" (Shader Graph Unlit, transparent), translated from the
// game's D3D11 programs for WebGL 2. Screen water drips: two scrolling reads
// of the drip texture, stronger towards the edge of uv0, shift the opaque
// scene (needs URP's Opaque Texture) and tint it with _DripColor. As in the
// original, the opaque texture is read at uv0 itself (the mesh's uv0 is
// meant to be the screen uv).
Shader "WaterSVFX" {
	Properties {
		[HideInInspector] _AlphaCutoff ("Alpha Cutoff ", Range(0, 1)) = 0.5
		[HideInInspector] _EmissionColor ("Emission Color", Vector) = (1,1,1,1)
		_Driptex ("Drip tex", 2D) = "white" {}
		_DripSpeed ("Drip Speed", Float) = 0
		_DripAmount ("Drip Amount", Float) = 0
		[RemapSliders] _DripColorSmoothstep ("Drip Color Smoothstep", Vector) = (0,1,0,0)
		[RemapSliders] _DripSmoothstep ("Drip Smoothstep", Vector) = (0,1,0,0)
		_DripColor ("Drip Color", Vector) = (0,0,0,0)
		_EffectAmount ("Effect Amount", Range(0, 1)) = 0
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
			float4 _Driptex_ST;
			float4 _DripColor;
			float2 _DripColorSmoothstep;
			float2 _DripSmoothstep;
			float _DripSpeed;
			float _DripAmount;
			float _EffectAmount;
		CBUFFER_END

		TEXTURE2D(_Driptex); SAMPLER(sampler_Driptex);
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
				float scroll = _TimeParameters.x * _DripSpeed;
				float2 uv = i.uv0.xy * _Driptex_ST.xy + _Driptex_ST.zw;
				float a = SAMPLE_TEXTURE2D(_Driptex, sampler_Driptex, float2(uv.x, uv.y + scroll)).r;
				float b = SAMPLE_TEXTURE2D(_Driptex, sampler_Driptex, float2(uv.x, uv.y + 2.0 * scroll) * 1.6542).r;
				float edge = min(length(i.uv0.xy - 0.5) * 2.0, 1.0);
				float drip = PeakE_SS(saturate(((a + b) * 0.5 * edge - _DripSmoothstep.x) / (_DripSmoothstep.y - _DripSmoothstep.x)));
				float tint = PeakE_SS(saturate((drip - _DripColorSmoothstep.x) / (_DripColorSmoothstep.y - _DripColorSmoothstep.x)));
				float3 scene = SampleSceneColor(drip * _DripAmount + i.uv0.xy);
				return float4(tint * _DripColor.rgb + scene, drip * _EffectAmount);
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
