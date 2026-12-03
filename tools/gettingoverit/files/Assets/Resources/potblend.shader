// MC-Web: written to match the game's compiled shader (AssetRipper exports
// only a placeholder). The pot: a Standard surface that blends from the plain
// pot to the gold one by _Goldness. _MetalSmoothness holds the plain pot's
// metallic and smoothness in RG and the gold pot's in BA.
Shader "Custom/PotBlend" {
	Properties {
		_MainTex ("Albedo", 2D) = "white" {}
		_MainTexGold ("Gold Albedo", 2D) = "white" {}
		_MetalSmoothness ("MetallicSmoothness", 2D) = "white" {}
		_Normal ("Normal", 2D) = "bump" {}
		_NormalGold ("NormalGold", 2D) = "bump" {}
		_Metallic ("Metallic", Range(0,1)) = 0
		_Glossiness ("Glossiness", Range(0,1)) = 0
		_Goldness ("Goldness", Range(0,1)) = 0
	}
	SubShader {
		Tags { "RenderType"="Opaque" }
		LOD 200
		CGPROGRAM
		#pragma surface surf Standard fullforwardshadows
		#pragma target 3.0

		sampler2D _MainTex, _MainTexGold, _MetalSmoothness, _Normal, _NormalGold;
		half _Metallic, _Glossiness, _Goldness;

		struct Input { float2 uv_MainTex; };

		void surf(Input IN, inout SurfaceOutputStandard o) {
			float2 uv = IN.uv_MainTex;
			o.Albedo = lerp(tex2D(_MainTex, uv), tex2D(_MainTexGold, uv), _Goldness).rgb;
			half4 ms = tex2D(_MetalSmoothness, uv);
			half2 m = lerp(ms.xy, ms.zw, _Goldness);
			o.Metallic = m.x * _Metallic;
			o.Smoothness = m.y * _Glossiness;
			o.Normal = UnpackNormal(lerp(tex2D(_Normal, uv), tex2D(_NormalGold, uv), _Goldness));
		}
		ENDCG
	}
	FallBack "Diffuse"
}
