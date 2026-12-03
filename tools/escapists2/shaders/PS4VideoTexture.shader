// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Video frame from luma (_MainTex.r) + chroma (_CromaTex.rg): v is flipped against _MainTex_ST.y,
// then BT.601 YUV -> RGB, opaque.
Shader "PS4VideoTexture" {
	Properties {
		_MainTex ("Luminance Texture", 2D) = "white" {}
		_CromaTex ("croma texture", 2D) = "white" {}
	}
	SubShader {

		Pass {
			ZWrite On
			ZTest LEqual
			Cull Back

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;
			sampler2D _CromaTex;

			struct appdata {
				float4 vertex : POSITION;
				float2 texcoord : TEXCOORD0;
			};

			struct v2f {
				float4 pos : SV_POSITION;
				float2 uv : TEXCOORD0;
			};

			v2f vert (appdata v)
			{
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.uv = TRANSFORM_TEX(v.texcoord, _MainTex);
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				float2 uv = float2(i.uv.x, (1.0 - i.uv.y) - (1.0 - _MainTex_ST.y));
				float3 yuv;
				yuv.x = tex2D(_MainTex, uv).r - 0.0625;
				yuv.yz = tex2D(_CromaTex, uv).rg - 0.5;

				float4 col;
				col.r = dot(float2(1.1644, 1.7927), yuv.xz);
				col.g = dot(float3(1.1644, -0.2133, -0.5329), yuv.xyz);
				col.b = dot(float2(1.1644, 2.1124), yuv.xy);
				col.a = 1.0;
				return col;
			}
			ENDCG
		}
	}
}
