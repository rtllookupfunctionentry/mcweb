// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// The only pass is FORWARD (ForwardBase).
// Bytecode notes: unlit, world-space uv. rgb = _t * _darkenlighting +
// (noise.b * bright.r * 5)^5. SHADOWS_SCREEN and VERTEXLIGHT_ON produce the same
// code; neither is declared.
Shader "Shader Forge/T17_Sea_Moving" {
	Properties {
		_bright ("bright", 2D) = "white" {}
		_t ("t", 2D) = "white" {}
		_NoiseTexture ("NoiseTexture", 2D) = "white" {}
		_darkenlighting ("darken lighting", Float) = 0.5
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
			uniform sampler2D _bright; uniform float4 _bright_ST;
			uniform sampler2D _t; uniform float4 _t_ST;
			uniform sampler2D _NoiseTexture; uniform float4 _NoiseTexture_ST;
			uniform float _darkenlighting;

			struct VertexInput {
				float4 vertex : POSITION;
			};
			struct VertexOutput {
				float4 pos : SV_POSITION;
				float4 posWorld : TEXCOORD0;
			};

			VertexOutput vert (VertexInput v) {
				VertexOutput o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.posWorld = mul(unity_ObjectToWorld, v.vertex);
				return o;
			}

			float4 frag (VertexOutput i) : COLOR {
				float4 T = _TimeEditor + _Time;
				float4 w = i.posWorld.xyxy * float4(0.04, 0.04, 0.01, 0.01);
				float4 pan = float4(T.x, T.x, T.z, T.z) * float4(1.0, 2.0, -0.055, -0.00275) + w;
				float4 noise1 = tex2D(_NoiseTexture, TRANSFORM_TEX(((i.posWorld.xy * 0.12 + T.y * 0.0125)), _NoiseTexture));
				float4 noise2 = tex2D(_NoiseTexture, TRANSFORM_TEX(pan.xy, _NoiseTexture));
				float2 seaUV = pan.zw + (noise2.g * 0.2 + w.xy);
				float4 _t_var = tex2D(_t, TRANSFORM_TEX(seaUV, _t));
				float4 _bright_var = tex2D(_bright, TRANSFORM_TEX(seaUV, _bright));
				float g = (noise1.b * _bright_var.r) * 5.0;
				float g4 = g * g; g4 = g4 * g4;
				return float4(_t_var.rgb * _darkenlighting + g4 * g, 1.0);
			}
			ENDCG
		}
	}
	Fallback "Diffuse"
	//CustomEditor "ShaderForgeMaterialInspector"
}
