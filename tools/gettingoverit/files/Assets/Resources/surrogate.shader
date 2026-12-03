// MC-Web: puts the low-resolution cloud target (RT_FogVolume, drawn by
// Hidden/FogVolume from FogVolumeRenderer's camera) on screen where a cloud
// box is (AssetRipper exports only a placeholder).
Shader "Hidden/Fog Volume/Surrogate" {
	Properties {
		[HideInInspector] _SrcBlend ("__src", Float) = 5
	}
	SubShader {
		Tags { "Queue"="Transparent" "IgnoreProjector"="True" "RenderType"="None" }
		Pass {
			Cull Front
			ZWrite Off
			ZTest [_ztest]
			Blend [_SrcBlend] OneMinusSrcAlpha
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D RT_FogVolume;
			float _SrcBlend;

			struct v2f {
				float4 pos : SV_POSITION;
				float4 screen : TEXCOORD0;
			};

			v2f vert(appdata_base v) {
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.screen = ComputeScreenPos(o.pos);
				return o;
			}

			float4 frag(v2f i) : SV_Target {
				// The target holds premultiplied colour; SrcAlpha blending wants it straight.
				float4 c = tex2D(RT_FogVolume, i.screen.xy / i.screen.w);
				if (_SrcBlend > 1.5) c.rgb /= max(c.a, 1e-4);
				return c;
			}
			ENDCG
		}
	}
	Fallback Off
}
