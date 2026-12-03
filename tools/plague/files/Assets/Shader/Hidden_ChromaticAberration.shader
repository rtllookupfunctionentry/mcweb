// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Hidden/ChromaticAberration"
{
	Properties
	{
		_MainTex ("Base", 2D) = "" {}
	}
	CGINCLUDE
	#include "UnityCG.cginc"
	sampler2D _MainTex;
	float4 _MainTex_TexelSize;
	half _ChromaticAberration;
	half _AxialAberration;
	half _Luminance;
	half2 _BlurDistance;

	static const int SmallDiscKernelSamples = 9;
	static const half2 SmallDiscKernel[SmallDiscKernelSamples] = {
		half2(-0.926212, -0.40581), half2(-0.695914, 0.457137), half2(-0.203345, 0.820716),
		half2(0.96234, -0.194983), half2(0.473434, -0.480026), half2(0.519456, 0.767022),
		half2(0.185461, -0.893124), half2(0.89642, 0.412458), half2(-0.32194, -0.932615)
	};

	half4 fragDs (v2f_img i) : SV_Target
	{
		half4 c = tex2D(_MainTex, i.uv + _MainTex_TexelSize.xy * 0.5);
		c += tex2D(_MainTex, i.uv - _MainTex_TexelSize.xy * 0.5);
		c += tex2D(_MainTex, i.uv + _MainTex_TexelSize.xy * float2(0.5, -0.5));
		c += tex2D(_MainTex, i.uv - _MainTex_TexelSize.xy * float2(0.5, -0.5));
		return c / 4.0;
	}
	half4 frag (v2f_img i) : SV_Target
	{
		half2 coords = (i.uv - 0.5) * 2.0;
		half coordDot = dot(coords, coords);
		half2 uvG = i.uv - _MainTex_TexelSize.xy * _ChromaticAberration * coords * coordDot;
		half4 color = tex2D(_MainTex, i.uv);
		color.g = tex2D(_MainTex, uvG).g;
		return color;
	}
	half4 fragAdvanced (v2f_img i) : SV_Target
	{
		half2 coords = (i.uv - 0.5) * 2.0;
		half coordDot = dot(coords, coords);
		half4 color = tex2D(_MainTex, i.uv);
		half tangentialStrength = _ChromaticAberration * coordDot * coordDot;
		half maxOfs = clamp(max(_AxialAberration, tangentialStrength), _BlurDistance.x, _BlurDistance.y);
		half3 blurred = color.rgb * 0.1;
		for (int l = 0; l < SmallDiscKernelSamples; l++)
			blurred += tex2D(_MainTex, i.uv + SmallDiscKernel[l] * _MainTex_TexelSize.xy * maxOfs).rgb;
		blurred = blurred / (SmallDiscKernelSamples + 0.2);
		half3 diff = blurred - color.rgb;
		half isEdge = saturate(_Luminance * dot(abs(diff), half3(0.22, 0.707, 0.071)));
		color.rb += isEdge * diff.rb;
		return color;
	}
	ENDCG

	SubShader
	{
		ZTest Always
		Cull Off
		ZWrite Off
		Pass
		{
			CGPROGRAM
			#pragma vertex vert_img
			#pragma fragment fragDs
			ENDCG
		}
		Pass
		{
			CGPROGRAM
			#pragma vertex vert_img
			#pragma fragment frag
			ENDCG
		}
		Pass
		{
			CGPROGRAM
			#pragma vertex vert_img
			#pragma fragment fragAdvanced
			#pragma target 3.0
			ENDCG
		}
	}
	Fallback Off
}
