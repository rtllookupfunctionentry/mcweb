// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "XRay"
{
	Properties
	{
		_Color ("Tint (RGB)", Color) = (1,1,1,1)
		_RampTex ("Facing Ratio Ramp (RGB)", 2D) = "white" {}
	}
	SubShader
	{
		Tags { "Queue" = "Transparent" }
		Pass
		{
			ZWrite Off
			Blend One One

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"
			fixed4 _Color;
			sampler2D _RampTex;
			struct v2f
			{
				float4 pos : SV_POSITION;
				float facing : TEXCOORD0;
			};
			v2f vert (appdata_base v)
			{
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				float3 viewDir = normalize(ObjSpaceViewDir(v.vertex));
				o.facing = saturate(dot(viewDir, v.normal));
				return o;
			}
			fixed4 frag (v2f i) : SV_Target
			{
				return tex2D(_RampTex, float2(i.facing, 0.5)) * _Color;
			}
			ENDCG
		}
	}
}
