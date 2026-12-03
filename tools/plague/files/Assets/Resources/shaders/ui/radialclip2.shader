// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/RadialClip2"
{
	Properties
	{
		_MainTex ("Base (RGB) Trans (A)", 2D) = "white" {}
		_MinAngle ("MinAngle", Float) = 0
		_MaxAngle ("MaxAngle", Float) = 0
		_MinRadius ("MinRadius", Float) = 0
		_MaxRadius ("MaxRadius", Float) = 0.05
		_Color ("Color", Color) = (1,1,1,1)
	}
	SubShader
	{
		LOD 100
		Tags { "Queue" = "Transparent" "IgnoreProjector" = "True" "RenderType" = "TransparentCutout" }
		Pass
		{
			Lighting Off

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;
			fixed4 _Color;
			float _MinAngle;
			float _MaxAngle;
			float _MinRadius;
			float _MaxRadius;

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
				float2 d = i.texcoord - 0.5;
				float ang = atan2(d.y, d.x);
				if (ang <= 0.0) ang += 6.28;
				float r2 = dot(d, d);
				float maxA = min(_MaxAngle, 6.28);
				if (_MinAngle >= maxA) maxA += 6.28;
				// a soft grey edge around the arc
				bool past = ang >= _MinAngle;
				float fadeMin = saturate(3.5 * (past ? ang - _MinAngle : ang + 6.28 - _MinAngle));
				float fadeMax = saturate(3.5 * (past ? maxA - ang : maxA - ang - 6.28));
				float ring = 60.0 * (r2 - _MinRadius) * (_MaxRadius - r2);
				float t = fadeMin * ring * fadeMax;
				float a = (t >= 0.0001 ? 1.0 : 0.0) * (1.0 - t);
				if (!(a > 0.0)) discard;
				return fixed4(0.5, 0.5, 0.5, a);
			}
			ENDCG
		}
		Pass
		{
			Lighting Off

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;
			fixed4 _Color;
			float _MinAngle;
			float _MaxAngle;
			float _MinRadius;
			float _MaxRadius;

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
				float2 d = i.texcoord - 0.5;
				float ang = atan2(d.y, d.x);
				if (ang <= 0.0) ang += 6.28;
				float r2 = dot(d, d);
				float maxA = min(_MaxAngle, 6.28);
				if (_MinAngle >= maxA) maxA += 6.28;
				// inside the arc and the ring: the texture
				float inArc = (ang >= _MinAngle ? 1.0 : 0.0) * (maxA >= ang ? 1.0 : 0.0) + (maxA >= ang + 6.28 ? 1.0 : 0.0) * (ang + 6.28 >= _MinAngle ? 1.0 : 0.0);
				float inRing = (r2 >= _MinRadius ? 1.0 : 0.0) + (_MaxRadius >= r2 ? -2.0 : -3.0);
				if (inArc + inRing < 0.0) discard;
				return tex2D(_MainTex, i.texcoord) * _Color;
			}
			ENDCG
		}
	}
	Fallback "Unlit/Transparent Cutout"
}
