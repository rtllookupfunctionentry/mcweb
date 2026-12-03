// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Shader Forge shader, one unnamed pass, no keywords. The flood front is a
// world-XY distance from _FloodSourceWorldPosition (scaled by _1OMaxTileDistance)
// plus cos(-acos(cosine of the angle between the pixel's and the source's world
// XY)), with acos written out as the bytecode's polynomial; pixels past
// _FloodProgress return 0 (still writing depth, as the original does).
// _FloodProgress / _1OMaxTileDistance / _FloodSourceWorldPosition are set per tile
// by the game's C# (ToiletInteraction) through a MaterialPropertyBlock.
// _TimeEditor is Shader Forge's editor-time uniform (not a property, stays 0).
Shader "T17_FloodWater" {
	Properties {
		_Color ("Color", Vector) = (1,1,1,1)
		_MainTex ("Texture", 2D) = "white" {}
		_Bright ("Bright", 2D) = "white" {}
		_NoiseTexture ("NoiseTexture", 2D) = "white" {}
		[HideInInspector] _FloodProgress ("FloodProgress", Float) = 0
		[HideInInspector] _1OMaxTileDistance ("10MaxTileDistance", Float) = 0
		[HideInInspector] _FloodSourceWorldPosition ("FloodSourceWorldPosition", Vector) = (0,0,0,0)
	}
	SubShader {
		Tags { "RenderType"="Transparent" }
		LOD 100

		Pass {
			Tags { "RenderType"="Transparent" }
			Blend SrcAlpha OneMinusSrcAlpha
			ZWrite On
			ZTest LEqual
			Cull Back

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#include "UnityCG.cginc"

			float4 _Color;
			float4 _TimeEditor;
			sampler2D _Bright;
			float4 _Bright_ST;
			sampler2D _MainTex;
			float4 _MainTex_ST;
			sampler2D _NoiseTexture;
			float4 _NoiseTexture_ST;
			float _FloodProgress;
			float _1OMaxTileDistance;
			float4 _FloodSourceWorldPosition;   // only .xy is read

			struct appdata {
				float4 vertex : POSITION;
			};

			struct v2f {
				float4 pos : SV_POSITION;
				float4 posWorld : TEXCOORD1;
			};

			v2f vert (appdata v)
			{
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.posWorld = mul(unity_ObjectToWorld, v.vertex);
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				float2 wp = i.posWorld.xy;
				float2 src = _FloodSourceWorldPosition.xy;
				float2 d = wp - src;
				float dist = sqrt(dot(d, d));
				float c = dot(wp, src) / (sqrt(dot(wp, wp)) * sqrt(dot(src, src)));
				// acos(c), as the bytecode computes it
				float ac = abs(c);
				float s = sqrt(1.0 - ac);
				float poly = ((ac * -0.018729 + 0.074261) * ac - 0.212114) * ac + 1.570729;
				float neg = (c < -c) ? ((s * poly) * -2.0 + 3.141593) : 0.0;
				float ang = poly * s + neg;
				float front = dist * _1OMaxTileDistance + cos(-ang);
				if (_FloodProgress < front)
					return float4(0, 0, 0, 0);

				float2 t = _TimeEditor.xz + _Time.xz;
				float4 base = wp.xyxy * float4(0.0175, 0.0175, 0.15, 0.15);
				float4 pan = t.xxxx * float4(0.07, 0.07, 0.0125, -0.0125) + base.xyxy;
				float4 n1 = tex2D(_NoiseTexture, pan.xy * _NoiseTexture_ST.xy + _NoiseTexture_ST.zw);
				float2 uv = n1.y * 0.2 + base.xy;
				uv = pan.zw + uv;
				float4 mainCol = tex2D(_MainTex, uv * _MainTex_ST.xy + _MainTex_ST.zw);
				float4 bright = tex2D(_Bright, uv * _Bright_ST.xy + _Bright_ST.zw);
				float2 uv2 = t.yy * float2(0.015, -0.02) + base.zw;
				float4 n2 = tex2D(_NoiseTexture, uv2 * _NoiseTexture_ST.xy + _NoiseTexture_ST.zw);
				float x = bright.r * n2.b;
				x = x * 3.0;
				float y = x * x;
				y = y * y;
				float4 o;
				o.rgb = x * y + mainCol.rgb;
				o.a = 1.0;
				return o * _Color;
			}
			ENDCG
		}
	}
}
