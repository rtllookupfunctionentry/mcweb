// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Custom/Health_Bar_Advanced"
{
	Properties
	{
		_ColourHealthEmpty ("Colour Health Empty", Color) = (1,0,0,1)
		_HealthState ("Health State", Range(0,1)) = 1
		_ColourHealthFull ("Colour Health Full", Color) = (0,0.5294118,0.7019608,0)
		_Texture ("Texture", 2D) = "white" {}
		_OutlineColour ("Outline Colour", Color) = (0,0.6275859,1,1)
		_IconColour ("Icon Colour", Color) = (1,0,0,1)
		_Colour_Multiplier ("Colour_Multiplier", Range(1,3)) = 1
		[HideInInspector] _Cutoff ("Alpha cutoff", Range(0,1)) = 0.5
	}
	SubShader
	{
		Tags { "Queue" = "Transparent" "IgnoreProjector" = "True" "RenderType" = "Transparent" }
		Pass
		{
			Name "FORWARD"
			Tags { "LightMode" = "ForwardBase" }
			Blend SrcAlpha OneMinusSrcAlpha
			ZWrite Off

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"
			float4 _ColourHealthEmpty;
			float _HealthState;
			float4 _ColourHealthFull;
			sampler2D _Texture;
			float4 _Texture_ST;
			float4 _OutlineColour;
			float4 _IconColour;
			float _Colour_Multiplier;
			struct v2f
			{
				float4 pos : SV_POSITION;
				float2 uv0 : TEXCOORD0;
			};
			v2f vert (appdata_base v)
			{
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.uv0 = v.texcoord.xy;
				return o;
			}
			float4 frag (v2f i) : SV_Target
			{
				// _Texture channels: r = outline, g = icon, b = bar fill area.
				float3 health = lerp(_ColourHealthEmpty.rgb, _ColourHealthFull.rgb, _HealthState) * _Colour_Multiplier;
				float filled = saturate(floor(_HealthState - abs(i.uv0.y) + 1.0));
				float4 t = tex2D(_Texture, TRANSFORM_TEX(i.uv0, _Texture));
				float k = _Colour_Multiplier * filled + t.r;
				float3 rgb = health * t.b + _IconColour.rgb * t.g + t.r * _OutlineColour.rgb * k;
				return float4(rgb, t.a * (t.g + k));
			}
			ENDCG
		}
	}
}
