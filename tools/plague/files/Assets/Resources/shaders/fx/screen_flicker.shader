// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "FX/Screen Flicker"
{
	Properties
	{
		_TintColor ("Tint Color", Color) = (0.5,0.5,0.5,0.5)
		_MainTex ("Main Texture", 2D) = "white" {}
		_Interlace ("Interlace Texture", 2D) = "white" {}
	}
	SubShader
	{
		Tags { "Queue" = "Transparent" }
		Pass
		{
			Blend SrcAlpha One
			ColorMask RGB
			Cull Off
			Lighting Off
			ZWrite Off

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"
			sampler2D _MainTex;
			sampler2D _Interlace;
			float4 _MainTex_ST;
			float4 _Interlace_ST;
			fixed4 _TintColor;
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
				float2 uvMain : TEXCOORD0;
				float2 uvInterlace : TEXCOORD1;
			};
			v2f vert (appdata_t v)
			{
				v2f o;
				o.vertex = UnityObjectToClipPos(v.vertex);
				o.color = saturate(v.color);
				o.uvMain = TRANSFORM_TEX(v.texcoord, _MainTex);
				o.uvInterlace = TRANSFORM_TEX(v.texcoord, _Interlace);
				return o;
			}
			fixed4 frag (v2f i) : SV_Target
			{
				fixed4 c = i.color * _TintColor * tex2D(_MainTex, i.uvMain) * 2.0 * tex2D(_Interlace, i.uvInterlace);
				if (c.a <= 0.005) discard;
				return c * 2.0;
			}
			ENDCG
		}
	}
}
