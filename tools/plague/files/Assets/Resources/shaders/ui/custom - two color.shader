// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Two Color"
{
	Properties
	{
		_MainTex ("Base (RGB), Alpha (A)", 2D) = "white" {}
		_MaskTex ("Mask Texture", 2D) = "white" {}
		_Color ("Color", Color) = (1,1,1,1)
		_Second ("Second Color", Color) = (1,1,1,1)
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
			ZTest Off
			Offset -1, -1
			Blend SrcAlpha OneMinusSrcAlpha

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;
			sampler2D _MaskTex;
			fixed4 _Color;
			fixed4 _Second;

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
				// the mask's alpha picks between the two colours
				fixed m = tex2D(_MaskTex, i.texcoord).a;
				fixed4 col = tex2D(_MainTex, i.texcoord);
				return col * m * _Color + col * (1.0 - m) * _Second;
			}
			ENDCG
		}
	}
}
