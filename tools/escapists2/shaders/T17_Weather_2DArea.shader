// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Up to five tiled weather layers (_WeatherTexture0..4) placed in world XY (offset, rotation, scale,
// spacing between tiles), composited over each other with "over" alpha. Drawn only where
// _OcclusionTexture is 0 and only while _Render is set.
Shader "T17_Weather/2DArea" {
	Properties {
		[HideInInspector] _Mode ("__mode", Float) = 0
		[HideInInspector] _SrcBlend ("__src", Float) = 1
		[HideInInspector] _DstBlend ("__dst", Float) = 1
		[HideInInspector] _ZWrite ("__zw", Float) = 1
	}
	SubShader {
		Tags { "IgnoreProjector"="true" "Queue"="Transparent-1" "RenderType"="Transparent" }

		Pass {
			Tags { "IgnoreProjector"="true" "LightMode"="ForwardBase" "Queue"="Transparent-1" "RenderType"="Transparent" }
			Blend SrcAlpha OneMinusSrcAlpha
			ZWrite Off
			ZTest Always
			Cull Back

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#include "UnityCG.cginc"

			sampler2D _OcclusionTexture;
			sampler2D _WeatherTexture0;
			sampler2D _WeatherTexture1;
			sampler2D _WeatherTexture2;
			sampler2D _WeatherTexture3;
			sampler2D _WeatherTexture4;

			float _RenderEffect0, _InvWeatherScale0, _EffectAlpha0, _EffectSpacingX0, _EffectSpacingY0, _EffectRotation0, _WeatherTextureUVOffsetX0, _WeatherTextureUVOffsetY0;
			float _RenderEffect1, _InvWeatherScale1, _EffectAlpha1, _EffectSpacingX1, _EffectSpacingY1, _EffectRotation1, _WeatherTextureUVOffsetX1, _WeatherTextureUVOffsetY1;
			float _RenderEffect2, _InvWeatherScale2, _EffectAlpha2, _EffectSpacingX2, _EffectSpacingY2, _EffectRotation2, _WeatherTextureUVOffsetX2, _WeatherTextureUVOffsetY2;
			float _RenderEffect3, _InvWeatherScale3, _EffectAlpha3, _EffectSpacingX3, _EffectSpacingY3, _EffectRotation3, _WeatherTextureUVOffsetX3, _WeatherTextureUVOffsetY3;
			float _RenderEffect4, _InvWeatherScale4, _EffectAlpha4, _EffectSpacingX4, _EffectSpacingY4, _EffectRotation4, _WeatherTextureUVOffsetX4, _WeatherTextureUVOffsetY4;
			float _OcclusionTextureOffsetX;
			float _OcclusionTextureOffsetY;
			float _Render;

			struct appdata {
				float4 vertex : POSITION;
			};

			struct v2f {
				float4 pos : SV_POSITION;
				float4 screenPos : TEXCOORD0;
				float4 worldPos : TEXCOORD1;
			};

			v2f vert (appdata v)
			{
				v2f o;
				float4 clipPos = UnityObjectToClipPos(v.vertex);
				o.pos = (_Render != 0.0) ? clipPos : float4(0, 0, 0, 0);
				o.screenPos = (_Render != 0.0) ? ComputeScreenPos(clipPos) : float4(0, 0, 0, 0);
				o.worldPos = (_Render != 0.0) ? mul(unity_ObjectToWorld, v.vertex) : float4(0, 0, 0, 0);
				return o;
			}

			// Tiles one layer: returns the layer uv in uv, and whether this pixel is inside a tile.
			bool LayerUV (float2 wp, float offX, float offY, float rotation, float invScale, float spacingX, float spacingY, out float2 uv)
			{
				float2 q = float2(wp.x + offX, wp.y + offY);
				float s, c;
				sincos(rotation, s, c);
				float2 r = float2(q.x * c - q.y * s, q.y * c + q.x * s) * invScale;

				bool inX, inY;
				if (r.x < 0.0)
				{
					uv.x = r.x - spacingX * 0.5;
					inX = -1.0 < fmod(uv.x, -spacingX);
				}
				else
				{
					uv.x = r.x;
					inX = fmod(r.x, spacingX) < 1.0;
				}
				if (r.y < 0.0)
				{
					uv.y = r.y - spacingY * 0.5;
					inY = -1.0 < fmod(uv.y, -spacingY);
				}
				else
				{
					uv.y = r.y;
					inY = fmod(r.y, spacingY) < 1.0;
				}
				return inY && inX;
			}

			float4 BlendOver (float4 col, float4 tex, float alpha)
			{
				float srcA = tex.a * alpha;
				float keep = (1.0 - tex.a * alpha) * col.a;
				float outA = tex.a * alpha + keep;
				float4 o;
				o.rgb = saturate((srcA * tex.rgb + col.rgb * keep) * (1.0 / outA));
				o.a = outA;
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				if (_Render == 0.0)
				{
					discard;
					return float4(0, 0, 0, 0);
				}

				float2 occUV = i.screenPos.xy / i.screenPos.w + float2(_OcclusionTextureOffsetX, _OcclusionTextureOffsetY);
				if (tex2D(_OcclusionTexture, occUV).x == 0.0)
				{
					float2 wp = i.worldPos.xy / i.worldPos.w;
					float2 uv;
					float4 col = float4(0, 0, 0, 0);

					if (_RenderEffect0 != 0.0)
					{
						if (LayerUV(wp, _WeatherTextureUVOffsetX0, _WeatherTextureUVOffsetY0, _EffectRotation0, _InvWeatherScale0, _EffectSpacingX0, _EffectSpacingY0, uv))
						{
							col = tex2D(_WeatherTexture0, uv);
							col.a *= _EffectAlpha0;
						}
					}
					if (_RenderEffect1 != 0.0)
					{
						if (LayerUV(wp, _WeatherTextureUVOffsetX1, _WeatherTextureUVOffsetY1, _EffectRotation1, _InvWeatherScale1, _EffectSpacingX1, _EffectSpacingY1, uv))
							col = BlendOver(col, tex2D(_WeatherTexture1, uv), _EffectAlpha1);
					}
					if (_RenderEffect2 != 0.0)
					{
						if (LayerUV(wp, _WeatherTextureUVOffsetX2, _WeatherTextureUVOffsetY2, _EffectRotation2, _InvWeatherScale2, _EffectSpacingX2, _EffectSpacingY2, uv))
							col = BlendOver(col, tex2D(_WeatherTexture2, uv), _EffectAlpha2);
					}
					if (_RenderEffect3 != 0.0)
					{
						if (LayerUV(wp, _WeatherTextureUVOffsetX3, _WeatherTextureUVOffsetY3, _EffectRotation3, _InvWeatherScale3, _EffectSpacingX3, _EffectSpacingY3, uv))
							col = BlendOver(col, tex2D(_WeatherTexture3, uv), _EffectAlpha3);
					}
					if (_RenderEffect4 != 0.0)
					{
						if (LayerUV(wp, _WeatherTextureUVOffsetX4, _WeatherTextureUVOffsetY4, _EffectRotation4, _InvWeatherScale4, _EffectSpacingX4, _EffectSpacingY4, uv))
							col = BlendOver(col, tex2D(_WeatherTexture4, uv), _EffectAlpha4);
					}
					return col;
				}

				discard;
				return float4(0, 0, 0, 0);
			}
			ENDCG
		}
	}
}
