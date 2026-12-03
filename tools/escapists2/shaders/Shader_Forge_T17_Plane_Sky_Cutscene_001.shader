// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// The only pass is FORWARD (ForwardBase).
// Bytecode notes: unlit. Screen-position gradient (posterized to 10 steps, 0.4
// strength) gives the sky colour; two cloud layers from _node_918 scroll in Y by
// _Time.x * 0.5 * _cloudYmovementspeed (front layer twice as fast).
// _AmbientLight and _AmbientIntensity are not read by the bytecode.
// SHADOWS_SCREEN and VERTEXLIGHT_ON produce the same code; neither is declared.
Shader "Shader Forge/T17_Plane_Sky_Cutscene_001" {
	Properties {
		_AmbientLight ("AmbientLight", Vector) = (1,1,1,0)
		_AmbientIntensity ("AmbientIntensity", Float) = 1
		_node_918 ("node_918", 2D) = "white" {}
		_cloudYmovementspeed ("cloud Y movement speed", Range(-30, 30)) = 0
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
			uniform sampler2D _node_918; uniform float4 _node_918_ST;
			uniform float _cloudYmovementspeed;

			struct VertexInput {
				float4 vertex : POSITION;
			};
			struct VertexOutput {
				float4 pos : SV_POSITION;
				float4 posWorld : TEXCOORD0;
				float4 screenPos : TEXCOORD1;
			};

			VertexOutput vert (VertexInput v) {
				VertexOutput o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.posWorld = mul(unity_ObjectToWorld, v.vertex);
				o.screenPos = o.pos;
				return o;
			}

			float4 frag (VertexOutput i) : COLOR {
				float2 sp = i.screenPos.xy / i.screenPos.w;
				float spy = sp.y * _ProjectionParams.x;
				float grad = sqrt(dot(float2(sp.x, spy), float2(sp.x, spy)));
				grad = min(grad * 0.5 + saturate(spy * 0.6), 1.0);
				float post = floor(grad * 10.0) * 0.11111111 - grad;
				grad = post * 0.4 + grad;
				float3 sky = grad * float3(0.3514814, 0.22898155, 0.12499994) + float3(0.3529412, 0.5882353, 0.8235295);
				float halfGrad = grad * 0.5;

				float halfT = (_TimeEditor.x + _Time.x) * 0.5;
				float2 backUV = float2(i.posWorld.x * 0.02, halfT * _cloudYmovementspeed + i.posWorld.y * 0.03);
				float2 frontUV = float2(i.posWorld.x * 0.025, (halfT * _cloudYmovementspeed) * 2.0 + i.posWorld.y * 0.025);
				float4 front = tex2D(_node_918, TRANSFORM_TEX(frontUV, _node_918));
				float4 back = tex2D(_node_918, TRANSFORM_TEX(backUV, _node_918));
				float3 clouds = (1.0 - front.a) * (back.rgb * float3(0.8278546, 0.8938075, 0.9705882) - front.rgb) + front.rgb;
				float skyA = (-back.a * 0.75 + 1.0) * (1.0 - front.a);
				clouds = halfGrad * (float3(0.7044226, 0.8172169, 0.9485294) - clouds) + clouds;
				return float4(skyA * (sky - clouds) + clouds, 1.0);
			}
			ENDCG
		}
	}
	Fallback "Diffuse"
	//CustomEditor "ShaderForgeMaterialInspector"
}
