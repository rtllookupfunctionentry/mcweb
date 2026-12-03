// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// The only pass is FORWARD (ForwardBase).
// Bytecode notes: unlit. Screen-position gradient (posterized to 10 steps, half
// strength) lerps the tinted sea to a sky colour, plus bright * noise sparkle,
// two scrolling cloud layers (_node_918, Y speed scaled by screen height and the
// two extra-speed sliders), and _SpeedLines * 0.25 on top. _AmbientLight and
// _AmbientIntensity are not read by the bytecode. SHADOWS_SCREEN and
// VERTEXLIGHT_ON produce the same code; neither is declared.
Shader "Shader Forge/T17_Plane_Sky_001" {
	Properties {
		_AmbientLight ("AmbientLight", Vector) = (1,1,1,0)
		_AmbientIntensity ("AmbientIntensity", Float) = 1
		_sea ("sea", 2D) = "white" {}
		_NoiseTexture ("NoiseTexture", 2D) = "white" {}
		_bright ("bright", 2D) = "white" {}
		_node_918 ("node_918", 2D) = "white" {}
		_SpeedLines ("SpeedLines", 2D) = "white" {}
		_clouds_back_extra_speed_Y ("clouds_back_extra_speed_Y", Range(0, 2)) = 1.57265
		_clouds_front_extra_speed_Y ("clouds_front_extra_speed_Y", Range(0, 2)) = 1.51282
	}
	SubShader {
		Tags { "Queue"="Transparent" "RenderType"="Transparent" }

		Pass {
			Name "FORWARD"
			Tags { "LightMode"="ForwardBase" "Queue"="Transparent" "RenderType"="Transparent" "SHADOWSUPPORT"="true" }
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
			uniform sampler2D _sea; uniform float4 _sea_ST;
			uniform sampler2D _NoiseTexture; uniform float4 _NoiseTexture_ST;
			uniform sampler2D _bright; uniform float4 _bright_ST;
			uniform sampler2D _node_918; uniform float4 _node_918_ST;
			uniform sampler2D _SpeedLines; uniform float4 _SpeedLines_ST;
			uniform float _clouds_back_extra_speed_Y;
			uniform float _clouds_front_extra_speed_Y;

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
				grad = grad * 0.5 + spy;
				float2 cloudSpeed = spy * float2(_clouds_front_extra_speed_Y, _clouds_back_extra_speed_Y) + float2(7.25, 4.0);
				grad = min(max(grad, 0.2), 0.5);
				float post = floor(grad * 10.0) * 0.11111111 - grad;
				grad = post * 0.5 + grad;

				float4 T = _TimeEditor + _Time;
				float2 w025 = i.posWorld.xy * 0.025;
				float4 noise1 = tex2D(_NoiseTexture, TRANSFORM_TEX(((i.posWorld.xy * 0.025 + T.x)), _NoiseTexture));
				float2 warp = noise1.g * 0.1 + w025;
				float2 seaUV = (T.w * float2(0.0025, 0.05) + w025) + warp;
				float4 _bright_var = tex2D(_bright, TRANSFORM_TEX(seaUV, _bright));
				float4 _sea_var = tex2D(_sea, TRANSFORM_TEX(seaUV, _sea));
				float3 seaCol = _sea_var.rgb + float3(0.1746324, 0.2100406, 0.2794118);
				float3 col = grad * (float3(0.7084775, 0.8092054, 0.9264706) - seaCol) + seaCol;

				float2 sparkleUV = i.posWorld.xy * 0.3 + T.y * 0.0125;
				float2 linesUV = i.posWorld.xy * 0.05 + float2(0.0, T.y);
				float4 _SpeedLines_var = tex2D(_SpeedLines, TRANSFORM_TEX(linesUV, _SpeedLines));
				float4 noise2 = tex2D(_NoiseTexture, TRANSFORM_TEX(sparkleUV, _NoiseTexture));
				float sparkle = (_bright_var.r * noise2.b) * 1.5;
				col = sparkle * sparkle + col;

				float halfT = T.x * 0.5;
				float2 frontUV = float2(i.posWorld.x * 0.025, i.posWorld.y * 0.025 + cloudSpeed.x * halfT);
				float2 backUV = float2(i.posWorld.x * 0.02, i.posWorld.y * 0.02 + cloudSpeed.y * halfT);
				float4 front = tex2D(_node_918, TRANSFORM_TEX(frontUV, _node_918));
				float4 back = tex2D(_node_918, TRANSFORM_TEX(backUV, _node_918));
				float3 clouds = (1.0 - front.a) * (back.rgb * float3(0.8278546, 0.8938075, 0.9705882) - front.rgb) + front.rgb;
				float skyA = (1.0 - back.a) * (1.0 - front.a);
				col = skyA * (col - clouds) + clouds;
				return float4(_SpeedLines_var.rgb * 0.25 + col, 1.0);
			}
			ENDCG
		}
	}
	Fallback "Diffuse"
	//CustomEditor "ShaderForgeMaterialInspector"
}
