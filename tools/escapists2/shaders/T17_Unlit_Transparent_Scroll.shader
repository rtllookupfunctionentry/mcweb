// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// texture * _Colour, alpha blended, uvs scrolled by _ScrollSpeed * _Time.y.
Shader "T17_Unlit_Transparent_Scroll" {
	Properties {
		_MainTex ("Texture", 2D) = "white" {}
		_Colour ("Colour", Vector) = (1,1,1,1)
		[HideInInspector] _ScrollSpeed ("ScrollSpeed", Vector) = (0,0,0,0)
	}
	SubShader {
		Tags { "RenderType"="Transparent" }
		LOD 100

		Pass {
			Tags { "RenderType"="Transparent" }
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
			float4 _Colour;
			float2 _ScrollSpeed;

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
				o.uv = _ScrollSpeed * _Time.y + TRANSFORM_TEX(v.uv, _MainTex);
				o.pos = UnityObjectToClipPos(v.vertex);
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				return tex2D(_MainTex, i.uv) * _Colour;
			}
			ENDCG
		}
	}
}
