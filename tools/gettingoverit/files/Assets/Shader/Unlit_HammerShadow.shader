// MC-Web: written to match the game's compiled shader (AssetRipper exports
// only a placeholder). Darkens what's behind it (a multiply), tinted by the
// scene's ground ambient colour; drawn only where something is in front.
Shader "Unlit/HammerShadow" {
	Properties {
		_MainTex ("Texture", 2D) = "white" {}
	}
	SubShader {
		Tags { "Queue"="Transparent" "RenderType"="Transparent" }
		LOD 100
		Pass {
			Blend Zero SrcColor
			ZWrite Off
			ZTest Greater
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;

			struct v2f { float2 uv : TEXCOORD0; float4 pos : SV_POSITION; };

			v2f vert(float4 vertex : POSITION, float2 uv : TEXCOORD0) {
				v2f o;
				o.pos = UnityObjectToClipPos(vertex);
				o.uv = TRANSFORM_TEX(uv, _MainTex);
				return o;
			}

			fixed4 frag(v2f i) : SV_Target {
				fixed4 tex = tex2D(_MainTex, i.uv);
				float3 ground = unity_AmbientGround.rgb;
				float low = min(min(ground.r, ground.g), ground.b);
				return fixed4(ground - low + tex.rgb, tex.a);
			}
			ENDCG
		}
	}
}
