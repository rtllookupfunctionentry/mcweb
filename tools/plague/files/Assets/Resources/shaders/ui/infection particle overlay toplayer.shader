// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Infection Particle Overlay TopLayer"
{
	Properties
	{
		_Color ("Main Color", Color) = (1,1,1,1)
		_MainTex ("Base (RGB) Trans (A)", 2D) = "white" {}
		_Start ("Bloom Start Time", Float) = 0
		_Duration ("Bloom Duration", Float) = 20
		_Scale ("Noise Scale", Float) = 2
	}
	SubShader
	{
		LOD 200
		Tags { "Queue" = "Transparent+150" "IgnoreProjector" = "True" "RenderType" = "Transparent" }
		Pass
		{
			Cull Back
			Lighting Off
			ZWrite On
			ZTest Off
			ColorMask RGB
			Blend SrcAlpha OneMinusSrcAlpha

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;
			fixed4 _Color;

			struct appdata_t
			{
				float4 vertex : POSITION;
				fixed4 color : COLOR;
				float2 texcoord : TEXCOORD0;
			};
			struct v2f
			{
				float4 vertex : SV_POSITION;
				fixed4 color : COLOR;
				float2 texcoord : TEXCOORD0;
			};
			v2f vert (appdata_t v)
			{
				v2f o;
				o.vertex = UnityObjectToClipPos(v.vertex);
				o.color = v.color;
				o.texcoord = TRANSFORM_TEX(v.texcoord, _MainTex);
				return o;
			}

			fixed4 frag (v2f i) : SV_Target
			{
				return tex2D(_MainTex, i.texcoord) * _Color;
			}
			ENDCG
		}
	}
	Fallback "Transparent/VertexLit"
}
