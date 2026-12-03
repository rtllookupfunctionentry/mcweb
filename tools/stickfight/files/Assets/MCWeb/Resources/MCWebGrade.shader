// Browser build: the game's only full-screen pass. Applies the colour-grading
// LUT baked by PostProcessingBehaviour and dithers (as the game's profile
// does) against banding. Edges are smoothed before this by 4x MSAA.
Shader "Hidden/MCWeb/Grade"
{
	Properties
	{
		_MainTex ("", 2D) = "white" {}
		_Lut ("", 2D) = "white" {}
	}
	SubShader
	{
		Cull Off ZWrite Off ZTest Always
		Pass
		{
			CGPROGRAM
			#pragma vertex vert_img
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_TexelSize;
			sampler2D _Lut;
			float4 _LutParams;

			fixed4 frag (v2f_img i) : SV_Target
			{
				half3 c = tex2D(_MainTex, i.uv).rgb;
				float3 uvw = saturate(c);
				uvw.z *= _LutParams.z;
				float shift = floor(uvw.z);
				uvw.xy = uvw.xy * _LutParams.z * _LutParams.xy + _LutParams.xy * 0.5;
				uvw.x += shift * _LutParams.y;
				c = lerp(tex2D(_Lut, uvw.xy).rgb, tex2D(_Lut, uvw.xy + float2(_LutParams.y, 0)).rgb, uvw.z - shift);
				// Interleaved gradient noise, +-half a step of 8-bit colour.
				float2 p = i.uv * _MainTex_TexelSize.zw;
				c += (frac(52.9829189 * frac(dot(p, float2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
				return fixed4(c, 1);
			}
			ENDCG
		}
	}
	Fallback Off
}
