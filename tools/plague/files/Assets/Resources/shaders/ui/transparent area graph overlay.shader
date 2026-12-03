// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Transparent Area Graph Overlay"
{
	Properties
	{
		_MainTex ("Base (RGB), Alpha (A)", 2D) = "white" {}
		_MaskTex ("Mask Texture", 2D) = "white" {}
		_Color ("Color", Color) = (1,1,1,1)
		_Ratios ("Computed Ratios", Vector) = (0,0,0,0)
		_Corners ("Computed Corners", Vector) = (0,0,0,0)
		_Sizes ("Computed Sizes", Vector) = (0,0,0,0)
		_Border ("Borders", Vector) = (0,0,0,0)
		_Transparency ("Transparency", Float) = 1
	}
	SubShader
	{
		LOD 0
		Tags { "Queue" = "Transparent" "RenderType" = "Transparent" }
		Pass
		{
			Cull Back
			Lighting Off
			ZWrite On
			Offset -1, -1
			Blend SrcAlpha OneMinusSrcAlpha

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;
			sampler2D _MaskTex;
			fixed4 _Color;
			float4 _Ratios;
			float4 _Corners;
			float4 _Sizes;
			float4 _Border;
			float4 _Aspect;
			float _Transparency;

			struct appdata_t
			{
				float4 vertex : POSITION;
				float2 texcoord : TEXCOORD0;
				fixed4 color : COLOR;
			};
			struct v2f
			{
				float4 vertex : SV_POSITION;
				float4 texcoord : TEXCOORD0; // xy: uv, zw: position in mask pixels
				fixed4 color : COLOR;
			};
			v2f vert (appdata_t v)
			{
				v2f o;
				o.vertex = UnityObjectToClipPos(v.vertex);
				float2 uv = TRANSFORM_TEX(v.texcoord, _MainTex);
				o.texcoord = float4(uv, uv * _Sizes.zw);
				o.color = v.color * _Color;
				return o;
			}

			fixed4 frag (v2f i) : SV_Target
			{
				float2 p = i.texcoord.zw;
				float2 d = p - _Border.xy;
				float2 m = d > 0.0 ? d * _Ratios.xy + _Border.xy : p;
				if (p.x > _Corners.z) m.x = p.x - _Corners.z + _Corners.x;
				if (p.y > _Corners.w) m.y = p.y + _Corners.y - _Corners.w;
				fixed4 mask = tex2D(_MaskTex, m / _Sizes.xy);
				fixed4 col = tex2D(_MainTex, i.texcoord.xy * _Aspect.xy + _Aspect.zw) * i.color;
				col.a = mask.a * (col.a * _Transparency - _Transparency + 1.0);
				return col;
			}
			ENDCG
		}
	}
	Fallback "Custom/Transparent Colored Masked SM2"
}
