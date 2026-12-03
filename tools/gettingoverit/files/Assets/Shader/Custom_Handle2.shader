// MC-Web: written to match the game's compiled shader (AssetRipper exports
// only a placeholder). Unity's standard surface shader template, drawn before
// the scene and over everything (no depth test), so the handle never hides.
Shader "Custom/Handle2" {
	Properties {
		_Color ("Color", Color) = (1,1,1,1)
		_MainTex ("Albedo (RGB)", 2D) = "white" {}
		_Glossiness ("Smoothness", Range(0,1)) = 0.5
		_Metallic ("Metallic", Range(0,1)) = 0.0
	}
	SubShader {
		Tags { "Queue"="Geometry-1" "RenderType"="Opaque" }
		LOD 200
		ZTest Always
		CGPROGRAM
		#pragma surface surf Standard fullforwardshadows
		#pragma target 3.0

		sampler2D _MainTex;
		half _Glossiness, _Metallic;
		fixed4 _Color;

		struct Input { float2 uv_MainTex; };

		void surf(Input IN, inout SurfaceOutputStandard o) {
			fixed4 c = tex2D(_MainTex, IN.uv_MainTex) * _Color;
			o.Albedo = c.rgb;
			o.Metallic = _Metallic;
			o.Smoothness = _Glossiness;
			o.Alpha = c.a;
		}
		ENDCG
	}
	FallBack "Diffuse"
}
