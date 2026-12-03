// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Unlit/Depth"
{
	SubShader
	{
		LOD 100
		Tags { "Queue" = "Geometry+1" "RenderType" = "Opaque" }
		Pass
		{
			ZWrite On
			ZTest LEqual
			ColorMask 0
			Lighting Off

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"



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
				o.color = saturate(v.color);
				o.texcoord = v.texcoord;
				return o;
			}

			fixed4 frag (v2f i) : SV_Target
			{
				return i.color;
			}
			ENDCG
		}
	}
}
