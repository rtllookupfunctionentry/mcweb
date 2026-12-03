// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Deferred-style 2D area light volume: reconstructs the world position from _CameraDepthTexture,
// takes the falloff from _LightTextureB0 (only between the light's z and z + _CustomLightParams.z),
// can be masked by _OcclusionTexture (_OccludeLight 1 = discard where occlusion is 0, 2 = where it is 1),
// lights the G-buffer with the Unity 5.5 BRDF1 (gamma space) using a fixed light direction (0,0,-1)
// and a fixed normal, and writes 1 - colour into a multiply (DstColor Zero) blend.
Shader "T17_CustomLights/2DArea" {
	Properties {
	}
	SubShader {
		Tags { "Queue"="Transparent-1" }

		Pass {
			Tags { "Queue"="Transparent-1" }
			Blend DstColor Zero
			ZWrite Off
			ZTest Always
			Cull Front

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#include "UnityCG.cginc"

			sampler2D_float _CameraDepthTexture;
			sampler2D_float _LightTextureB0;
			sampler2D _OcclusionTexture;
			sampler2D _CameraGBufferTexture0;
			sampler2D _CameraGBufferTexture1;
			float4 _CustomLightColor;
			float4 _CustomLightParams;
			float _OccludeLight;
			float _OcclusionTextureOffsetX;
			float _OcclusionTextureOffsetY;

			struct appdata {
				float4 vertex : POSITION;
			};

			struct v2f {
				float4 pos : SV_POSITION;
				float4 uv : TEXCOORD0;
				float3 ray : TEXCOORD1;
			};

			v2f vert (appdata v)
			{
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.uv = ComputeScreenPos(o.pos);
				o.ray = mul(UNITY_MATRIX_MV, v.vertex).xyz * float3(-1.0, -1.0, 1.0);
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				float3 ray = i.ray * (_ProjectionParams.z / i.ray.z);
				float2 uv = i.uv.xy / i.uv.w;
				float depth = 1.0 / (_ZBufferParams.x * tex2D(_CameraDepthTexture, uv).x + _ZBufferParams.y);
				float3 vpos = ray * depth;
				float3 wpos = mul(unity_CameraToWorld, float4(vpos, 1.0)).xyz;

				float3 lightPos = unity_ObjectToWorld._m03_m13_m23;
				float atten = 0.0;
				if ((wpos.z < _CustomLightParams.z + lightPos.z) && (lightPos.z < wpos.z))
				{
					float2 tolight = wpos.xy - lightPos.xy;
					float att = dot(tolight, tolight) * _CustomLightParams.y + _CustomLightParams.w;
					atten = tex2D(_LightTextureB0, att.rr).x;
				}

				if (_OccludeLight != 0.0)
				{
					float occ = tex2D(_OcclusionTexture, uv + float2(_OcclusionTextureOffsetX, _OcclusionTextureOffsetY)).x;
					if ((_OccludeLight == 1.0 && occ == 0.0) || (_OccludeLight == 2.0 && occ == 1.0))
						discard;
				}

				float4 gbuffer0 = tex2D(_CameraGBufferTexture0, uv);
				float4 gbuffer1 = tex2D(_CameraGBufferTexture1, uv);
				float3 diffColor = gbuffer0.rgb;
				float3 specColor = gbuffer1.rgb;
				float perceptualRoughness = 1.0 - gbuffer1.a;
				float3 lightColor = atten * _CustomLightColor.rgb;

				float3 eyeVec = normalize(wpos - _WorldSpaceCameraPos);
				float3 viewDir = -eyeVec;
				const float3 lightDir = float3(0.0, 0.0, -1.0);
				const float3 normal = float3(-0.57735, -0.57735, -0.57735);

				float3 halfDir = lightDir + viewDir;
				halfDir = halfDir * rsqrt(max(0.001, dot(halfDir, halfDir)));

				float nv = abs(dot(normal, viewDir));
				const float nl = 0.57735;
				float nh = saturate(dot(normal, halfDir));
				float lh = saturate(dot(lightDir, halfDir));

				// DisneyDiffuse(nv, nl, lh, perceptualRoughness) * nl ; Pow5(1 - nl) = 0.013487
				float fd90m1 = 2.0 * lh * lh * perceptualRoughness - 0.5;
				float lightScatter = fd90m1 * 0.013487 + 1.0;
				float oneMinusNv = 1.0 - nv;
				float viewScatter = fd90m1 * (oneMinusNv * oneMinusNv * oneMinusNv * oneMinusNv * oneMinusNv) + 1.0;
				float diffuseTerm = viewScatter * lightScatter * nl;

				// SmithJointGGXVisibilityTerm (approximation) and GGXTerm
				float roughness = perceptualRoughness * perceptualRoughness;
				float lambdaV = nl * (nv * (1.0 - roughness) + roughness);
				float lambdaL = nv * (nl * (1.0 - roughness) + roughness);
				float V = 0.5 / (lambdaV + lambdaL + 1e-5);
				float a2 = roughness * roughness;
				float dd = (nh * a2 - nh) * nh + 1.0;
				float D = UNITY_INV_PI * a2 / (dd * dd + 1e-7);
				float specularTerm = V * D * UNITY_PI;
				specularTerm = sqrt(max(1e-4, specularTerm));   // gamma colour space
				specularTerm = specularTerm * nl;
				specularTerm *= (dot(specColor, specColor) != 0.0) ? 1.0 : 0.0;

				float oneMinusLh = 1.0 - lh;
				float fresnelT = oneMinusLh * oneMinusLh * oneMinusLh * oneMinusLh * oneMinusLh;
				float3 fresnel = (1.0 - specColor) * fresnelT + specColor;

				float3 color = diffColor * (lightColor * diffuseTerm) + (lightColor * specularTerm) * fresnel;
				return float4(1.0, 1.0, 1.0, 1.0) - float4(color, 1.0);
			}
			ENDCG
		}
	}
}
