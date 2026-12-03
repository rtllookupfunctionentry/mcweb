// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Unlit/RadialPing"
{
	Properties
	{
		_RadialPing ("Radial Ping", 2D) = "white" {}
		_TextureOffset ("Country Centre", Vector) = (0,0,0,0)
		_PingSpeed ("Ping Speed", Float) = 1
		_PingMaxScale ("Ping Max Scale", Float) = 3
		_PingMinScale ("Ping Min Scale", Float) = 1
		_ColourMultiply ("Colour Multiply", Float) = 1
		_FadeInPortion ("Fade In Percent", Float) = 0.15
		_FadeOutPortion ("Fade Out Portion", Float) = 0.3
	}
	SubShader
	{
		Tags { "Queue" = "Transparent" "RenderType" = "Transparent" }
		Pass
		{
			ZWrite On
			ZTest Off
			Cull Back
			Offset -1, 1
			Blend SrcAlpha OneMinusSrcAlpha

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"
			sampler2D _RadialPing;
			float4 _TextureOffset;
			float _PingSpeed;
			float _PingMaxScale;
			float _PingMinScale;
			float _FadeInPortion;
			float _FadeOutPortion;
			struct v2f
			{
				float4 vertex : SV_POSITION;
				float3 worldPos : TEXCOORD0;
			};
			v2f vert (appdata_base v)
			{
				v2f o;
				o.vertex = UnityObjectToClipPos(v.vertex);
				o.worldPos = mul(unity_ObjectToWorld, v.vertex).xyz;
				return o;
			}
			// One expanding ring at phase t (0..1): faded in, then out.
			float4 ring (float t, float2 p, out float a)
			{
				float fade = saturate(t / _FadeInPortion) * (1.0 - saturate((t - _FadeInPortion) / _FadeOutPortion));
				float4 c = tex2D(_RadialPing, p / (t * _PingMaxScale + _PingMinScale) + 0.5);
				a = fade * c.a;
				return c;
			}
			fixed4 frag (v2f i) : SV_Target
			{
				// three rings a third of a cycle apart around the country centre
				float2 p = i.worldPos.xy - _TextureOffset.xy;
				float t = _PingSpeed * _Time.y;
				float a0, a1, a2;
				float4 c0 = ring(frac(t), p, a0);
				float4 c1 = ring(frac(t + 0.3333), p, a1);
				float4 c2 = ring(frac(t + 0.6666), p, a2);
				float a = a0 + a1 + a2;
				float3 rgb = (c0.rgb * a0 + c1.rgb * a1 + c2.rgb * a2) / a;
				return float4(a > 0.0001 ? rgb : 0.0, saturate(a));
			}
			ENDCG
		}
	}
}
