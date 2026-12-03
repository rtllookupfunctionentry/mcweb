// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Photoshop/Overlay (SoftClip)"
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
				float2 factor = (float2(1.0, 1.0) - abs(i.clipPos)) * _ClipSharpness;
				float fade = saturate(min(factor.x, factor.y));
				fixed4 col = tex2D(_MainTex, i.texcoord) * i.color;
				col.a *= fade;
				col.rgb *= 2.0;
				// lerp to grey (no change under a 2x multiply) by the alpha
				return 0.5 + col.a * (col - 0.5);
			}
			ENDCG
		}
	}
}
