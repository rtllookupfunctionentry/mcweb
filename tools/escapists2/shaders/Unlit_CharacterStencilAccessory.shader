// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Head version of Unlit/CharacterStencil: writes _CharacterID where
// hat + upper + lower + hair * hairmask alpha >= 0.9.
Shader "Unlit/CharacterStencilAccessory" {
	Properties {
		_CharacterID ("Character ID", Float) = 0
		_HairTex ("Hair", 2D) = "black" {}
		_HairMaskTex ("Hair Mask", 2D) = "white" {}
		_HatTex ("Hat", 2D) = "black" {}
		_UpperAccTex ("Upper Acc.", 2D) = "black" {}
		_LowerAccTex ("Lower Acc.", 2D) = "black" {}
	}
	SubShader {
		Tags { "RenderType"="Opaque" }

		Pass {
			Tags { "RenderType"="Opaque" }
			ZWrite Off
			ZTest LEqual
			Cull Off

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _HairTex;
			sampler2D _HairMaskTex;
			float4 _HairMaskTex_ST;
			sampler2D _HatTex;
			sampler2D _UpperAccTex;
			sampler2D _LowerAccTex;
			float _CharacterID;

			struct appdata {
				float4 vertex : POSITION;
				float2 uv : TEXCOORD0;
			};

			struct v2f {
				float2 uv : TEXCOORD0;
				float4 pos : SV_POSITION;
			};

			v2f vert (appdata v)
			{
				v2f o;
				o.uv = v.uv * _HairMaskTex_ST.xy + _HairMaskTex_ST.zw;
				o.pos = UnityObjectToClipPos(v.vertex.xyz);
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				float4 hat   = tex2D(_HatTex, i.uv);
				float4 upper = tex2D(_UpperAccTex, i.uv);
				float4 lower = tex2D(_LowerAccTex, i.uv);
				float4 hair  = tex2D(_HairTex, i.uv);
				float4 mask  = tex2D(_HairMaskTex, i.uv);
				float a = upper.w + lower.w;
				a = hat.w + a;
				a = hair.w * mask.x + a;
				if (a < 0.9) discard;
				return _CharacterID.xxxx;
			}
			ENDCG
		}
	}
}
