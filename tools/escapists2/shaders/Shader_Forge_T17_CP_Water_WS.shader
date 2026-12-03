// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Only the FORWARD (ForwardBase) pass has programs in the dump; DEFERRED was not
// dumped and is left out.
// Bytecode notes: Shader Forge PBL (GGX a = 0.25, Disney diffuse) from the main
// directional light. Diffuse = _MainTex on mesh uv; specular colour =
// (bright.r * noise.b * 5)^5 (grey) from world-space (posWorld.xy *
// _WorldUVMultiplier) panning noise, also added as emission.
// SHADOWS_SCREEN only multiplies _LightColor0 by the screen shadow map (shadows
// are off in the port); VERTEXLIGHT_ON produces the same code. Neither is declared.
Shader "Shader Forge/T17_CP_Water_WS" {
	Properties {
		_MainTex ("MainTex", 2D) = "white" {}
		_bright ("bright", 2D) = "white" {}
		_NoiseTexture ("NoiseTexture", 2D) = "white" {}
		_AmbientIntensity ("AmbientIntensity", Float) = 1
		_WorldUVMultiplier ("World UV Multiplier", Float) = 0.07
		_AmbientLight ("Ambient Light", Vector) = (1,1,1,0)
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
			uniform sampler2D _MainTex; uniform float4 _MainTex_ST;
			uniform sampler2D _bright; uniform float4 _bright_ST;
			uniform sampler2D _NoiseTexture; uniform float4 _NoiseTexture_ST;
			uniform float _AmbientIntensity;
			uniform float _WorldUVMultiplier;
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

				float4 T = _TimeEditor + _Time;
				float3 tt = float3(T.x, T.x, T.y) * float3(0.125, 0.25, 0.0125);
				float4 noise1 = tex2D(_NoiseTexture, TRANSFORM_TEX(((i.posWorld.xy * _WorldUVMultiplier + tt.xy)), _NoiseTexture));
				float2 wuv = i.posWorld.xy * _WorldUVMultiplier;
				float2 brightUV = noise1.g * 0.1 + wuv;
				float4 noise2 = tex2D(_NoiseTexture, TRANSFORM_TEX(((wuv * 2.0 + tt.z)), _NoiseTexture));
				float4 _bright_var = tex2D(_bright, TRANSFORM_TEX(brightUV, _bright));

				float g = _bright_var.r * noise2.b * 5.0;
				float g4 = g * g; g4 = g4 * g4;
				float spec = g * g4;                 // specular colour (grey)
				float3 specularColor = float3(spec, spec, spec);
				specularPBL *= (dot(specularColor, specularColor) != 0.0) ? 1.0 : 0.0;
				float3 directSpecular = specularPBL * _LightColor0.rgb;
				float oneMinusSpec = -g * g4 + 1.0;
				float fresnel = oneMinusSpec * Pow5(1.0 - LdotH) + spec;
				directSpecular = fresnel * directSpecular;

				float fd90m1 = (LdotH * (LdotH + LdotH)) * 0.5 - 0.5;
				float viewScatter = fd90m1 * Pow5(1.0 - aNdotV) + 1.0;
				float lightScatter = fd90m1 * Pow5(1.0 - NdotL) + 1.0;
				float diffTerm = NdotL * (viewScatter * lightScatter);
				float3 diffuseLight = diffTerm * _LightColor0.rgb + _AmbientIntensity * _AmbientLight.rgb;

				float specMono = max(spec, max(spec, spec));
				float oneMinusSM = 1.0 - specMono;
				float4 _MainTex_var = tex2D(_MainTex, TRANSFORM_TEX(i.uv0, _MainTex));
				float3 diffuseColor = oneMinusSM * _MainTex_var.rgb;
				float k = 1.0 - oneMinusSM; k = 1.0 - k;
				diffuseColor = k * diffuseColor;

				float3 col = diffuseLight * diffuseColor + directSpecular;
				return float4(g * g4 + col, 1.0);
			}
			ENDCG
		}
	}
	Fallback "Diffuse"
	//CustomEditor "ShaderForgeMaterialInspector"
}
