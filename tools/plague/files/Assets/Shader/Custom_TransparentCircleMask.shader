// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/TransparentCircleMask"
{
	Properties
	{
		_MainTex ("MainTex", 2D) = "white" {}
		_Color ("Color", Color) = (1,1,1,1)
		_BackgroundColor ("BackgroundColor", Color) = (0.3686275,0,0,1)
		_GlowSize ("GlowSize", Range(0,1)) = 0.1058824
		_GlowStrength ("GlowStrength", Range(0,1)) = 1
		_GlowEdgeStrength ("GlowEdgeStrength", Range(0,1)) = 0.2552941
		_AlphaMultiply ("Alpha Multiply", Float) = 1
		[HideInInspector] _texcoord ("", 2D) = "white" {}
		[HideInInspector] __dirty ("", Int) = 1
	}
	SubShader
	{
		Tags { "Queue" = "Transparent+0" "RenderType" = "Custom" "IsEmissive" = "true" }
		Pass
		{
			Name "FORWARD"
			Tags { "LightMode" = "ForwardBase" }
			ZWrite On
			Cull Back
			Blend SrcAlpha OneMinusSrcAlpha

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#include "UnityCG.cginc"
			sampler2D _MainTex;
			float4 _MainTex_ST;
			float4 _texcoord_ST;
			float4 _Color;
			float4 _BackgroundColor;
			float _GlowSize;
			float _GlowStrength;
			float _GlowEdgeStrength;
			float _AlphaMultiply;
			struct v2f
			{
				float4 pos : SV_POSITION;
				float2 uv : TEXCOORD0;
			};
			v2f vert (appdata_base v)
			{
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.uv = TRANSFORM_TEX(v.texcoord, _texcoord);
				return o;
			}
			float4 frag (v2f i) : SV_Target
			{
				// the texture shows inside a soft-edged circle over the background colour
				float d = 1.0 - length(i.uv * 2.0 - 1.0);
				float circle = smoothstep(0.0, _GlowEdgeStrength, d * _GlowStrength - _GlowSize);
				float4 tex = tex2D(_MainTex, i.uv * _MainTex_ST.xy + _MainTex_ST.zw);
				float4 c = lerp(_BackgroundColor, tex * _Color, circle * tex.a * _Color.a);
				return float4(saturate(c.rgb), c.a * _AlphaMultiply);
			}
			ENDCG
		}
	}
}
