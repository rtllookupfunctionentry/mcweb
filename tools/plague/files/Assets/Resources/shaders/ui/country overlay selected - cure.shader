// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Country Overlay Selected - Cure"
{
	Properties
	{
		_MainTex ("Base (RGB), Alpha (A)", 2D) = "white" {}
		_BumpMap ("Normalmap", 2D) = "bump" {}
		_OverlayTex ("Overlay Texture", 2D) = "white" {}
		_Glow ("Glow", Range(0.001, 1)) = 1
		_GlowColor ("GlowColor", Color) = (1,1,1,1)
		_Scale ("Border Scale", Float) = 1
		_Power ("Border Power", Float) = 1
	}
	SubShader
	{
		LOD 300
		Tags { "Queue" = "Overlay" "RenderType" = "Transparent" }
		Pass
		{
			Cull Back
			Lighting Off
			ZWrite On
			ZTest Always
			Blend SrcAlpha OneMinusSrcAlpha

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;
			sampler2D _OverlayTex;
			float _Glow;
			fixed4 _GlowColor;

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
				o.texcoord = TRANSFORM_TEX(v.texcoord, _MainTex);
				o.worldPos = mul(unity_ObjectToWorld, v.vertex).xyz;
				return o;
			}

			fixed4 frag (v2f i) : SV_Target
			{
				fixed4 col = tex2D(_MainTex, i.texcoord) * i.color;
				float g = col.a * _Glow;
				col = col * (1.0 - g) + g * _GlowColor;
				float k = _Glow * 0.5 + g;
				float h = g * 1.75;
				fixed n = tex2D(_OverlayTex, i.worldPos.xy * 0.4).r;
				float a = h * n;
				col = col * (1.0 - k * a) + k * a * _GlowColor;
				return saturate(n * h + col);
			}
			ENDCG
		}
	}
}
