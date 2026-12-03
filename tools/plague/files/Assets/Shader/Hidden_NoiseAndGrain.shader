// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Hidden/NoiseAndGrain"
{
	Properties
	{
		_MainTex ("Base (RGB)", 2D) = "white" {}
		_NoiseTex ("Noise (RGB)", 2D) = "white" {}
	}
	CGINCLUDE
	#include "UnityCG.cginc"
	sampler2D _MainTex;
	sampler2D _NoiseTex;
	float4 _NoiseTex_TexelSize;
	uniform float4 _MainTex_TexelSize;
	uniform float3 _NoisePerChannel;
	uniform float3 _NoiseTilingPerChannel;
	uniform float3 _NoiseAmount;
	uniform float3 _ThreshholdRGB;
	uniform float3 _MidGrey;

	struct v2f
	{
		float4 pos : SV_POSITION;
		float2 uv_screen : TEXCOORD0;
		float4 uvRg : TEXCOORD1;
		float2 uvB : TEXCOORD2;
	};
	struct appdata_img2
	{
		float4 vertex : POSITION;
		float2 texcoord : TEXCOORD0;
		float2 texcoord1 : TEXCOORD1;
	};
	inline float3 Overlay (float3 m, float3 color)
	{
		color = saturate(color);
		float3 check = step(float3(0.5, 0.5, 0.5), color.rgb);
		float3 result = check * (float3(1, 1, 1) - ((float3(1, 1, 1) - 2 * (color.rgb - 0.5)) * (1 - m.rgb)));
		result += (1 - check) * (2 * color.rgb) * m.rgb;
		return result;
	}
	// The effect draws a 0..1 grid with GL, so the vertex position is the screen uv.
	v2f vert (appdata_img2 v)
	{
		v2f o;
		o.pos = UnityObjectToClipPos(v.vertex);
		o.uv_screen = v.vertex.xy;
	#if UNITY_UV_STARTS_AT_TOP
		if (_MainTex_TexelSize.y < 0)
			o.uv_screen.y = 1 - o.uv_screen.y;
	#endif
		o.uvRg = v.texcoord.xyxy + v.texcoord1.xyxy * _NoiseTilingPerChannel.rrgg * _NoiseTex_TexelSize.xyxy;
		o.uvB = v.texcoord.xy + v.texcoord1.xy * _NoiseTilingPerChannel.bb * _NoiseTex_TexelSize.xy;
		return o;
	}
	float3 noise (v2f i, float4 color)
	{
		float2 blackWhiteCurve = dot(color.rgb, float3(0.22, 0.707, 0.071)) - _MidGrey.x;
		blackWhiteCurve = saturate(blackWhiteCurve * _MidGrey.yz);
		float finalIntensity = _NoiseAmount.x + max(0.0, dot(_NoiseAmount.zy, blackWhiteCurve));
		float3 m = 0;
		m += tex2D(_NoiseTex, i.uvRg.xy).rgb * float3(1, 0, 0);
		m += tex2D(_NoiseTex, i.uvRg.zw).rgb * float3(0, 1, 0);
		m += tex2D(_NoiseTex, i.uvB.xy).rgb * float3(0, 0, 1);
		return saturate(lerp(float3(0.5, 0.5, 0.5), m, _NoisePerChannel.rgb * finalIntensity));
	}
	float4 frag (v2f i) : SV_Target
	{
		float4 color = tex2D(_MainTex, i.uv_screen.xy);
		return float4(Overlay(noise(i, color), color.rgb), color.a);
	}
	float4 fragOverlayBlend (v2f i) : SV_Target
	{
		float4 color = tex2D(_MainTex, i.uv_screen.xy);
		float4 m = tex2D(_NoiseTex, i.uv_screen.xy);
		return float4(Overlay(m.rgb, color.rgb), color.a);
	}
	float4 fragTmp (v2f i) : SV_Target
	{
		float4 color = tex2D(_MainTex, i.uv_screen.xy);
		return float4(noise(i, color), color.a);
	}
	ENDCG
	SubShader
	{
		ZTest Always
		Cull Off
		ZWrite Off
		Blend Off
		Pass
		{
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			ENDCG
		}
		Pass
		{
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment fragOverlayBlend
			ENDCG
		}
		Pass
		{
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment fragTmp
			ENDCG
		}
	}
	Fallback Off
}
