// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Hidden/SeparableBlur"
{
	Properties
	{
		_MainTex ("Base (RGB)", 2D) = "" {}
	}
	CGINCLUDE
	#include "UnityCG.cginc"
	sampler2D _MainTex;
	half4 offsets;
	struct v2f
	{
		float4 pos : SV_POSITION;
		half2 uv : TEXCOORD0;
		half4 uv01 : TEXCOORD1;
		half4 uv23 : TEXCOORD2;
		half4 uv45 : TEXCOORD3;
	};
	v2f vert (appdata_img v)
	{
		v2f o;
		o.pos = UnityObjectToClipPos(v.vertex);
		o.uv = v.texcoord.xy;
		o.uv01 = v.texcoord.xyxy + offsets.xyxy * half4(1, 1, -1, -1);
		o.uv23 = v.texcoord.xyxy + offsets.xyxy * half4(1, 1, -1, -1) * 2.0;
		o.uv45 = v.texcoord.xyxy + offsets.xyxy * half4(1, 1, -1, -1) * 3.0;
		return o;
	}
	half4 frag (v2f i) : SV_Target
	{
		half4 color = 0.40 * tex2D(_MainTex, i.uv);
		color += 0.15 * tex2D(_MainTex, i.uv01.xy);
		color += 0.15 * tex2D(_MainTex, i.uv01.zw);
		color += 0.10 * tex2D(_MainTex, i.uv23.xy);
		color += 0.10 * tex2D(_MainTex, i.uv23.zw);
		color += 0.05 * tex2D(_MainTex, i.uv45.xy);
		color += 0.05 * tex2D(_MainTex, i.uv45.zw);
		return color;
	}
	ENDCG
	SubShader
	{
		Pass
		{
			ZTest Always
			Cull Off
			ZWrite Off
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			ENDCG
		}
	}
	Fallback Off
}
