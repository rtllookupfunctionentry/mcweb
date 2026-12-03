// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "FX_Heli"
{
	Properties
	{
		_Color ("Color", Color) = (0.4811321,0.4811321,0.4811321,0)
		_RotationSpeedMultiplier ("Rotation Speed Multiplier", Float) = 5.6
		_Speed ("Speed", Range(0,1)) = 0.19011
		_Texture0 ("Texture 0", 2D) = "white" {}
		_CircleMask ("CircleMask", 2D) = "white" {}
	}
	SubShader
	{
		LOD 100
		Tags { "RenderType" = "Transparent" }
		Pass
		{
			Name "Unlit"
			Tags { "LightMode" = "ForwardBase" }
			ZWrite Off
			Cull Off
			Blend SrcAlpha OneMinusSrcAlpha

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#include "UnityCG.cginc"
			float4 _Color;
			float _Speed;
			float _RotationSpeedMultiplier;
			sampler2D _Texture0;
			sampler2D _CircleMask;
			struct v2f
			{
				float4 pos : SV_POSITION;
				float2 uv : TEXCOORD0;
			};
			v2f vert (appdata_base v)
			{
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.uv = v.texcoord.xy;
				return o;
			}
			float4 frag (v2f i) : SV_Target
			{
				// spinning rotor: rotate the uv, then pick one of 8 motion-blur frames by speed
				float k = (_Speed + 1.0) * _RotationSpeedMultiplier;
				float s, c;
				sincos(k * k * _Time.y, s, c);
				float2 p = i.uv - 0.5;
				float2 r = float2(dot(p, float2(c, s)), dot(p, float2(-s, c))) + 0.5;
				float f = frac((floor(_Speed * 7.0) + 0.0001) * 0.125);
				float2 frame = floor(float2(f * 8.0, 1.0 - f)) * float2(0.125, 1.0);
				float4 col = tex2D(_Texture0, r * float2(0.125, 1.0) + frame);
				float mask = tex2D(_CircleMask, i.uv).r;
				return float4(col.rgb * _Color.rgb, col.a * mask);
			}
			ENDCG
		}
	}
}
