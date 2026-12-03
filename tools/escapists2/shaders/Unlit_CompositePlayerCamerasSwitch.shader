// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Plain texture copy (no tint, no blending).
Shader "Unlit/CompositePlayerCamerasSwitch" {
	Properties {
		_MainTex ("Sprite Texture", 2D) = "white" {}
	}
	SubShader {
		Tags { "IgnoreProjector"="true" "PreviewType"="Plane" "Queue"="Transparent" "RenderType"="Opaque" }

		Pass {
			Tags { "IgnoreProjector"="true" "PreviewType"="Plane" "Queue"="Transparent" "RenderType"="Opaque" }
			ZWrite Off
			ZTest LEqual
			Cull Off

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex;

			struct appdata {
				float4 vertex : POSITION;
				float2 uv : TEXCOORD0;
			};

			struct v2f {
				float4 pos : SV_POSITION;
				float2 uv : TEXCOORD0;
			};

			v2f vert (appdata v)
			{
				v2f o;
				o.pos = mul(UNITY_MATRIX_VP, mul(unity_ObjectToWorld, v.vertex));
				o.uv = v.uv;
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				return tex2D(_MainTex, i.uv);
			}
			ENDCG
		}
	}
}
