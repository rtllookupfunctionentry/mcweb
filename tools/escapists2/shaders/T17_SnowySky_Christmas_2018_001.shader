// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// The only pass is FORWARD (ForwardBase).
// Bytecode notes: unlit. Vertical gradient from uv.y, two screen-space cloud
// layers from _cloud (x scroll: layer A by _CloudA_speed_y, layer B by
// _CloudA_speed_x, exactly as the bytecode pairs them), and rotated (~90 deg)
// _SpeedLines scrolling by _lines_speed_x, * 0.25 on top. Uses _Time only (no
// _TimeEditor). The eye depth in the vertex program's screen-pos .z is never
// read and is skipped. _AmbientLight / _AmbientIntensity are not read.
// SHADOWS_SCREEN and VERTEXLIGHT_ON produce the same code; neither is declared.
Shader "T17_SnowySky_Christmas_2018_001" {
	Properties {
		_AmbientLight ("AmbientLight", Vector) = (1,1,1,0)
		_AmbientIntensity ("AmbientIntensity", Float) = 1
		_cloud ("cloud", 2D) = "white" {}
		_SpeedLines ("SpeedLines", 2D) = "white" {}
		_CloudA_speed_x ("CloudA_speed_x", Range(0, 5)) = 0.25
		_lines_speed_x ("lines_speed_x", Range(0, 5)) = 0.5
		_CloudA_speed_y ("CloudA_speed_y", Range(0, 5)) = 0.1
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

			uniform sampler2D _cloud; uniform float4 _cloud_ST;
			uniform sampler2D _SpeedLines; uniform float4 _SpeedLines_ST;
			uniform float _CloudA_speed_x;
			uniform float _lines_speed_x;
			uniform float _CloudA_speed_y;

			struct VertexInput {
				float4 vertex : POSITION;
				float2 texcoord0 : TEXCOORD0;
			};
			struct VertexOutput {
				float4 pos : SV_POSITION;
				float2 uv0 : TEXCOORD0;
				float4 screenPos : TEXCOORD1;
			};

			VertexOutput vert (VertexInput v) {
				VertexOutput o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.uv0 = v.texcoord0;
				// ComputeScreenPos, written in the bytecode's order
				o.screenPos = float4(o.pos.x * 0.5 + o.pos.w * 0.5,
				                     (o.pos.y * _ProjectionParams.x) * 0.5 + o.pos.w * 0.5,
				                     0.0, o.pos.w);
				return o;
			}

			float4 frag (VertexOutput i) : COLOR {
				float2 sp = (i.screenPos.xy / i.screenPos.w) * 2.0 + (-1.0);
				float linesT = _lines_speed_x * _Time.y;
				float2 cloudAUV = sp * 0.5 + float2(_CloudA_speed_y * _Time.y, 0.0);
				float4 cloudA = tex2D(_cloud, TRANSFORM_TEX(cloudAUV, _cloud));
				float v = saturate(i.uv0.y);
				float3 sky = v * float3(-0.21960783, -0.1294117, -0.031372607) + float3(0.8862745, 0.8823529, 0.827451);
				float3 skyHalf = sky * 0.5;
				float3 colA = (cloudA.r * skyHalf + skyHalf) * cloudA.a + sky * 0.12;
				float3 sky15 = sky * 0.15;
				float2 cloudBUV = sp * 0.5 + float2(_CloudA_speed_x * _Time.y, 0.0);
				float2 lp = (sp + float2(linesT * 2.0, 0.0)) + (-0.5);
				float4 cloudB = tex2D(_cloud, TRANSFORM_TEX(cloudBUV, _cloud));
				float3 colB = (cloudB.r * skyHalf + skyHalf) * cloudB.a + sky15;
				float3 col = cloudB.a * (colB - colA) + colA;
				float clear = saturate(1.0 - (cloudA.a + cloudB.a));
				col = clear * (sky - col) + col;
				float2 linesUV = float2(dot(lp, float2(-0.00020365318, 1.0)), dot(lp, float2(-1.0, -0.00020365318))) + 0.5;
				float4 _SpeedLines_var = tex2D(_SpeedLines, TRANSFORM_TEX(linesUV, _SpeedLines));
				return float4(_SpeedLines_var.rgb * 0.25 + col, 1.0);
			}
			ENDCG
		}
	}
	Fallback "Diffuse"
	//CustomEditor "ShaderForgeMaterialInspector"
}
