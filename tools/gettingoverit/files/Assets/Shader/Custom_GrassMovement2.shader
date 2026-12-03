// MC-Web: written to match the game's compiled shader (AssetRipper exports
// only a placeholder). A cut-out Standard surface shader whose vertices sway
// in value-noise wind, more towards the top of the texture (uv.y).
Shader "Custom/GrassMovement2" {
	Properties {
		_Color ("Color", Color) = (1,1,1,1)
		_MainTex ("Albedo (RGB)", 2D) = "white" {}
		_Glossiness ("Smoothness", Range(0,1)) = 0.5
		_Metallic ("Metallic", Range(0,1)) = 0.0
		_Cutoff ("Cutoff", Range(0,1)) = 0.5
	}
	SubShader {
		Tags { "Queue"="Transparent" "RenderType"="Transparent" }
		LOD 200
		CGPROGRAM
		#pragma surface surf Standard fullforwardshadows vertex:vert alphatest:_Cutoff
		#pragma target 3.0
		#include "GrassWind.cginc"

		sampler2D _MainTex;
		half _Glossiness, _Metallic;
		fixed4 _Color;

		struct Input { float2 uv_MainTex; };

		void vert(inout appdata_full v) { GrassWind(v); }

		void surf(Input IN, inout SurfaceOutputStandard o) {
			fixed4 c = tex2D(_MainTex, IN.uv_MainTex) * _Color;
			o.Albedo = c.rgb;
			o.Metallic = _Metallic;
			o.Smoothness = _Glossiness;
			o.Alpha = c.a > 0.1 ? c.a : 0.0;
		}
		ENDCG
	}
	FallBack "Diffuse"
}
