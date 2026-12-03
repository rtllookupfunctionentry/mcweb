// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/VertexLit-IgnoreMask"
{
	Properties
	{
		_Color ("Main Color", Color) = (1,1,1,1)
		_SpecColor ("Spec Color", Color) = (1,1,1,1)
		_Emission ("Emissive Color", Color) = (0,0,0,0)
		_Shininess ("Shininess", Range(0.01,1)) = 0.7
		_MainTex ("Base (RGB)", 2D) = "white" {}
	}
	SubShader
	{
		LOD 100
		Tags { "Queue" = "Background-1" "RenderType" = "Opaque" }
		Pass
		{
			Tags { "LightMode" = "Vertex" }

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"
			sampler2D _MainTex;
			float4 _MainTex_ST;
			fixed4 _Color;
			fixed4 _Emission;
			struct v2f
			{
				float4 pos : SV_POSITION;
				float2 uv : TEXCOORD0;
				fixed4 light : COLOR0;
			};
			v2f vert (appdata_base v)
			{
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.uv = TRANSFORM_TEX(v.texcoord, _MainTex);
				o.light = fixed4(ShadeVertexLights(v.vertex, v.normal) * _Color.rgb + _Emission.rgb, 1.0);
				return o;
			}
			fixed4 frag (v2f i) : SV_Target
			{
				fixed4 c = tex2D(_MainTex, i.uv);
				return fixed4(c.rgb * i.light.rgb * 2.0, 1.0);
			}
			ENDCG
		}
	}
	Fallback "Legacy Shaders/VertexLit"
}
