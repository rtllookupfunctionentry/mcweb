// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Masked Photoshop Overlay Screenspace Blend"
{
	Properties
	{
		_MainTex ("Mask (R) Transition (A)", 2D) = "white" {}
		_PatternTex ("Pattern Texture", 2D) = "white" {}
		_Scale ("Scale", Float) = 1
		_Color ("Color", Color) = (1,1,1,1)
		_GradientPower ("Gradient Strength", Float) = 0.5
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
			Blend One One

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"
			sampler2D _MainTex;
			sampler2D _PatternTex;
			float _Scale;
			fixed4 _Color;
			float _GradientPower;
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
				float4 uv : TEXCOORD0; // xy: pattern uv, zw: screen position of the mask
			};
			v2f vert (appdata_t v)
			{
				v2f o;
				o.vertex = UnityObjectToClipPos(v.vertex);
				o.color = v.color * _Color;
				o.uv.xy = v.texcoord;
				o.uv.zw = ComputeScreenPos(o.vertex).xy;
				return o;
			}
			fixed4 frag (v2f i) : SV_Target
			{
				fixed4 pattern = tex2D(_PatternTex, i.uv.xy * _Scale);
				fixed4 mask = tex2D(_MainTex, i.uv.zw);
				fixed p = lerp(pattern.r, pattern.a, mask.a);
				return (p * i.color + _GradientPower) * mask.r;
			}
			ENDCG
		}
	}
}
