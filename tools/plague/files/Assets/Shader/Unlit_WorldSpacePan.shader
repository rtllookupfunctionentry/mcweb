// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Unlit/WorldSpacePan"
{
	Properties
	{
		_TextureScale ("Texture Scale", Float) = 1
		_MainTex ("MainTex", 2D) = "white" {}
		_SecondTex ("Second Texture", 2D) = "white" {}
		_ScrollSpeed ("Scroll Speed", Vector) = (0,1,0,0)
		_SecondScroll ("Second Scroll Speed", Vector) = (0,-1,0,0)
		_SecondAlpha ("Second Alpha", Float) = 1
		_ScrollOffset ("Scroll Offset", Float) = 1
		_MainTint ("Color Tint", Color) = (1,1,1,1)
		_SecondTint ("Second Tint", Color) = (1,1,1,1)
		_OverallAlpha ("Overall Alpha", Float) = 1
		_FadeTime ("Fade Time", Float) = 1
	}
	SubShader
	{
		Tags { "Queue" = "Transparent" "RenderType" = "Transparent" }
		Pass
		{
			ZWrite On
			ZTest Off
			Cull Back
			Offset -1, 1
			Blend SrcAlpha OneMinusSrcAlpha

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"
			sampler2D _MainTex;
			sampler2D _SecondTex;
			float _TextureScale;
			float _SecondAlpha;
			float2 _ScrollSpeed;
			float2 _SecondScroll;
			float4 _MainTint;
			float4 _SecondTint;
			float _OverallAlpha;
			float _ScrollOffset;
			float _FadeTime;
			struct v2f
			{
				float4 vertex : SV_POSITION;
				float3 worldPos : TEXCOORD0;
			};
			v2f vert (appdata_base v)
			{
				v2f o;
				o.vertex = UnityObjectToClipPos(v.vertex);
				o.worldPos = mul(unity_ObjectToWorld, v.vertex).xyz;
				return o;
			}
			fixed4 frag (v2f i) : SV_Target
			{
				// two layers scrolling past each other, cross-fading with _FadeTime
				float2 uv = i.worldPos.xy / _TextureScale;
				float4 a = tex2D(_MainTex, uv + _ScrollSpeed * _ScrollOffset) * _MainTint;
				float4 b = tex2D(_SecondTex, uv + _SecondScroll * _ScrollOffset);
				b.a *= _SecondAlpha;
				b *= _SecondTint;
				b.a *= (sin(_FadeTime + 2.0) * 0.5 + 0.5) * 0.5 + 0.5;
				a.a *= (sin(_FadeTime) * 0.5 + 0.5) * 0.5 + 0.5;
				float4 c = a + b;
				return float4(c.rgb, c.a * _OverallAlpha);
			}
			ENDCG
		}
	}
}
