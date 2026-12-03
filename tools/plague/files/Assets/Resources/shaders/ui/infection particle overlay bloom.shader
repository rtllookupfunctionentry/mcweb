// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Infection Particle Overlay Bloom"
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
		Tags { "Queue" = "Transparent+100" "IgnoreProjector" = "True" "RenderType" = "Transparent" }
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
			float _Scale;
			float _Duration;
			float _Continuous;
			float _BloomTime;

			float3 mod289(float3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
			float4 mod289(float4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
			float4 permute(float4 x) { return mod289((x * 34.0 + 1.0) * x); }
			float4 taylorInvSqrt(float4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
			float snoise(float3 v)
			{
				const float2 C = float2(1.0 / 6.0, 1.0 / 3.0);
				float3 i = floor(v + dot(v, C.yyy));
				float3 x0 = v - i + dot(i, C.xxx);
				float3 g = step(x0.yzx, x0.xyz);
				float3 l = 1.0 - g;
				float3 i1 = min(g.xyz, l.zxy);
				float3 i2 = max(g.xyz, l.zxy);
				float3 x1 = x0 - i1 + C.xxx;
				float3 x2 = x0 - i2 + C.yyy;
				float3 x3 = x0 - 0.5;
				i = mod289(i);
				float4 p = permute(permute(permute(i.z + float4(0.0, i1.z, i2.z, 1.0)) + i.y + float4(0.0, i1.y, i2.y, 1.0)) + i.x + float4(0.0, i1.x, i2.x, 1.0));
				float4 j = p - 49.0 * floor(p * (1.0 / 49.0));
				float4 x_ = floor(j * (1.0 / 7.0));
				float4 y_ = j - 7.0 * x_;
				float4 x = x_ * (2.0 / 7.0) - 13.0 / 14.0;
				float4 y = y_ * (2.0 / 7.0) - 13.0 / 14.0;
				float4 h = 1.0 - abs(x) - abs(y);
				float4 b0 = float4(x.xy, y.xy);
				float4 b1 = float4(x.zw, y.zw);
				float4 s0 = floor(b0) * 2.0 + 1.0;
				float4 s1 = floor(b1) * 2.0 + 1.0;
				float4 sh = -step(h, 0.0);
				float4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
				float4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
				float3 g0 = float3(a0.xy, h.x);
				float3 g1 = float3(a0.zw, h.y);
				float3 g2 = float3(a1.xy, h.z);
				float3 g3 = float3(a1.zw, h.w);
				float4 norm = taylorInvSqrt(float4(dot(g0, g0), dot(g1, g1), dot(g2, g2), dot(g3, g3)));
				g0 *= norm.x; g1 *= norm.y; g2 *= norm.z; g3 *= norm.w;
				float4 m = max(0.6 - float4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
				m = m * m;
				return 42.0 * dot(m * m, float4(dot(g0, x0), dot(g1, x1), dot(g2, x2), dot(g3, x3)));
			}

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
				float3 worldPos : TEXCOORD2;
			};
			v2f vert (appdata_t v)
			{
				v2f o;
				o.vertex = UnityObjectToClipPos(v.vertex);
				o.color = v.color * _Color;
				o.texcoord = TRANSFORM_TEX(v.texcoord, _MainTex);
				o.worldPos = mul(unity_ObjectToWorld, v.vertex).xyz;
				return o;
			}

			fixed4 frag (v2f i) : SV_Target
			{
				// noise in world space, animated by the bloom time
				float n = snoise(float3(i.worldPos.xy * _Scale, _BloomTime / 3.0)) + 0.5;
				// fade in over the first half second, out over the last
				float fadeIn = min(_Duration - 0.5 >= _BloomTime ? 2.0 * _BloomTime : 0.0, 1.0);
				float bloom = _Duration - 0.5 < _BloomTime ? 2.0 * (_Duration - _BloomTime) : fadeIn;
				bloom = _Duration >= _BloomTime ? bloom : 0.0;
				bloom = _Continuous != 0.0 ? 1.0 : bloom;
				fixed4 col = tex2D(_MainTex, i.texcoord) * i.color;
				col.a *= bloom * n;
				return col;
			}
			ENDCG
		}
	}
	Fallback "Custom/Infection Particle Overlay Bloom SM2"
}
