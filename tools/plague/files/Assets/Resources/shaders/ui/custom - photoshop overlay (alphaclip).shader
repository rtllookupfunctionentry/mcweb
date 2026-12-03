// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Photoshop/Overlay (AlphaClip)"
{
	Properties
	{
		_MainTex ("Base (RGB) Trans (A)", 2D) = "white" {}
	}
	SubShader
	{
		LOD 110
		Tags { "Queue" = "Transparent" "IgnoreProjector" = "True" "RenderType" = "Transparent" }
		Pass
		{
			Cull Off
			Lighting Off
			ZWrite Off
			Blend DstColor SrcColor

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;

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
				float2 clipPos : TEXCOORD1;
			};
			v2f vert (appdata_t v)
			{
				v2f o;
				o.vertex = UnityObjectToClipPos(v.vertex);
				o.color = v.color;
				o.texcoord = v.texcoord;
				o.clipPos = v.vertex.xy * _MainTex_ST.xy + _MainTex_ST.zw;
				return o;
			}

			fixed4 frag (v2f i) : SV_Target
			{
				float2 c = abs(i.clipPos);
				bool outside = 1.0 - max(c.x, c.y) < 0.0;
				fixed4 col = tex2D(_MainTex, i.texcoord) * i.color;
				if (outside) col.a = 0;
				col.rgb *= 2.0;
				// lerp to grey (no change under a 2x multiply) by the alpha
				return 0.5 + col.a * (col - 0.5);
			}
			ENDCG
		}
	}
}
