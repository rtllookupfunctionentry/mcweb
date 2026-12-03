// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Hidden/NoiseAndGrainDX11"
{
	Properties
	{
		_MainTex ("Base (RGB)", 2D) = "white" {}
		_NoiseTex ("Noise (RGB)", 2D) = "white" {}
	}
	CGINCLUDE
	#include "UnityCG.cginc"
	sampler2D _MainTex;
	fixed4 frag (v2f_img i) : SV_Target
	{
		return tex2D(_MainTex, i.uv);
	}
	ENDCG
	SubShader
	{
		ZTest Always
		Cull Off
		ZWrite Off
		Blend Off
		Pass { CGPROGRAM
			#pragma vertex vert_img
			#pragma fragment frag
			ENDCG }
		Pass { CGPROGRAM
			#pragma vertex vert_img
			#pragma fragment frag
			ENDCG }
		Pass { CGPROGRAM
			#pragma vertex vert_img
			#pragma fragment frag
			ENDCG }
		Pass { CGPROGRAM
			#pragma vertex vert_img
			#pragma fragment frag
			ENDCG }
		Pass { CGPROGRAM
			#pragma vertex vert_img
			#pragma fragment frag
			ENDCG }
	}
	Fallback Off
}
