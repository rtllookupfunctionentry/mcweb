// MC-Web: written to match the game's compiled shader (AssetRipper exports
// only a placeholder). Adds a sprite's colour into the camera's motion-vector
// buffer, so post-processing motion blur smears along it.
Shader "Unlit/MotionBlurSprite" {
	Properties {
		color_map ("color_map", 2D) = "white" {}
		_Tint ("tint", Float) = 1
	}
	SubShader {
		Pass {
			Tags { "LightMode"="MotionVectors" }
			Blend One One
			ZWrite Off
			ZTest Less
			Cull Off
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D color_map;
			float _Tint;

			struct v2f { float4 pos : SV_POSITION; float4 uv : TEXCOORD0; };

			v2f vert(float4 vertex : POSITION, float4 uv : TEXCOORD0) {
				v2f o;
				o.pos = UnityObjectToClipPos(vertex);
				o.uv = uv;
				return o;
			}

			float4 frag(v2f i) : SV_Target {
				float4 tex = tex2D(color_map, i.uv.xy);
				return float4(tex.rgb * (_Tint * 0.1), tex.a);
			}
			ENDCG
		}
	}
}
