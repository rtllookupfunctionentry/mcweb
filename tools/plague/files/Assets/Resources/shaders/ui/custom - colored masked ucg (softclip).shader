// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Colored Masked UCG (SoftClip)"
{
	Properties
	{
		_MainTex ("Base (RGB), Alpha (A)", 2D) = "white" {}
		_MaskTex ("Mask Texture", 2D) = "white" {}
		_MaskFactor ("Factor", Range(0.001, 1)) = 1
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
			sampler2D _MaskTex;
			float _MaskFactor;
			float2 _ClipSharpness;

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
				fixed4 mask = tex2D(_MaskTex, saturate((i.texcoord - 0.5) / _MaskFactor + 0.5));
				float2 factor = (float2(1.0, 1.0) - abs(i.clipPos)) * _ClipSharpness;
				float fade = saturate(min(factor.x, factor.y));
				fixed4 col = tex2D(_MainTex, i.texcoord) * i.color;
				col.a = mask.a * fade * col.a;
				return col;
			}
			ENDCG
		}
	}
}
