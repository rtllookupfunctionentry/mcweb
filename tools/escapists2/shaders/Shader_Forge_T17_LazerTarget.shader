// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// The only pass is FORWARD (ForwardBase), alpha blended.
// Bytecode notes: unlit. s = floor(sin(_Time.z) * 3) * 0.5 drives a stepped
// blink: rgb = 2 * (tex * c1 + saturate(s) * tex * c2), alpha = clamp(s, 0.3, 1)
// * tex alpha. No clip (the _Cutoff property is not read by the bytecode).
// SHADOWS_SCREEN and VERTEXLIGHT_ON produce the same code; neither is declared.
Shader "Shader Forge/T17_LazerTarget" {
	Properties {
		_Texture ("Texture", 2D) = "white" {}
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
			uniform sampler2D _Texture; uniform float4 _Texture_ST;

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
				float t = _TimeEditor.z + _Time.z;
				float s = floor(sin(t) * 3.0) * 0.5;
				float blink = saturate(s);
				float alphaMul = min(max(s, 0.3), 1.0);
				float4 _Texture_var = tex2D(_Texture, TRANSFORM_TEX(i.uv0, _Texture));
				float3 c = (blink * _Texture_var.rgb) * float3(0.5073529, 0.8007677, 0.8007677);
				c = _Texture_var.rgb * float3(0.4926471, 0.1992323, 0.1992323) + c;
				return float4(c + c, alphaMul * _Texture_var.a);
			}
			ENDCG
		}
	}
	Fallback "Diffuse"
	//CustomEditor "ShaderForgeMaterialInspector"
}
