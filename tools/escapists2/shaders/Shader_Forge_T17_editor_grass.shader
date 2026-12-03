// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Only the FORWARD (ForwardBase) pass has programs in the dump; DEFERRED was not
// dumped and is left out.
// Bytecode notes: Shader Forge PBL (GGX a = 0.25, Disney diffuse, constant
// specular colour folded to Fresnel 0.115 / diffuse * 0.783225) from the main
// directional light. Albedo = _MainTex (mesh uv) * _Grass_Multiplier sampled at
// posWorld.xy * 0.015 (inside the _ST transform, as the bytecode does).
// SHADOWS_SCREEN only multiplies _LightColor0 by the screen shadow map (shadows
// are off in the port); VERTEXLIGHT_ON produces the same code. Neither is declared.
Shader "Shader Forge/T17_editor_grass" {
	Properties {
		_MainTex ("MainTex", 2D) = "white" {}
		_Grass_Multiplier ("Grass_Multiplier", 2D) = "white" {}
		_AmbientLight ("Ambient Light", Vector) = (1,1,1,0)
		_AmbientIntensity ("AmbientIntensity", Float) = 1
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
			#include "Lighting.cginc"

			uniform sampler2D _MainTex; uniform float4 _MainTex_ST;
			uniform sampler2D _Grass_Multiplier; uniform float4 _Grass_Multiplier_ST;
			uniform float4 _AmbientLight;
			uniform float _AmbientIntensity;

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
				float4 _Grass_Multiplier_var = tex2D(_Grass_Multiplier, (i.posWorld.xy * _Grass_Multiplier_ST.xy) * 0.015 + _Grass_Multiplier_ST.zw);
				float4 _MainTex_var = tex2D(_MainTex, TRANSFORM_TEX(i.uv0, _MainTex));
				float3 diffuseColor = _Grass_Multiplier_var.rgb * _MainTex_var.rgb;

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
				float normTerm = 0.019894367 / d;
				float aNdotV = abs(NdotV);
				float NdotLc = min(NdotL, 1.0);
				float visTerm = 0.5 / (NdotLc * (aNdotV * 0.75 + 0.25) + aNdotV * (NdotLc * 0.75 + 0.25) + 0.00001);
				diffuseColor = diffuseColor * 0.783225;
				float specularPBL = sqrt(max((normTerm * visTerm) * 3.1415927, 0.0001)) * NdotLc;
				float3 directSpecular = specularPBL * _LightColor0.rgb;
				directSpecular = (Pow5(1.0 - LdotH) * 0.885 + 0.115) * directSpecular;

				float fd90m1 = (LdotH * (LdotH + LdotH)) * 0.5 - 0.5;
				float viewScatter = fd90m1 * Pow5(1.0 - aNdotV) + 1.0;
				float lightScatter = fd90m1 * Pow5(1.0 - NdotL) + 1.0;
				float diffTerm = NdotL * (viewScatter * lightScatter);
				float3 diffuseLight = diffTerm * _LightColor0.rgb + _AmbientLight.rgb * _AmbientIntensity;
				return float4(diffuseLight * diffuseColor + directSpecular, 1.0);
			}
			ENDCG
		}
	}
	Fallback "Diffuse"
	//CustomEditor "ShaderForgeMaterialInspector"
}
