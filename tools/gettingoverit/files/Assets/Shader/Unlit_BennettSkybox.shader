// MC-Web: written to match the game's compiled shader (AssetRipper exports
// only a placeholder). A three-colour gradient up the screen: a cubic Bezier
// from the bottom through the middle colour to the top.
Shader "Unlit/BennettSkybox" {
	Properties {
		_TopColor ("Top Color", Vector) = (1,1,1,1)
		_MidColor ("Middle Color", Vector) = (0.5,0.5,0.5,1)
		_BottomColor ("Bottom Color", Vector) = (0,0,0,1)
	}
	SubShader {
		Tags { "Queue"="Background" "RenderType"="Background" "PreviewType"="Skybox" "IgnoreProjector"="True" }
		LOD 100
		Pass {
			ZWrite Off
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			float4 _TopColor, _MidColor, _BottomColor;

			struct v2f { float4 pos : SV_POSITION; float4 screen : TEXCOORD1; };

			v2f vert(float4 vertex : POSITION) {
				v2f o;
				o.pos = UnityObjectToClipPos(vertex);
				o.screen = ComputeScreenPos(o.pos);
				return o;
			}

			fixed4 frag(v2f i) : SV_Target {
				float t = i.screen.y / i.screen.w;
				float u = 1.0 - t;
				float3 c = u * u * u * _BottomColor.rgb + 3.0 * t * u * (u + t) * _MidColor.rgb + t * t * t * _TopColor.rgb;
				return fixed4(saturate(c), 1.0);
			}
			ENDCG
		}
	}
}
