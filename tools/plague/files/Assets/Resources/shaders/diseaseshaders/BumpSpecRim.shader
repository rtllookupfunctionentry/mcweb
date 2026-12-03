// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "BumpSpecRim"
{
	Properties
	{
		_Color ("Main Color", Color) = (1,1,1,0.5)
		_SpecColor ("Specular Color", Color) = (0.5,0.5,0.5,1)
		_Shininess ("Shininess", Range(0.03,1)) = 0.078125
		_MainTex ("Base (RGB) Gloss (A)", 2D) = "white" {}
		_BumpMap ("Bumpmap (RGB) Rim-Light Ramp (A)", 2D) = "bump" {}
		_RimLightColor ("Rimlight Color", Color) = (0.6,0.6,0.7,1)
		_RimLightRamp ("Rimlight Ramp", 2D) = "white" {}
	}
	SubShader
	{
		Tags { "RenderType" = "Opaque" }
		CGPROGRAM
		#pragma surface surf BlinnPhong
		sampler2D _MainTex;
		sampler2D _BumpMap;
		sampler2D _RimLightRamp;
		fixed4 _Color;
		half _Shininess;
		fixed4 _RimLightColor;
		struct Input
		{
			float2 uv_MainTex;
			float2 uv_BumpMap;
			float3 viewDir;
		};
		void surf (Input IN, inout SurfaceOutput o)
		{
			fixed4 tex = tex2D(_MainTex, IN.uv_MainTex);
			o.Albedo = tex.rgb * _Color.rgb;
			o.Gloss = tex.a;
			o.Specular = _Shininess;
			o.Normal = UnpackNormal(tex2D(_BumpMap, IN.uv_BumpMap));
			half rim = 1.0 - saturate(dot(normalize(IN.viewDir), o.Normal));
			o.Emission = _RimLightColor.rgb * tex2D(_RimLightRamp, float2(rim, 0.5)).rgb;
		}
		ENDCG
	}
	Fallback "Legacy Shaders/Bumped Specular"
}
