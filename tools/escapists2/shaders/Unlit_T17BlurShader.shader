// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Shader Forge unlit: flat _node_1653 colour at alpha 0.5, premultiplied-style blend (One OneMinusSrcAlpha).
// The original's DIRECTIONAL / SHADOWS_SCREEN / VERTEXLIGHT_ON variants are all identical (no lighting used).
Shader "Unlit/T17BlurShader" {
	Properties {
		_node_1653 ("node_1653", Vector) = (0.5,0.5,0.5,1)
		[HideInInspector] _Cutoff ("Alpha cutoff", Range(0, 1)) = 0.5
	}
	SubShader {
		Tags { "IgnoreProjector"="true" "Queue"="Transparent" "RenderType"="Transparent" }

		Pass {
			Name "FORWARD"
			Tags { "IgnoreProjector"="true" "LightMode"="ForwardBase" "Queue"="Transparent" "RenderType"="Transparent" "SHADOWSUPPORT"="true" }
			Blend One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Back

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			float4 _node_1653;

			struct appdata {
				float4 vertex : POSITION;
			};

			struct v2f {
				float4 pos : SV_POSITION;
			};

			v2f vert (appdata v)
			{
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				return float4(_node_1653.rgb, 0.5);
			}
			ENDCG
		}
	}
	Fallback "Diffuse"
	//CustomEditor "ShaderForgeMaterialInspector"
}
