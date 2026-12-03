// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Only the FORWARD (ForwardBase) pass has programs in the dump; DEFERRED,
// FORWARD_DELTA and SHADOWCASTER were not dumped and are left out.
// Bytecode notes: emissive = (panning/rotated _node_3791_copy * MainTex + MainTex)
// * _AmbientLight, plus Shader Forge's GGX specular from the main directional
// light (gloss constant-folded: a = 2401, a^2 = 5764801). Alpha test is the
// hard-coded clip(a - 0.5) (the _Cutoff property is not read by the bytecode).
// SHADOWS_SCREEN only multiplies _LightColor0 by the screen shadow map (shadows
// are off in the port); VERTEXLIGHT_ON produces the same code. Neither is declared.
Shader "Shader Forge/T17_WorldItem_Material" {
	Properties {
		_node_3791_copy ("node_3791_copy", 2D) = "white" {}
		_MainTex ("MainTex", 2D) = "white" {}
		_AmbientLight ("AmbientLight", Vector) = (1,1,1,0)
		[HideInInspector] _Cutoff ("Alpha cutoff", Range(0, 1)) = 0.5
	}
	SubShader {
		Tags { "Queue"="AlphaTest" "RenderType"="TransparentCutout" }

		Pass {
			Name "FORWARD"
			Tags { "LightMode"="ForwardBase" "Queue"="AlphaTest" "RenderType"="TransparentCutout" "SHADOWSUPPORT"="true" }
			Blend One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#include "UnityCG.cginc"
			#include "Lighting.cginc"

			uniform float4 _TimeEditor;   // Shader Forge editor time, 0 at runtime
			uniform sampler2D _node_3791_copy; uniform float4 _node_3791_copy_ST;
			uniform sampler2D _MainTex; uniform float4 _MainTex_ST;
			uniform float4 _AmbientLight;

			struct VertexInput {
				float4 vertex : POSITION;
				float3 normal : NORMAL;
				float2 texcoord0 : TEXCOORD0;
			};
			struct VertexOutput {
				float4 pos : SV_POSITION;
				float2 uv0 : TEXCOORD0;
				float4 posWorld : TEXCOORD1;
				float3 normalDir : TEXCOORD2;
			};

			VertexOutput vert (VertexInput v) {
				VertexOutput o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.uv0 = v.texcoord0;
				o.posWorld = mul(unity_ObjectToWorld, v.vertex);
				o.normalDir = UnityObjectToWorldNormal(v.normal);
				return o;
			}

			float4 frag (VertexOutput i) : COLOR {
				float4 _MainTex_var = tex2D(_MainTex, TRANSFORM_TEX(i.uv0, _MainTex));
				clip(_MainTex_var.a - 0.5);

				// rotator (angle 0.785) around 0.5 on uv * 0.25, then panner
				float2 rp = i.uv0 * 0.25 + (-0.5);
				float2 rot = float2(dot(rp, float2(0.7073882, -0.7068252)), dot(rp, float2(0.7068252, 0.7073882))) + 0.5;
				float t = _TimeEditor.y + _Time.y;
				float2 panUV = t * float2(-0.1875, 0.0) + rot;
				float4 _node_3791_copy_var = tex2D(_node_3791_copy, TRANSFORM_TEX(panUV, _node_3791_copy));
				float3 emissive = (_node_3791_copy_var.rgb * _MainTex_var.rgb + _MainTex_var.rgb) * _AmbientLight.rgb;

				float3 viewVec = _WorldSpaceCameraPos.xyz - i.posWorld.xyz;
				float viewRsq = rsqrt(dot(viewVec, viewVec));
				float3 viewDir = viewRsq * viewVec;
				float3 normalDir = normalize(i.normalDir);
				float NdotV = dot(normalDir, viewDir);
				float3 lightDir = normalize(_WorldSpaceLightPos0.xyz);
				float NdotL = saturate(dot(normalDir, lightDir));
				float3 halfDir = normalize(viewVec * viewRsq + lightDir);
				float aNdotV = abs(NdotV);
				float lambda = (NdotL * -2400.0 + 2401.0) * aNdotV;
				float visTerm = 0.5 / (NdotL * (aNdotV * -2400.0 + 2401.0) + lambda + 0.00001);
				float NdotH = saturate(dot(normalDir, halfDir));
				float d = NdotH * NdotH * 5764800.0 + 1.0;
				float normTerm = 1834993.1 / (d * d + 1e-07);
				float specularPBL = sqrt(max(visTerm * normTerm * 3.1415927, 0.0001)) * NdotL;

				return float4(_LightColor0.rgb * specularPBL + emissive, 1.0);
			}
			ENDCG
		}
	}
	Fallback "Diffuse"
	//CustomEditor "ShaderForgeMaterialInspector"
}
