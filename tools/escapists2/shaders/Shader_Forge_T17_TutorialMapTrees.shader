// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// The only pass is FORWARD (ForwardBase), alpha blended.
// Bytecode notes: unlit. uv sways in x by sin((_Time.y + _TimeOffset) * 0.5) *
// (_BigMovement * 0.03 + 0.02), scaled down by (1 - _NoMovement); output is the
// texture (rgba). [MaterialToggle] values are used as plain floats (no keyword is
// read). No clip (the _Cutoff property is not read by the bytecode).
// SHADOWS_SCREEN and VERTEXLIGHT_ON produce the same code; neither is declared.
Shader "Shader Forge/T17_TutorialMapTrees" {
	Properties {
		_node_7198 ("node_7198", 2D) = "white" {}
		_TimeOffset ("TimeOffset", Range(-5, 5)) = 0.06837608
		[MaterialToggle] _BigMovement ("Big Movement", Float) = 0.05
		[MaterialToggle] _NoMovement ("No Movement", Float) = 0.001709069
		[HideInInspector] _Cutoff ("Alpha cutoff", Range(0, 1)) = 0.5
	}
	SubShader {
		Tags { "IgnoreProjector"="True" "Queue"="Transparent" "RenderType"="Transparent" }

		Pass {
			Name "FORWARD"
			Tags { "LightMode"="ForwardBase" "IgnoreProjector"="True" "Queue"="Transparent" "RenderType"="Transparent" "SHADOWSUPPORT"="true" }
			Blend SrcAlpha OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Back

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#include "UnityCG.cginc"

			uniform float4 _TimeEditor;   // Shader Forge editor time, 0 at runtime
			uniform sampler2D _node_7198; uniform float4 _node_7198_ST;
			uniform float _TimeOffset;
			uniform float _BigMovement;
			uniform float _NoMovement;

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
				float s = sin(((_TimeEditor.y + _Time.y) + _TimeOffset) * 0.5);
				float2 sway = float2((_BigMovement * 0.03 + 0.02) * s, 0.0);
				sway = _NoMovement * -sway + sway;
				return tex2D(_node_7198, TRANSFORM_TEX(((sway + i.uv0)), _node_7198));
			}
			ENDCG
		}
	}
	Fallback "Diffuse"
	//CustomEditor "ShaderForgeMaterialInspector"
}
