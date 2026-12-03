// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Only the FORWARD (ForwardBase) pass has programs in the dump; DEFERRED was not
// dumped and is left out.
// Bytecode notes: Shader Forge PBL (GGX a = 0.25, Disney diffuse) from the main
// directional light. Diffuse = _t on panned/noise-warped uv; specular colour =
// (noise.b * bright.r * 5)^5 (grey), also used as emission * ambient.
// SHADOWS_SCREEN only multiplies _LightColor0 by the screen shadow map (shadows
// are off in the port); VERTEXLIGHT_ON produces the same code. Neither is declared.
Shader "Shader Forge/T17_Sea" {
	Properties {
		_t ("t", 2D) = "white" {}
		_bright ("bright", 2D) = "white" {}
		_NoiseTexture ("NoiseTexture", 2D) = "white" {}
		_AmbientLight ("AmbientLight", Vector) = (1,1,1,0)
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

			uniform float4 _TimeEditor;   // Shader Forge editor time, 0 at runtime
			uniform sampler2D _t; uniform float4 _t_ST;
			uniform sampler2D _bright; uniform float4 _bright_ST;
			uniform sampler2D _NoiseTexture; uniform float4 _NoiseTexture_ST;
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

				float4 T = _TimeEditor + _Time;
				float2 uv4 = i.uv0 * 4.0;
				float2 uv12 = i.uv0 * 12.0;
				float2 noiseUV1 = T.x * 2.0 + uv4;
				float2 panA = T.w * float2(0.0025, -0.0025) + uv4;
				float2 panB = T.w * float2(0.0125, 0.0125) + uv12;
				float4 noise1 = tex2D(_NoiseTexture, TRANSFORM_TEX(noiseUV1, _NoiseTexture));
				float2 seaUV = panA + (noise1.g * 0.2 + uv4);
				float4 noise2 = tex2D(_NoiseTexture, TRANSFORM_TEX(panB, _NoiseTexture));
				float4 _t_var = tex2D(_t, TRANSFORM_TEX(seaUV, _t));
				float4 _bright_var = tex2D(_bright, TRANSFORM_TEX(seaUV, _bright));

				float g = noise2.b * _bright_var.r * 5.0;
				float g4 = g * g; g4 = g4 * g4;
				float spec = g * g4;                 // specular colour (grey)
				float oneMinusSpec = -g * g4 + 1.0;
				float3 specularColor = float3(spec, spec, spec);
				specularPBL *= (dot(specularColor, specularColor) != 0.0) ? 1.0 : 0.0;
				float3 directSpecular = specularPBL * _LightColor0.rgb;
				float fresnel = oneMinusSpec * Pow5(1.0 - LdotH) + spec;
				directSpecular = fresnel * directSpecular;

				float specMono = max(spec, max(spec, spec));
				float oneMinusSM = 1.0 - specMono;
				float3 diffuseColor = oneMinusSM * _t_var.rgb;
				float k = 1.0 - oneMinusSM; k = 1.0 - k;
				diffuseColor = k * diffuseColor;

				float fd90m1 = (LdotH * (LdotH + LdotH)) * 0.5 - 0.5;
				float viewScatter = fd90m1 * Pow5(1.0 - aNdotV) + 1.0;
				float lightScatter = fd90m1 * Pow5(1.0 - NdotL) + 1.0;
				float diffTerm = NdotL * (viewScatter * lightScatter);
				float3 ambient = _AmbientLight.rgb * _AmbientIntensity;
				float3 col = (diffTerm * _LightColor0.rgb + ambient) * diffuseColor + directSpecular;
				return float4(ambient * spec + col, 1.0);
			}
			ENDCG
		}
	}
	Fallback "Diffuse"
	//CustomEditor "ShaderForgeMaterialInspector"
}
