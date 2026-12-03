// MC-Web: written to match the game's compiled shader (AssetRipper exports
// only a placeholder). GrassMovement2's wind and cut-out, with the normal
// turned towards the camera so both sides of a blade are lit alike.
Shader "Custom/GrassMovement" {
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

		struct Input { float2 uv_MainTex; float3 viewDir; float3 meshNormal; };

		void vert(inout appdata_full v, out Input o) {
			UNITY_INITIALIZE_OUTPUT(Input, o);
			GrassWind(v);
			o.meshNormal = v.normal;
		}

		void surf(Input IN, inout SurfaceOutputStandard o) {
			fixed4 c = tex2D(_MainTex, IN.uv_MainTex) * _Color;
			o.Albedo = c.rgb;
			o.Metallic = _Metallic;
			o.Smoothness = _Glossiness;
			o.Normal = normalize(IN.meshNormal * (dot(IN.meshNormal, IN.viewDir) * c.a));
			o.Alpha = c.a > 0.1 ? c.a : 0.0;
		}
		ENDCG
	}
	FallBack "Diffuse"
}
