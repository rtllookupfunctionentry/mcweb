// MC-Web: written to match the game's compiled shader (AssetRipper exports
// only a placeholder). Solid snow with the snow shade ramp, translucency and
// glitter (see SnowLighting.cginc).
Shader "Blackfire Studio/Snow/Snow Full" {
	Properties {
		_Ramp ("Shade (RGB)", 2D) = "white" {}
		_RampPower ("Shade Intensity", Range(0,1)) = 1
		_MainTex ("Diffuse (RGB)", 2D) = "white" {}
		_GlitterTex ("Specular (RGB)", 2D) = "black" {}
		_Specular ("Specular Intensity", Range(0,5)) = 1
		_Shininess ("Shininess", Range(0.01,1)) = 0.08
		_Aniso ("Anisotropic Mask", Range(0,1)) = 0
		_Glitter ("Anisotropic Intensity", Range(0,15)) = 0.5
		_BumpTex ("Normal (RGB)", 2D) = "bump" {}
		_DepthTex ("Depth (R)", 2D) = "white" {}
		_Depth ("Translucency", Range(-2,1)) = 1
	}
	SubShader {
		Tags { "RenderType"="Opaque" }
		LOD 400
		CGPROGRAM
		#pragma surface surf Snow fullforwardshadows
		#pragma target 3.0
		#include "SnowLighting.cginc"

		sampler2D _MainTex, _BumpTex, _GlitterTex, _DepthTex;

		struct Input {
			float2 uv_MainTex;
			float2 uv_BumpTex;
			float2 uv_GlitterTex;
			float2 uv_DepthTex;
		};

		void surf(Input IN, inout SurfaceOutputSnow o) {
			o.Albedo = tex2D(_MainTex, IN.uv_MainTex).rgb;
			o.Normal = UnpackNormal(tex2D(_BumpTex, IN.uv_BumpTex));
			o.Glitter = tex2D(_GlitterTex, IN.uv_GlitterTex).rgb;
			o.Depth = tex2D(_DepthTex, IN.uv_DepthTex).r;
			o.Alpha = 1;
		}
		ENDCG
	}
	FallBack "Diffuse"
}
