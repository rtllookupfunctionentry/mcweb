// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Unlit/WorldSpacePulse"
{
	Properties
	{
		_TextureScale ("Texture Scale", Vector) = (1,1,1,1)
		_MainTex ("MainTex", 2D) = "white" {}
		_MainTint ("Color Tint", Color) = (1,1,1,1)
		_OverallAlpha ("Overall Alpha", Float) = 1
		_AlphaBoost ("Alpha Boost", Float) = 1
		_PulseSpeed ("PusleSpeed", Float) = 1
	}
	SubShader
	{
		Tags { "Queue" = "Transparent" "RenderType" = "Transparent" }
		Pass
		{
			ZWrite On
			ZTest LEqual
			Cull Back
			Offset -1, 1
			Blend SrcAlpha OneMinusSrcAlpha

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"
			sampler2D _MainTex;
			float3 _TextureScale;
			float4 _MainTint;
			float _OverallAlpha;
			float _AlphaBoost;
			float _PulseSpeed;
			struct v2f
			{
				float4 vertex : SV_POSITION;
				float3 worldPos : TEXCOORD0;
			};
			v2f vert (appdata_base v)
			{
				v2f o;
				o.vertex = UnityObjectToClipPos(v.vertex);
				o.worldPos = mul(unity_ObjectToWorld, v.vertex).xyz;
				return o;
			}
			fixed4 frag (v2f i) : SV_Target
			{
				float4 c = tex2D(_MainTex, i.worldPos.xy / _TextureScale.xy) * _MainTint;
				float pulse = sin(_PulseSpeed * _Time.y * 6.28318 + 1.0) * 0.5;
				float a = lerp(c.a - 0.4, c.a, pulse) * c.a;
				return float4(c.rgb, a * _OverallAlpha * _AlphaBoost);
			}
			ENDCG
		}
	}
}
