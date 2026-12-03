// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// The only pass is FORWARD (ForwardBase), alpha blended.
// Bytecode notes: Shader Forge PBL (GGX a = 0.25, Disney diffuse, constant
// specular colour folded to Fresnel 0.115 / diffuse * 0.783225) from the main
// directional light. Albedo = _MainTex (mesh uv) + _Grass_Multiplier sampled at
// posWorld.xy * 0.015 (added, not multiplied); alpha = _MainTex alpha. No clip
// (the _Cutoff property is not read by the bytecode).
// SHADOWS_SCREEN and VERTEXLIGHT_ON produce the same code; neither is declared.
Shader "Shader Forge/T17_editor_blueprint" {
	Properties {
		_MainTex ("MainTex", 2D) = "white" {}
		_Grass_Multiplier ("Grass_Multiplier", 2D) = "white" {}
		_AmbientLight ("Ambient Light", Vector) = (1,1,1,0)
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
			#include "Lighting.cginc"

			uniform sampler2D _MainTex; uniform float4 _MainTex_ST;
			uniform sampler2D _Grass_Multiplier; uniform float4 _Grass_Multiplier_ST;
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

			float Pow5 (float x) { float y = x * x; y = y * y; return x * y; }

			float4 frag (VertexOutput i) : COLOR {
				float3 lightDir = normalize(_WorldSpaceLightPos0.xyz);
				float3 viewVec = _WorldSpaceCameraPos.xyz - i.posWorld.xyz;
				float viewRsq = rsqrt(dot(viewVec, viewVec));
				float3 halfDir = normalize(viewVec * viewRsq + lightDir);
				float3 viewDir = viewRsq * viewVec;
				float3 normalDir = normalize(i.normalDir);
				float NdotH = saturate(dot(normalDir, halfDir));
				float LdotH = saturate(dot(lightDir, halfDir));
				float NdotL = max(dot(normalDir, lightDir), 0.0);
				float NdotV = dot(normalDir, viewDir);
				float d = NdotH * NdotH * -0.9375 + 1.0;
				d = d * d + 1e-07;
				float aNdotV = abs(NdotV);
				float NdotLc = min(NdotL, 1.0);
				float visTerm = 0.5 / (NdotLc * (aNdotV * 0.75 + 0.25) + aNdotV * (NdotLc * 0.75 + 0.25) + 0.00001);
				float normTerm = 0.019894367 / d;
				float specularPBL = sqrt(max(normTerm * visTerm * 3.1415927, 0.0001)) * NdotLc;
				float3 directSpecular = specularPBL * _LightColor0.rgb;
				directSpecular = (Pow5(1.0 - LdotH) * 0.885 + 0.115) * directSpecular;

				float fd90m1 = (LdotH * (LdotH + LdotH)) * 0.5 - 0.5;
				float viewScatter = fd90m1 * Pow5(1.0 - aNdotV) + 1.0;
				float lightScatter = fd90m1 * Pow5(1.0 - NdotL) + 1.0;
				float diffTerm = NdotL * (viewScatter * lightScatter);
				float3 diffuseLight = diffTerm * _LightColor0.rgb + _AmbientLight.rgb;

				float4 _Grass_Multiplier_var = tex2D(_Grass_Multiplier, (i.posWorld.xy * _Grass_Multiplier_ST.xy) * 0.015 + _Grass_Multiplier_ST.zw);
				float4 _MainTex_var = tex2D(_MainTex, TRANSFORM_TEX(i.uv0, _MainTex));
				float3 diffuseColor = (_Grass_Multiplier_var.rgb + _MainTex_var.rgb) * 0.783225;
				return float4(diffuseLight * diffuseColor + directSpecular, _MainTex_var.a);
			}
			ENDCG
		}
	}
	Fallback "Diffuse"
	//CustomEditor "ShaderForgeMaterialInspector"
}
