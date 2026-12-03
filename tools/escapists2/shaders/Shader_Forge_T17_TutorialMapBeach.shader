// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Only the FORWARD (ForwardBase) pass has programs in the dump; DEFERRED and
// FORWARD_DELTA were not dumped and are left out.
// Bytecode notes: sea (world-space uv, noise warped) blended to land by the
// red channel of the mask texture, white wake foam on top, then Shader Forge PBL
// (GGX a = 0.25, Disney diffuse) from the main directional light with a grey
// specular colour (fake reflection); emission = that specular colour.
// SHADOWS_SCREEN only multiplies _LightColor0 by the screen shadow map (shadows
// are off in the port); VERTEXLIGHT_ON produces the same code. Neither is declared.
Shader "Shader Forge/T17_TutorialMapBeach" {
	Properties {
		_AmbienLight ("AmbienLight", Vector) = (1,1,1,0)
		_sea ("sea", 2D) = "white" {}
		_NoiseTexture ("NoiseTexture", 2D) = "white" {}
		_WorldUVMultiplier ("World UV Multiplier", Float) = 0.07
		_land ("land", 2D) = "white" {}
		_blueWakeEdgegreenWakeAlpharedSandWaterSeperation ("blueWakeEdge greenWakeAlpha redSandWaterSeperation", 2D) = "white" {}
		_redWakeTexPanninggreenFakeWaterReflection ("redWakeTexPanning greenFakeWaterReflection", 2D) = "white" {}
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
			uniform float4 _AmbienLight;
			uniform sampler2D _sea; uniform float4 _sea_ST;
			uniform sampler2D _NoiseTexture; uniform float4 _NoiseTexture_ST;
			uniform float _WorldUVMultiplier;
			uniform sampler2D _land; uniform float4 _land_ST;
			uniform sampler2D _blueWakeEdgegreenWakeAlpharedSandWaterSeperation; uniform float4 _blueWakeEdgegreenWakeAlpharedSandWaterSeperation_ST;
			uniform sampler2D _redWakeTexPanninggreenFakeWaterReflection; uniform float4 _redWakeTexPanninggreenFakeWaterReflection_ST;
			#define _MaskTex _blueWakeEdgegreenWakeAlpharedSandWaterSeperation
			#define _MaskTex_ST _blueWakeEdgegreenWakeAlpharedSandWaterSeperation_ST
			#define _WakeTex _redWakeTexPanninggreenFakeWaterReflection
			#define _WakeTex_ST _redWakeTexPanninggreenFakeWaterReflection_ST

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
				float4 T = _TimeEditor + _Time;

				// wobbling wake uv (mesh uv), clamped to 0..0.9
				float4 noiseA = tex2D(_NoiseTexture, TRANSFORM_TEX(((T.x * float2(0.5, 0.001) + i.uv0)), _NoiseTexture));
				float wob = sin(T.x * 10.0) * noiseA.g;
				float2 wakeUV = min(max(wob * 0.2 + i.uv0, 0.0), 0.9);
				float2 panZW = T.yy * float2(0.048, 0.055) + wakeUV.x;

				// world-space sea uv
				float4 noiseB = tex2D(_NoiseTexture, TRANSFORM_TEX(((i.posWorld.xy * _WorldUVMultiplier + T.x * float2(0.5, 0.25))), _NoiseTexture));
				float2 wuv = i.posWorld.xy * _WorldUVMultiplier;
				float2 seaUV = noiseB.g * 0.25 + wuv;
				float4 noiseC = tex2D(_NoiseTexture, TRANSFORM_TEX(((wuv * 2.0 + T.y * 0.0125)), _NoiseTexture));

				float2 wakePanA = float2(panZW.y + seaUV.x, wakeUV.y);
				float2 wakePanB = float2(seaUV.x * 2.0 + panZW.x, wakeUV.y);
				float4 wakeA = tex2D(_WakeTex, (wakePanA * _WakeTex_ST.xy) * float2(0.4, 0.3) + _WakeTex_ST.zw);
				float4 maskW = tex2D(_MaskTex, TRANSFORM_TEX(wakeUV, _MaskTex));
				float4 wakeB = tex2D(_WakeTex, (wakePanB * _WakeTex_ST.xy) * 0.3 + _WakeTex_ST.zw);
				float wakePan = wakeA.r + wakeB.r;
				float wakeBoost = wakeA.b + 0.5;
				float4 _sea_var = tex2D(_sea, TRANSFORM_TEX(seaUV, _sea));
				float4 maskS = tex2D(_MaskTex, TRANSFORM_TEX(seaUV, _MaskTex));
				float notSep = 1.0 - maskS.r;
				float maskWr = saturate(maskW.r);
				float maskWb = saturate(maskW.b);
				float wake = notSep * maskW.g;
				wake = wake * maskWr;
				wake = wake * wakePan;
				wake = notSep * wake;
				wake = wakeBoost * wake;
				float landLerp = wake * (wake * wake) + (1.0 - maskWr);
				float4 _land_var = tex2D(_land, TRANSFORM_TEX(i.uv0, _land));
				float3 base = landLerp * (_land_var.rgb - _sea_var.rgb) + _sea_var.rgb;
				float3 diffuseColor = wake * (1.0 - base) + base;

				// fake reflection = specular colour
				float4 refl = tex2D(_WakeTex, (i.uv0 * _WakeTex_ST.xy) * 2.0 + _WakeTex_ST.zw);
				float g = refl.g * noiseC.b;
				g = g * 5.0;
				g = maskWb * g;
				float g4 = g * g; g4 = g4 * g4;
				g = g * g4;
				float4 maskC = tex2D(_MaskTex, TRANSFORM_TEX(((i.uv0 + float2(-0.1, 0.0))), _MaskTex));
				float spec = g * maskC.r;
				float specMono = max(spec, max(spec, spec));
				float oneMinusSM = 1.0 - specMono;
				diffuseColor = diffuseColor * oneMinusSM;
				float k = 1.0 - oneMinusSM; k = 1.0 - k;
				diffuseColor = diffuseColor * k;

				// lighting
				float3 lightDir = normalize(_WorldSpaceLightPos0.xyz);
				float3 viewVec = _WorldSpaceCameraPos.xyz - i.posWorld.xyz;
				float viewRsq = rsqrt(dot(viewVec, viewVec));
				float3 halfDir = normalize(viewVec * viewRsq + lightDir);
				float3 viewDir = viewRsq * viewVec;
				float LdotH = saturate(dot(lightDir, halfDir));
				float fd90m1 = (LdotH * (LdotH + LdotH)) * 0.5 - 0.5;
				float3 normalDir = normalize(i.normalDir);
				float NdotV = dot(normalDir, viewDir);
				float aNdotV = abs(NdotV);
				float viewScatter = fd90m1 * Pow5(1.0 - aNdotV) + 1.0;
				float NdotH = saturate(dot(normalDir, halfDir));
				float d = NdotH * NdotH * -0.9375 + 1.0;
				d = d * d + 1e-07;
				float normTerm = 0.019894367 / d;
				float NdotL = max(dot(normalDir, lightDir), 0.0);
				float lightScatter = fd90m1 * Pow5(1.0 - NdotL) + 1.0;
				float diffTerm = NdotL * (viewScatter * lightScatter);
				float NdotLc = min(NdotL, 1.0);
				float3 diffuseLight = diffTerm * _LightColor0.rgb + _AmbienLight.rgb;
				float fresnel = (-maskC.r * g + 1.0) * Pow5(1.0 - LdotH) + spec;
				float specMask = (dot(float3(spec, spec, spec), float3(spec, spec, spec)) != 0.0) ? 1.0 : 0.0;
				float visTerm = 0.5 / (NdotLc * (aNdotV * 0.75 + 0.25) + (NdotLc * 0.75 + 0.25) * aNdotV + 0.00001);
				float specularPBL = sqrt(max(normTerm * visTerm * 3.1415927, 0.0001)) * NdotLc;
				float3 directSpecular = fresnel * ((specMask * specularPBL) * _LightColor0.rgb);

				float3 col = diffuseLight * diffuseColor + directSpecular;
				return float4(maskC.r * g + col, 1.0);
			}
			ENDCG
		}
	}
	Fallback "Diffuse"
	//CustomEditor "ShaderForgeMaterialInspector"
}
