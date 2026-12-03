// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Shader Forge/Plague shaders"
{
	Properties
	{
		_ColourHealthEmpty ("Colour Health Empty", Color) = (0.7794118,0,0,1)
		_HealthState ("Health State", Range(0,1)) = 1
		_ColourHealthFull ("Colour Health Full", Color) = (0.5588235,0.5588235,0.5588235,0)
		_Texture ("Texture", 2D) = "white" {}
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
				float filled = saturate(floor(_HealthState - abs(i.uv0.y) + 1.0));
				float4 t = tex2D(_Texture, TRANSFORM_TEX(i.uv0, _Texture));
				return float4(lerp(_ColourHealthEmpty.rgb, _ColourHealthFull.rgb, _HealthState) * t.rgb, filled * t.a);
			}
			ENDCG
		}
	}
	Fallback "Diffuse"
}
