// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Only the FORWARD (ForwardBase) pass has programs in the dump; DEFERRED was not
// dumped and is left out.
// Bytecode notes: unlit. rgb = frac(nomm.g * node_130.r * 20) + node_6115.rgb,
// with _nomm panned by _Time.y * 0.125 and the other two on uv * 4 panned by
// _Time.y * (0.0025, -0.0025). The world pos / normal outputs of the vertex
// program are never read and are skipped. SHADOWS_SCREEN and VERTEXLIGHT_ON
// produce the same code; neither is declared.
Shader "Shader Forge/T17_Space" {
	Properties {
		_nomm ("nomm", 2D) = "white" {}
		_node_6115 ("node_6115", 2D) = "white" {}
		_node_130 ("node_130", 2D) = "white" {}
	}
	SubShader {
		Tags { "RenderType"="Opaque" }

		Pass {
			Name "FORWARD"
			Tags { "LightMode"="ForwardBase" "RenderType"="Opaque" "SHADOWSUPPORT"="true" }
			Blend One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#include "UnityCG.cginc"

			uniform float4 _TimeEditor;   // Shader Forge editor time, 0 at runtime
			uniform sampler2D _nomm; uniform float4 _nomm_ST;
			uniform sampler2D _node_6115; uniform float4 _node_6115_ST;
			uniform sampler2D _node_130; uniform float4 _node_130_ST;

			struct VertexInput {
				float4 vertex : POSITION;
				float2 texcoord0 : TEXCOORD0;
			};
			struct VertexOutput {
				float4 pos : SV_POSITION;
				float2 uv0 : TEXCOORD0;
			};

			VertexOutput vert (VertexInput v) {
				VertexOutput o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.uv0 = v.texcoord0;
				return o;
			}

			float4 frag (VertexOutput i) : COLOR {
				float t = _TimeEditor.y + _Time.y;
				float2 nommUV = t * 0.125 + i.uv0;
				float2 panUV = i.uv0 * 4.0 + t * float2(0.0025, -0.0025);
				float4 _nomm_var = tex2D(_nomm, TRANSFORM_TEX(nommUV, _nomm));
				float4 _node_6115_var = tex2D(_node_6115, TRANSFORM_TEX(panUV, _node_6115));
				float4 _node_130_var = tex2D(_node_130, TRANSFORM_TEX(panUV, _node_130));
				float stars = frac((_nomm_var.g * _node_130_var.r) * 20.0);
				return float4(stars + _node_6115_var.rgb, 1.0);
			}
			ENDCG
		}
	}
	Fallback "Diffuse"
	//CustomEditor "ShaderForgeMaterialInspector"
}
