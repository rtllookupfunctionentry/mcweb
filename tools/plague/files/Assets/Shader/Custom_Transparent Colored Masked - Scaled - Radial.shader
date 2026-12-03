// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Transparent Colored Masked - Scaled - Radial"
{
	Properties
	{
		_MainTex ("Base (RGB), Alpha (A)", 2D) = "white" {}
		_MainTexScale ("Base Scale", Float) = 1
		_MaskTex ("Mask Texture", 2D) = "white" {}
		_Color ("Color", Color) = (1,1,1,1)
		_Ratios ("Computed Ratios", Vector) = (0,0,0,0)
		_Corners ("Computed Corners", Vector) = (0,0,0,0)
		_Sizes ("Computed Sizes", Vector) = (0,0,0,0)
		_Border ("Borders", Vector) = (0,0,0,0)
		_RadialMaskScale ("Radial Mask Scale", Float) = 0.5
	}
	SubShader
	{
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
			#pragma target 3.0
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
			// 9-slice lookup into the mask: borders keep their pixel size, the middle stretches.
			fixed4 sliceMask (float2 p)
			{
				float2 d = p - _Border.xy;
				float2 m = d > 0.0 ? d * _Ratios.xy + _Border.xy : p;
				if (p.x > _Corners.z) m.x = p.x - _Corners.z + _Corners.x;
				if (p.y > _Corners.w) m.y = p.y + _Corners.y - _Corners.w;
				return tex2D(_MaskTex, m / _Sizes.xy);
			}
			float _MainTexScale;
			float _RadialMaskScale;
			fixed4 frag (v2f i) : SV_Target
			{
				float2 uv = i.texcoord.xy;
				fixed m = sliceMask(i.texcoord.zw).a;
				// fade out towards the edge of a circle (aspect corrected)
				float2 q = (float2((uv.x - 0.5) * (_Sizes.z / _Sizes.w), uv.y - 0.5) * _RadialMaskScale + 0.5) * 2.0 - 1.0;
				float radial = max(1.0 - length(q), 0.0) * m;
				float2 tuv = ((uv * _Aspect.xy + _Aspect.zw) - 0.5) * _MainTexScale + 0.5;
				fixed4 col = tex2D(_MainTex, tuv) * i.color;
				return fixed4(saturate(col.rgb), saturate(radial * col.a));
			}
			ENDCG
		}
	}
	Fallback "Custom/Transparent Colored Masked SM2"
}
