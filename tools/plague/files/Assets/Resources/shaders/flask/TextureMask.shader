// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "TextureMask"
{
	Properties
	{
		_Mask ("Culling Mask", 2D) = "white" {}
	}
	SubShader
	{
		Tags { "Queue" = "Background" }
		Pass
		{
			Lighting Off
			ZWrite On
			ZTest Always
			Cull Back
			Blend SrcAlpha OneMinusSrcAlpha

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"
			sampler2D _Mask;
			float4 _Mask_ST;
			struct v2f
			{
				float4 vertex : SV_POSITION;
				float2 texcoord : TEXCOORD0;
			};
			v2f vert (appdata_base v)
			{
				v2f o;
				o.vertex = UnityObjectToClipPos(v.vertex);
				o.texcoord = TRANSFORM_TEX(v.texcoord, _Mask);
				return o;
			}
			fixed4 frag (v2f i) : SV_Target
			{
				fixed4 c = tex2D(_Mask, i.texcoord);
				if (c.a > 0.0) discard;
				return c;
			}
			ENDCG
		}
	}
}
