// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Masked Photoshop Overlay"
{
	Properties
	{
		_MainTex ("Base (RGB) Trans (A)", 2D) = "white" {}
		_OverlayTex ("Overlay Texture", 2D) = "white" {}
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
			sampler2D _OverlayTex;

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
				float3 worldPos : TEXCOORD2;
			};
			v2f vert (appdata_t v)
			{
				v2f o;
				o.vertex = UnityObjectToClipPos(v.vertex);
				o.color = v.color;
				o.texcoord = v.texcoord;
				o.worldPos = mul(unity_ObjectToWorld, v.vertex).xyz;
				return o;
			}

			fixed4 frag (v2f i) : SV_Target
			{
				// the overlay pattern is in world space; the widget's red channel masks it
				fixed4 col = tex2D(_OverlayTex, i.worldPos.xy) * i.color;
				col.rgb *= 2.0;
				col *= tex2D(_MainTex, i.texcoord).r;
				// lerp to grey (no change under a 2x multiply) by the alpha
				return 0.5 + col.a * (col - 0.5);
			}
			ENDCG
		}
	}
}
