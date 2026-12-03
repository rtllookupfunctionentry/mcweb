// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Three bands along uv.x: fill (_CenterColour/_FillAlpha), past _Border1Threshold border 1,
// past _Border2Threshold border 2. Colours/thresholds are not properties (set from script).
Shader "T17_Marquee" {
	Properties {
		[HideInInspector] _Mode ("__mode", Float) = 0
		[HideInInspector] _SrcBlend ("__src", Float) = 1
		[HideInInspector] _DstBlend ("__dst", Float) = 1
		[HideInInspector] _ZWrite ("__zw", Float) = 1
	}
	SubShader {
		Tags { "IgnoreProjector"="true" "Queue"="Transparent" "RenderType"="Transparent" }

		Pass {
			Tags { "IgnoreProjector"="true" "Queue"="Transparent" "RenderType"="Transparent" }
			Blend SrcAlpha OneMinusSrcAlpha
			ZWrite [_ZWrite]
			ZTest LEqual
			Cull Back

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			float4 _CenterColour;
			float4 _Border1Colour;
			float4 _Border2Colour;
			float _Border1Threshold;
			float _Border2Threshold;
			float _FillAlpha;
			float _Border1Alpha;
			float _Border2Alpha;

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
				o.uv = v.uv;
				o.pos = UnityObjectToClipPos(v.vertex);
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				bool b1 = _Border1Threshold < i.uv.x;
				bool b2 = _Border2Threshold < i.uv.x;
				float4 col;
				col.rgb = b2 ? _Border2Colour.rgb : (b1 ? _Border1Colour.rgb : _CenterColour.rgb);
				col.a = b2 ? _Border2Alpha : (b1 ? _Border1Alpha : _FillAlpha);
				return col;
			}
			ENDCG
		}
	}
}
