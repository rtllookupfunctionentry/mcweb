// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Hidden/ImageEffects/GlowCompose"
{
	Properties
	{
		_Color ("Glow Amount", Color) = (1,1,1,1)
		_MainTex ("Base (RGB)", 2D) = "white" {}
	}
	SubShader
	{
		Pass
		{
			ZTest Always
			Cull Off
			ZWrite Off
			Blend One One

			CGPROGRAM
			#pragma vertex vert_img
			#pragma fragment frag
			#include "UnityCG.cginc"
			sampler2D _MainTex;
			fixed4 _Color;
			fixed4 frag (v2f_img i) : SV_Target
			{
				return tex2D(_MainTex, i.uv) * _Color * 2.0;
			}
			ENDCG
		}
	}
}
