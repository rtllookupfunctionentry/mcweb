// "Scouts/PingRing" (Amplify URP 2D sprite unlit), translated from PEAK's D3D11 programs for
// URP / WebGL 2. texture^2 * _Glow * _Color * vertex colour * sprite colour, sprite flip from
// unity_SpriteProps. The original's pass 0 "Sprite Unlit" (LightMode Universal2D) is left out
// (rule: no Universal2D passes); "Sprite Unlit Forward" is kept. SKINNED_SPRITE is not compiled.
Shader "Scouts/PingRing" {
	Properties {
		[HideInInspector] _AlphaCutoff ("Alpha Cutoff ", Range(0, 1)) = 0.5
		[HideInInspector] _EmissionColor ("Emission Color", Vector) = (1,1,1,1)
		_MainTex ("MainTex", 2D) = "white" {}
		_Glow ("Glow", Float) = 1
		_Color ("Color", Vector) = (0,0,0,0)
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" }
		LOD 0

		Pass {
			Name "Sprite Unlit Forward"
			Tags { "LightMode"="UniversalForward" }
			Blend SrcAlpha OneMinusSrcAlpha, SrcAlpha OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Off
			Offset -200, 1

			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex vert
			#pragma fragment frag
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

			CBUFFER_START(UnityPerMaterial)
				float4 _Color;
				float _Glow;
			CBUFFER_END

			TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);

			struct Attributes {
				float3 positionOS : POSITION;
				float4 uv0 : TEXCOORD0;
				float4 color : COLOR;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float4 uv0 : TEXCOORD0;
				float4 color : TEXCOORD1;
				float3 positionWS : TEXCOORD2;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				float3 positionOS = float3(v.positionOS.xy * unity_SpriteProps.xy, v.positionOS.z);
				o.positionWS = TransformObjectToWorld(positionOS);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.uv0 = v.uv0;
				o.color = v.color;
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				float4 tex = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, i.uv0.xy);
				return tex * (tex * _Glow * _Color) * (i.color * unity_SpriteColor);
			}
			ENDHLSL
		}
	}
	Fallback "Hidden/InternalErrorShader"
}
