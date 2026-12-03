// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Country Overlay No Intel"
{
	Properties
	{
		_MainTex ("Base (RGB), Alpha (A)", 2D) = "white" {}
		_BumpMap ("Normalmap", 2D) = "bump" {}
		_OverlayTex ("Overlay Texture", 2D) = "white" {}
		_OverlayRotation ("Overlay Rotation", Range(0, 360)) = 0
		_Glow ("Glow", Range(0.001, 1)) = 1
		_GlowColor ("GlowColor", Color) = (1,1,1,1)
		_Desaturate ("Desaturate", Range(0.001, 1)) = 0.5
		_Blend ("Blend", Color) = (1,1,1,1)
		_Tint ("Tint", Color) = (1,1,1,1)
		_BorderColor ("BorderColor", Color) = (1,1,1,1)
		_BorderThreshold ("BorderThreshold", Range(0, 1)) = 0.9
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
			float4 _OverlayTex_ST;
			float _OverlayRotation;
			float _Glow;
			float _Desaturate;
			fixed4 _GlowColor;
			fixed4 _Blend;
			fixed4 _Tint;
			fixed4 _BorderColor;
			float _BorderThreshold;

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
				// the overlay pattern: world space, scaled and rotated
				float s, c;
				sincos(_OverlayRotation * 0.017453292, s, c);
				float2 p = i.worldPos.xy * _OverlayTex_ST.xy + _OverlayTex_ST.zw;
				fixed4 ov = tex2D(_OverlayTex, float2(c * p.x - s * p.y, c * p.y + s * p.x));
				float ova = ov.a * ov.r * _Glow;
				fixed4 base = tex2D(_MainTex, i.texcoord);
				base.rgb = lerp(base.rgb, _Blend.rgb, _Blend.a);
				float3 tinted = base.rgb * i.color.rgb;
				float grey = dot(tinted, float3(0.3, 0.6, 0.1));
				float3 rgb = lerp(tinted, grey.xxx, _Desaturate);
				rgb = lerp(rgb, ov.rgb * _GlowColor.rgb, ova);
				rgb *= _Tint.rgb;
				// the country border (texture alpha above the threshold)
				float b = (base.a >= _BorderThreshold ? 1.0 : 0.0) * _BorderColor.a;
				float4 bc = b * _BorderColor;
				float w = b * base.a * bc.a;
				rgb = lerp(rgb, bc.rgb * base.a, w);
				return fixed4(rgb, 1.0);
			}
			ENDCG
		}
	}
}
