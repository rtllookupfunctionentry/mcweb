// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Intel"
{
	Properties
	{
		[PerRendererData] _MainTex ("Texture", 2D) = "white" {}
		_Color ("Tint", Color) = (1,1,1,1)
		_IconTex ("Icon Texture", 2D) = "white" {}
		_IconScale ("Icon Scale", Float) = 1
		_IconColor ("Icon Color", Color) = (1,1,1,1)
		_MaskScale ("Mask Scale", Float) = 0.5
		_MaskStrengthSubtract ("Additional Mask Subtract", Float) = 0
		_PatternColor ("Pattern Color", Color) = (1,1,1,1)
		_PatternScale ("Pattern Scale", Float) = 50
		_NoiseColor ("Noise Color", Color) = (1,1,1,1)
		_NoiseScale ("Noise Scale", Float) = 1000
		[MaterialToggle] PixelSnap ("Pixel Snap", Float) = 0
		_GlitchInterval ("Glitch Interval Time [Seconds]", Float) = 0.16
		_DispProbability ("Displacement Glitch Probabilty", Float) = 0.022
		_DispIntensity ("Displacement Glitch Intensity", Float) = 0.09
		_ColorProbability ("Color Glitch Probability", Float) = 0.02
		_ColorIntensity ("Color Glitch Intensity", Float) = 0.07
		[MaterialToggle] _WrapDispCoords ("Wrap Displacement [OFF = Clamp]", Float) = 1
		[MaterialToggle] _DispGlitchOn ("Displacement Glitch On", Float) = 1
		[MaterialToggle] _ColorGlitchOn ("Color Glitch On", Float) = 1
	}
	SubShader
	{
		Tags { "Queue" = "Transparent" "IgnoreProjector" = "True" "RenderType" = "Transparent" "PreviewType" = "Plane" }
		Cull Off
		Lighting Off
		ZWrite Off
		Blend One One
		Pass
		{
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#pragma multi_compile DUMMY PIXELSNAP_ON
			#include "UnityCG.cginc"
			fixed4 _Color;
			sampler2D _IconTex;
			float4 _IconColor;
			float _IconScale;
			float _MaskScale;
			float _MaskStrengthSubtract;
			float4 _PatternColor;
			float _PatternScale;
			float4 _NoiseColor;
			float _NoiseScale;
			float _GlitchInterval;
			float _DispProbability;
			float _ColorIntensity;
			float _ColorProbability;
			float _DispGlitchOn;
			float _ColorGlitchOn;
			float _WrapDispCoords;
			struct appdata_t
			{
				float4 vertex : POSITION;
				float4 color : COLOR;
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
				o.texcoord = v.texcoord;
				o.color = v.color * _Color;
			#ifdef PIXELSNAP_ON
				o.vertex = UnityPixelSnap(o.vertex);
			#endif
				return o;
			}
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
			float rand (float x, float y)
			{
				return frac(sin(x * 12.9898 + y * 78.233) * 43758.5453);
			}
			fixed4 frag (v2f i) : SV_Target
			{
				float2 uv = i.texcoord;
				#define PATTERN_SCALE _PatternScale
				// animated static
				float n = snoise(uv * _NoiseScale * (_Time.y * 2.0));
				n *= ((sin(_Time.y * 2.0) + 1.0) * 0.1 + 0.25) * _NoiseColor.x;
				// scan lines
				float lines = ceil(sin((uv.y + _Time.y * 0.05) * PATTERN_SCALE));
				// glitches: new random values every _GlitchInterval seconds, per sprite position
				float steps = floor(_Time.y / _GlitchInterval);
				float objPos = UNITY_MATRIX_MV[0][3] + UNITY_MATRIX_MV[1][3];
				float tp = steps * _GlitchInterval + objPos;
				float tp2 = steps * _GlitchInterval * 2.793 + objPos;
				float dispRandom = rand(tp, -tp);
				float colorRandom = rand(tp, tp);
				float rShift = (rand(-tp, tp) - 0.5) * _ColorIntensity;
				float gShift = (rand(-tp, -tp) - 0.5) * _ColorIntensity;
				float bShift = (rand(-tp2, -tp2) - 0.5) * _ColorIntensity;
				float lineHeight = 0.2 + (rand(tp2, tp2) - 0.5) / 50.0;
				float stripe = floor(uv.y / lineHeight);
				float2 duv = uv;
				if (dispRandom < _DispProbability && _DispGlitchOn == 1.0)
				{
					float x = uv.x + rand(stripe - tp, stripe + tp) + 0.5;
					duv.x = _WrapDispCoords == 1.0 ? fmod(x, 1.0) : saturate(x);
				}
				float2 iuv = (duv - 0.5) * _IconScale + 0.5;
				fixed4 c = tex2D(_IconTex, iuv);
				if (colorRandom < _ColorProbability && _ColorGlitchOn == 1.0)
				{
					fixed4 r = tex2D(_IconTex, iuv + rShift);
					fixed4 g = tex2D(_IconTex, iuv + gShift);
					fixed4 b = tex2D(_IconTex, iuv + bShift);
					c = fixed4(r.r, g.g, b.b, (r.a + g.a + b.a) / 3.0);
				}
				// a soft round mask with the scan lines inside
				float d = 1.0 - length(uv * 2.0 - 1.0);
				float mask = saturate(d * _MaskScale - _MaskStrengthSubtract);
				float4 col = c * _IconColor + mask * saturate(lines * _PatternColor);
				col += n * max(d, 0.0);
				col = saturate(mask * 0.25 + col) * i.color;
				return fixed4(col.rgb * col.a, col.a);
			}
			ENDCG
		}
	}
}
