// MC-Web: written to match the game's compiled shader (AssetRipper exports
// only a placeholder). Snow drawn as a layer over the surface below it: it
// covers faces turned towards _Direction, spreading by the depth map's green
// channel, and fades out at its edge.
Shader "Blackfire Studio/Snow/Snow Advanced Blend" {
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
		_DepthTex ("Depth (R) Spread (G)", 2D) = "white" {}
		_Depth ("Translucency", Range(-2,1)) = 1
		_SubNormal ("Sub Normal (RGB)", 2D) = "bump" {}
		_Direction ("Direction", Vector) = (0,1,0,0)
		_Coverage ("Coverage", Range(0,1)) = 0.5
		_Spread ("Spread", Range(0,1)) = 0.5
		_Smooth ("Smooth", Range(0.01,1)) = 0.5
		_Transition ("Transition", Range(0,1)) = 0.5
		_TransitionSmooth ("Transition Smooth", Range(0.01,1)) = 0.5
	}
	SubShader {
		Tags { "Queue"="AlphaTest" "IgnoreProjector"="True" "RenderType"="TransparentCutout" }
		LOD 400
		ZWrite Off
		Offset 0, -1
		CGPROGRAM
		#pragma surface surf Snow alpha:blend
		#pragma target 3.0
		#include "SnowLighting.cginc"

		sampler2D _MainTex, _BumpTex, _GlitterTex, _DepthTex, _SubNormal;
		float4 _Direction;
		half _Coverage, _Spread, _Smooth, _Transition, _TransitionSmooth;

		struct Input {
			float2 uv_MainTex;
			float2 uv_BumpTex;
			float2 uv_GlitterTex;
			float2 uv_SubNormal;
			float3 worldNormal;
			INTERNAL_DATA
		};

		void surf(Input IN, inout SurfaceOutputSnow o) {
			fixed4 albedo = tex2D(_MainTex, IN.uv_MainTex);
			fixed3 snowNormal = UnpackNormal(tex2D(_BumpTex, IN.uv_BumpTex));
			fixed3 subNormal = UnpackNormal(tex2D(_SubNormal, IN.uv_SubNormal));
			fixed4 depthSpread = tex2D(_DepthTex, IN.uv_SubNormal);
			half d = dot(WorldNormalVector(IN, float3(0, 0, 1)), normalize(_Direction.xyz));
			half spread = depthSpread.g - (1 - 2 * saturate((d - (1 - 2 * _Coverage)) / _Spread));
			half blend = saturate((d - (1 - 2 * (spread + _Transition))) / _TransitionSmooth);
			o.Normal = lerp(subNormal, snowNormal, blend);
			o.Albedo = albedo.rgb;
			o.Glitter = tex2D(_GlitterTex, IN.uv_GlitterTex).rgb;
			o.Depth = depthSpread.r;
			o.Alpha = _Coverage <= 0 ? 0 : saturate(spread / _Smooth);
		}
		ENDCG
	}
	FallBack "Transparent/Cutout/Diffuse"
}
