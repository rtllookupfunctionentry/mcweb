// MC-Web: written to match the game's compiled shader (AssetRipper exports
// only a placeholder). The lake: grabs the screen behind it, wobbles it with a
// scrolling noise texture, tints it with depth, and draws a bright moving
// line along the surface.
Shader "Unlit/Water" {
	Properties {
		_MainTex ("Texture", 2D) = "white" {}
		_SkyColor ("Sky Color", Color) = (1,1,1,1)
		_WaterColor ("Water Color", Color) = (0.2,0.4,0.6,1)
	}
	SubShader {
		Tags { "Queue"="Overlay" "RenderType"="Transparent" }
		LOD 100
		GrabPass { }
		Pass {
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex, _GrabTexture;
			float4 _MainTex_ST, _SkyColor, _WaterColor;

			struct v2f { float2 uv : TEXCOORD0; float4 pos : SV_POSITION; float4 grab : TEXCOORD1; };

			v2f vert(float4 vertex : POSITION, float2 uv : TEXCOORD0) {
				v2f o;
				o.uv = TRANSFORM_TEX(uv, _MainTex);
				o.pos = UnityObjectToClipPos(vertex);
				o.grab = ComputeGrabScreenPos(o.pos);
				return o;
			}

			float4 frag(v2f i) : SV_Target {
				float t = _Time.x;
				float surface = i.uv.y + sin((i.uv.x - 0.7 * t) * 37.0) * 0.0015 + sin((i.uv.x - t) * 46.0) * 0.0015;
				float edge = 1.0 - saturate((0.997 - surface) * 120.0);
				float glint = max(edge * 10.0 - 9.0, 0.0);
				float4 sky = min(edge + edge, 1.0) * _SkyColor * 0.4;
				float2 wobble = tex2D(_MainTex, i.uv + float2(t, 0)).xy * 0.01;
				wobble.y += sin(edge + edge) * 0.1;
				float2 at = i.grab.xy * 0.98 - wobble;
				float4 behind = (tex2D(_GrabTexture, at) + tex2D(_GrabTexture, at + 0.001) + tex2D(_GrabTexture, at - 0.001)) * 0.333333;
				float deep = min(saturate(1.0 - i.uv.y) * 10.0, 1.0);
				float4 water = (behind - deep * _WaterColor) * ((1.0 - deep) * (1.0 - _WaterColor)) + sky;
				return saturate(lerp(water, tex2D(_GrabTexture, i.grab.xy), glint));
			}
			ENDCG
		}
	}
}
