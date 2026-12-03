// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// The original only has SHADOWCASTER and DEFERRED passes (no programs dumped), so
// it draws nothing in forward rendering. This keeps that: one equivalent
// ShadowCaster pass built from UnityCG's shadow caster macros (Unity Standard's
// _ALPHATEST_ON cutout kept as a material keyword), no DEFERRED pass.
Shader "T17_Solid" {
	Properties {
		_Color ("Color", Vector) = (1,1,1,1)
		_MainTex ("Albedo", 2D) = "white" {}
		_Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
		[HideInInspector] _Mode ("__mode", Float) = 0
		[HideInInspector] _SrcBlend ("__src", Float) = 1
		[HideInInspector] _DstBlend ("__dst", Float) = 0
		[HideInInspector] _ZWrite ("__zw", Float) = 1
	}
	SubShader {
		Tags { "PerformanceChecks"="False" "RenderType"="Opaque" }

		Pass {
			Name "SHADOWCASTER"
			Tags { "LightMode"="ShadowCaster" "PerformanceChecks"="False" "RenderType"="Opaque" "SHADOWSUPPORT"="true" }
			ZWrite On
			ZTest LEqual
			Cull Back

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#pragma multi_compile_shadowcaster
			#pragma shader_feature _ALPHATEST_ON
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;
			float4 _Color;
			float _Cutoff;

			struct v2f {
				V2F_SHADOW_CASTER;
				float2 uv : TEXCOORD1;
			};

			v2f vert (appdata_base v)
			{
				v2f o;
				TRANSFER_SHADOW_CASTER_NORMALOFFSET(o)
				o.uv = v.texcoord.xy * _MainTex_ST.xy + _MainTex_ST.zw;
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				#if defined(_ALPHATEST_ON)
				clip(tex2D(_MainTex, i.uv).a * _Color.a - _Cutoff);
				#endif
				SHADOW_CASTER_FRAGMENT(i)
			}
			ENDCG
		}
	}
}
