// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Rim Bumpmapped"
{
	Properties
	{
		_RimPower ("Rim Power", Range(0,5)) = 0.5
		_AlphaOutput ("AlphaOutput", Range(0,1)) = 1
		_RimColor ("Rim Color", Color) = (1,0.7342659,0,1)
		_MainTex ("Main Texture", 2D) = "white" {}
		_BumpMap ("Normal map", 2D) = "bump" {}
		_Color ("Color", Color) = (0,0,0,1)
		_Emission ("Emission Color", Color) = (1,1,1,1)
		_EmissionMap ("Emission map", 2D) = "black" {}
	}
	SubShader
	{
		Tags { "Queue" = "Transparent" "IgnoreProjector" = "True" "RenderType" = "Transparent" }

		// Depth only, so the transparent model hides its own back parts.
		Pass
		{
			ZWrite On
			ColorMask 0
		}

		ColorMask RGB
		CGPROGRAM
		#pragma surface surf Lambert alpha:blend noforwardadd
		#pragma target 3.0
		sampler2D _MainTex;
		sampler2D _BumpMap;
		sampler2D _EmissionMap;
		fixed4 _Color;
		fixed4 _Emission;
		fixed4 _RimColor;
		float _RimPower;
		float _AlphaOutput;
		struct Input
		{
			float2 uv_MainTex;
			float2 uv_BumpMap;
			float3 viewDir;
		};
		void surf (Input IN, inout SurfaceOutput o)
		{
			o.Albedo = tex2D(_MainTex, IN.uv_MainTex).rgb * _Color.rgb * _Color.a;
			o.Normal = UnpackNormal(tex2D(_BumpMap, IN.uv_BumpMap));
			half rim = 1.0 - saturate(dot(normalize(IN.viewDir), o.Normal));
			o.Emission = (_RimColor.rgb * pow(rim, _RimPower) + tex2D(_EmissionMap, IN.uv_MainTex).rgb * _Emission.rgb) * _AlphaOutput;
			o.Alpha = _AlphaOutput;
		}
		ENDCG
	}
	Fallback "Diffuse"
}
