// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Unlit/Transparent Colored (Packed) (AlphaClip)"
{
	Properties
	{
		_MainTex ("Base (RGB), Alpha (A)", 2D) = "white" {}
	}
	SubShader
	{
		LOD 200
		Tags { "Queue" = "Transparent" "IgnoreProjector" = "True" "RenderType" = "Transparent" }
		Pass
		{
			Cull Off
			Lighting Off
			ZWrite Off
			Offset -1, -1
			ColorMask RGB
			Blend SrcAlpha OneMinusSrcAlpha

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
				// Packed fonts: each vertex colour channel above 0.5 picks a texture channel.
				half4 mask = tex2D(_MainTex, i.texcoord);
				half4 mixed = saturate(ceil(i.color - 0.5));
				half4 col = saturate((mixed * 0.51 - i.color) / -0.49);
				mask *= mixed;
				float2 c = abs(i.clipPos);
				if (1.0 - max(c.x, c.y) < 0.0) col.a = 0;
				col.a *= mask.r + mask.g + mask.b + mask.a;
				return col;
			}
			ENDCG
		}
	}
}
