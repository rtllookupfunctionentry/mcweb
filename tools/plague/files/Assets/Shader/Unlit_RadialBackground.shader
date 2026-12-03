// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Unlit/RadialBackground"
{
	Properties
	{
		_BackgroundTint ("Background Tint", Color) = (1,1,1,1)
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
			fixed4 _BackgroundTint;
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
			fixed4 frag (v2f i) : SV_Target
			{
				return _BackgroundTint;
			}
			ENDCG
		}
	}
}
