// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Colored Masked UCG Invert"
{
	Properties
	{
		_MainTex ("Base (RGB), Alpha (A)", 2D) = "white" {}
		_MaskTex ("Mask Texture", 2D) = "white" {}
		_MaskFactor ("Factor", Range(0.001, 1)) = 1
		_MaskInvert ("Invert", Float) = 0
	}
	SubShader
	{
		LOD 100
		Tags { "Queue" = "Transparent" "IgnoreProjector" = "True" "RenderType" = "Transparent" }
		Pass
		{
			Cull Off
			Lighting Off
			ZWrite Off
			Offset -1, -1
			Blend SrcAlpha OneMinusSrcAlpha

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;
			sampler2D _MaskTex;
			float _MaskFactor;
			float _MaskInvert;

			struct appdata_t
			{
				float4 vertex : POSITION;
				fixed4 color : COLOR;
				float2 texcoord : TEXCOORD0;
			};
			struct v2f
			{
				float4 vertex : SV_POSITION;
				fixed4 color : COLOR;
				float2 texcoord : TEXCOORD0;
			};
			v2f vert (appdata_t v)
			{
				v2f o;
				o.vertex = UnityObjectToClipPos(v.vertex);
				o.color = v.color;
				o.texcoord = TRANSFORM_TEX(v.texcoord, _MainTex);
				return o;
			}

			fixed4 frag (v2f i) : SV_Target
			{
				fixed4 col = tex2D(_MainTex, i.texcoord) * i.color;
				float invert = _MaskInvert >= 0.5 ? 1.0 : 0.0;
				col.rgb += invert * (1.0 - 2.0 * col.rgb);
				fixed4 mask = tex2D(_MaskTex, saturate((i.texcoord - 0.5) / _MaskFactor + 0.5));
				col.a *= mask.a;
				return col;
			}
			ENDCG
		}
	}
}
