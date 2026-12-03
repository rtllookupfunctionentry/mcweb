// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Transparent Colored Masked - No Intel"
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
		_PatternColor ("Pattern Color", Color) = (1,1,1,1)
		_PatternScale ("Pattern Scale", Float) = 50
		_NoiseColor ("Noise Color", Color) = (1,1,1,1)
		_NoiseScale ("Noise Scale", Float) = 1000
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
			float4 _PatternColor;
			float _PatternScale;
			float4 _NoiseColor;
			float _NoiseScale;
			float3 mod289 (float3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
			float2 mod289 (float2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
			float3 permute (float3 x) { return mod289((x * 34.0 + 1.0) * x); }
			float snoise (float2 v)
			{
				const float4 C = float4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
				float2 i = floor(v + dot(v, C.yy));
				float2 x0 = v - i + dot(i, C.xx);
				float2 i1 = (x0.x > x0.y) ? float2(1.0, 0.0) : float2(0.0, 1.0);
				float4 x12 = x0.xyxy + C.xxzz;
				x12.xy -= i1;
				i = mod289(i);
				float3 p = permute(permute(i.y + float3(0.0, i1.y, 1.0)) + i.x + float3(0.0, i1.x, 1.0));
				float3 m = max(0.5 - float3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
				m = m * m;
				m = m * m;
				float3 x = 2.0 * frac(p * C.www) - 1.0;
				float3 h = abs(x) - 0.5;
				float3 ox = floor(x + 0.5);
				float3 a0 = x - ox;
				m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
				float3 g;
				g.x = a0.x * x0.x + h.x * x0.y;
				g.yz = a0.yz * x12.xz + h.yz * x12.yw;
				return 130.0 * dot(m, g);
			}
			fixed4 frag (v2f i) : SV_Target
			{
				float2 uv = i.texcoord.xy;
				#define PATTERN_SCALE (_Sizes.x / _Sizes.y * _PatternScale)
				// animated static
				float n = snoise(uv * _NoiseScale * (_Time.y * 2.0));
				n *= ((sin(_Time.y * 2.0) + 1.0) * 0.1 + 0.25) * _NoiseColor.x;
				// scan lines
				float lines = ceil(sin((uv.y + _Time.y * 0.05) * PATTERN_SCALE));
				float3 rgb = n + saturate(lines * _PatternColor.rgb);
				float2 q = float2((uv.x - 0.5) * (_Sizes.z / _Sizes.w) + 0.5, uv.y) * 2.0 - 1.0;
				rgb += max((1.0 - length(q)) * 0.5, 0.0) * 0.25;
				return fixed4(saturate(rgb + i.color.rgb), saturate(sliceMask(i.texcoord.zw).a * i.color.a));
			}
			ENDCG
		}
	}
	Fallback "Custom/Transparent Colored Masked SM2"
}
