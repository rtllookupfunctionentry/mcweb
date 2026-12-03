// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/BRDF-Fake"
{
	Properties
	{
		_MainTex ("Base (RGB)", 2D) = "white" {}
		_Ramp2D ("BRDF Ramp", 2D) = "gray" {}
	}
	SubShader
	{
		LOD 200
		Tags { "RenderType" = "Opaque" }

		CGPROGRAM
		#pragma surface surf Ramp
		sampler2D _MainTex;
		sampler2D _Ramp2D;
		half4 LightingRamp (SurfaceOutput s, half3 lightDir, half3 viewDir, half atten)
		{
			half2 uv = half2(dot(s.Normal, viewDir) * 0.8, dot(s.Normal, lightDir) * 0.3 + 0.5);
			return half4(tex2D(_Ramp2D, uv).rgb, s.Alpha);
		}
		struct Input
		{
			float2 uv_MainTex;
		};
		void surf (Input IN, inout SurfaceOutput o)
		{
			o.Albedo = tex2D(_MainTex, IN.uv_MainTex).rgb;
		}
		ENDCG
	}
	Fallback "Diffuse"
}
