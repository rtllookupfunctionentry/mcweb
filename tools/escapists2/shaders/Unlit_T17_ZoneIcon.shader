// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// texture * _Color, cut out below alpha 0.5, alpha blended.
Shader "Unlit/T17_ZoneIcon" {
	Properties {
		[HideInInspector] _Mode ("__mode", Float) = 0
		[HideInInspector] _SrcBlend ("__src", Float) = 1
		[HideInInspector] _DstBlend ("__dst", Float) = 1
		[HideInInspector] _ZWrite ("__zw", Float) = 1
		_Color ("Color", Vector) = (1,1,1,1)
		_MainTex ("Albedo", 2D) = "white" {}
	}
	SubShader {
		Tags { "IgnoreProjector"="true" "Queue"="Transparent-1" "RenderType"="Transparent" }

		Pass {
			Tags { "IgnoreProjector"="true" "Queue"="Transparent-1" "RenderType"="Transparent" }
			Blend SrcAlpha OneMinusSrcAlpha
			ZWrite On
			ZTest LEqual
			Cull Back

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;
			float4 _Color;

			struct appdata {
				float3 vertex : POSITION;
				float2 uv : TEXCOORD0;
			};

			struct v2f {
				float2 uv : TEXCOORD0;
				float4 pos : SV_POSITION;
			};

			v2f vert (appdata v)
			{
				v2f o;
				o.uv = TRANSFORM_TEX(v.uv, _MainTex);
				o.pos = UnityObjectToClipPos(v.vertex);
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				float4 col = tex2D(_MainTex, i.uv) * _Color;
				if (col.a < 0.5)
					discard;
				return col;
			}
			ENDCG
		}
	}
}
