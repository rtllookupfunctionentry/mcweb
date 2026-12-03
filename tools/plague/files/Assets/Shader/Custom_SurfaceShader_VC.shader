// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/SurfaceShader_VC"
{
	Properties
	{
		_Color ("Color", Color) = (1,1,1,1)
		_MainTex ("Albedo (RGB)", 2D) = "white" {}
		_Normal ("Normap Map", 2D) = "bump" {}
		_NormalStrength ("Normal Strength", Float) = 1
	}
	SubShader
	{
		LOD 200
		Tags { "Queue" = "Transparent" "RenderType" = "Transparent" }
		ColorMask RGB

		CGPROGRAM
		#pragma surface surf Standard alpha:fade
		#pragma target 3.0
		sampler2D _MainTex;
		sampler2D _Normal;
		fixed4 _Color;
		float _NormalStrength;
		struct Input
		{
			float2 uv_MainTex;
			float4 color : COLOR;
		};
		void surf (Input IN, inout SurfaceOutputStandard o)
		{
			fixed4 c = tex2D(_MainTex, IN.uv_MainTex) * _Color;
			o.Albedo = c.rgb * IN.color.rgb;
			o.Normal = UnpackScaleNormal(tex2D(_Normal, IN.uv_MainTex), _NormalStrength);
			o.Metallic = 0;
			o.Smoothness = 0;
			o.Alpha = c.a * IN.color.a;
		}
		ENDCG
	}
	Fallback "Diffuse"
}
