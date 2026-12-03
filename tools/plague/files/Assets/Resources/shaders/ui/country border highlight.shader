// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Country Borders"
{
	Properties
	{
		_MainTex ("Base (RGB), Alpha (A)", 2D) = "white" {}
		_BumpMap ("Normalmap", 2D) = "bump" {}
		_Color ("Main Color", Color) = (1,1,1,1)
		_BorderColor ("BorderColor", Color) = (1,1,1,1)
		_BorderThreshold ("BorderThreshold", Range(0,1)) = 0.9
		_InfectColor ("InfectColor", Color) = (1,1,1,0)
	}
	SubShader
	{
		LOD 300
		Tags { "RenderType" = "Opaque" }

		CGPROGRAM
		#pragma surface surf Lambert
		#pragma target 3.0
		sampler2D _MainTex;
		sampler2D _BumpMap;
		fixed4 _Color;
		struct Input
		{
			float2 uv_MainTex;
			float2 uv_BumpMap;
		};
		void surf (Input IN, inout SurfaceOutput o)
		{
			o.Albedo = tex2D(_MainTex, IN.uv_MainTex).rgb * _Color.rgb;
			o.Alpha = 1;
			o.Normal = UnpackNormal(tex2D(_BumpMap, IN.uv_BumpMap));
		}
		ENDCG

		// Border / infection tint drawn over the lit map.
		Pass
		{
			Tags { "RenderType" = "Opaque" }
			ZWrite On
			Cull Back
			Blend SrcAlpha OneMinusSrcAlpha

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"
			sampler2D _MainTex;
			float4 _MainTex_ST;
			fixed4 _BorderColor;
			float _BorderThreshold;
			fixed4 _InfectColor;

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
				float a = tex2D(_MainTex, i.texcoord).a * i.color.a;
				float4 border = (a >= _BorderThreshold ? 1.0 : 0.0) * _BorderColor.a * _BorderColor;
				float k = border.a * a;
				return _InfectColor * (1.0 - k) + (k + 1.0 - _InfectColor.a) * a * border;
			}
			ENDCG
		}
	}
}
