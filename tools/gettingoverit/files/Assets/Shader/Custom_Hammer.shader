// MC-Web: written to match the game's compiled shader (AssetRipper exports
// only a placeholder). A Standard surface shader: metallic and smoothness come
// from the alpha of the "Metallic" texture.
Shader "Custom/Hammer" {
	Properties {
		_Color ("Color", Color) = (1,1,1,1)
		_MainTex ("Albedo (RGB)", 2D) = "white" {}
		_Glossiness ("Smoothness", Range(0,1)) = 0.5
		_Metallic ("Metallic", 2D) = "white" {}
		_Normal ("Normal", 2D) = "bump" {}
	}
	SubShader {
		Tags { "RenderType"="Opaque" }
		LOD 200
		CGPROGRAM
		#pragma surface surf Standard fullforwardshadows
		#pragma target 3.0

		sampler2D _MainTex, _Metallic, _Normal;
		half _Glossiness;
		fixed4 _Color;

		// The normal map is read through uv_BumpMap, as in the original.
		struct Input { float2 uv_MainTex; float2 uv_BumpMap; };

		void surf(Input IN, inout SurfaceOutputStandard o) {
			fixed4 c = tex2D(_MainTex, IN.uv_MainTex) * _Color;
			fixed4 m = tex2D(_Metallic, IN.uv_MainTex);
			o.Albedo = c.rgb;
			o.Metallic = m.a;
			o.Smoothness = m.a * _Glossiness;
			o.Normal = UnpackNormal(tex2D(_Normal, IN.uv_BumpMap));
			o.Alpha = c.a;
		}
		ENDCG
	}
	FallBack "Diffuse"
}
