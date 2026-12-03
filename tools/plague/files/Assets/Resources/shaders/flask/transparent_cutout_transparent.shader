// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Transparent/Cutout/Transparent"
{
	Properties
	{
		_Color ("Main Color", Color) = (1,1,1,1)
		_MainTex ("Base (RGB) Trans (A)", 2D) = "white" {}
		_CutTex ("Cutout (A)", 2D) = "white" {}
		_Cutoff ("Alpha cutoff", Range(0,1)) = 0.5
	}
	SubShader
	{
		LOD 200
		Tags { "Queue" = "Transparent" "IgnoreProjector" = "True" "RenderType" = "Transparent" }
		ColorMask RGB

		CGPROGRAM
		#pragma surface surf Lambert alpha:blend
		sampler2D _MainTex;
		sampler2D _CutTex;
		fixed4 _Color;
		float _Cutoff;
		struct Input
		{
			float2 uv_MainTex;
		};
		void surf (Input IN, inout SurfaceOutput o)
		{
			fixed4 c = tex2D(_MainTex, IN.uv_MainTex) * _Color;
			o.Albedo = c.rgb;
			o.Alpha = tex2D(_CutTex, IN.uv_MainTex).a > _Cutoff ? c.a : 0.0;
		}
		ENDCG
	}
	Fallback "Transparent/VertexLit"
}
