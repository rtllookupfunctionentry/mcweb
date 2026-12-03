// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Used by LightOcclusionRenderer with two materials (_RedChannelValue 1.0 and 0.5);
// additive (One One). Outputs (_RedChannelValue,1,1,1), or white when it is 0.
Shader "Unlit/OcclusionMesh" {
	Properties {
	}
	SubShader {
		Tags { "RenderType"="Opaque" }

		Pass {
			Tags { "RenderType"="Opaque" }
			Blend One One
			ZWrite Off
			ZTest LEqual
			Cull Back

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			float _RedChannelValue;

			struct appdata {
				float4 vertex : POSITION;
			};

			struct v2f {
				float4 pos : SV_POSITION;
			};

			v2f vert (appdata v)
			{
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex.xyz);
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				return (_RedChannelValue != 0.0) ? float4(_RedChannelValue, 1.0, 1.0, 1.0) : float4(1.0, 1.0, 1.0, 1.0);
			}
			ENDCG
		}
	}
}
