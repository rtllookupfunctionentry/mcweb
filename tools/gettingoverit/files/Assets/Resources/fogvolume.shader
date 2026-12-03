// MC-Web: the game's clouds (Fog Volume 3 boxes: Stratus, Cumulus and
// SpaceCloud). AssetRipper exports only a placeholder, and the original is a
// 7000-variant shader, so this is a smaller one that reads the same material
// values FogVolume.cs sets: it marches the ray through the box, takes density
// from the game's 3D noise (coverage, contrast, detail, drift, height bands),
// shades each step by one shadow sample towards the sun, and tone-maps with
// the volume's exposure, gamma and offset. FogVolumeRenderer draws it into a
// low-resolution target that Hidden/Fog Volume/Surrogate puts on screen.
Shader "Hidden/FogVolume" {
	Properties {
		[HideInInspector] _SrcBlend ("__src", Float) = 1
		_NoiseVolume ("_NoiseVolume", 3D) = "white" {}
		_NoiseVolume2 ("_NoiseVolume2", 3D) = "white" {}
		_Gradient ("_Gradient", 2D) = "white" {}
		CoverageTex ("CoverageTex", 2D) = "grey" {}
	}
	SubShader {
		Tags { "Queue"="Transparent" "IgnoreProjector"="True" "RenderType"="None" }
		Pass {
			Cull Front
			ZWrite Off
			ZTest [_ztest]
			Blend [_SrcBlend] OneMinusSrcAlpha, One OneMinusSrcAlpha
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#include "UnityCG.cginc"

			#define MAX_STEPS 48

			sampler3D _NoiseVolume;
			float4 _Color, _FogColor, _AmbientColor, _LightColor, LightExtinctionColor, _InscatteringColor;
			float4 L, Speed, Stretch, _BoxMin, _BoxMax, _VerticalGradientParams, _AmbientHeightAbsorption;
			float _SrcBlend, Exposure, Offset, Gamma, _Visibility, Coverage, NoiseDensity, gain, threshold;
			float BaseTiling, DetailTiling, _3DNoiseScale, _BaseRelativeSpeed, _DetailRelativeSpeed, _NoiseDetailRange;
			float STEP_COUNT, DirectLightingShadowDensity, _LightExposure, ShadowBrightness, _InscatteringIntensity, _PushAlpha;

			struct v2f {
				float4 pos : SV_POSITION;
				float3 local : TEXCOORD0;
				float4 screen : TEXCOORD1;
			};

			v2f vert(appdata_base v) {
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.local = v.vertex.xyz;
				o.screen = ComputeScreenPos(o.pos);
				return o;
			}

			// smoothstep that also takes a zero-width band (a step).
			float Band(float a, float b, float x) {
				return abs(b - a) < 1e-4 ? step(a, x) : smoothstep(a, b, x);
			}

			float Density(float3 p, float3 drift, bool detail) {
				float scale = _3DNoiseScale * BaseTiling;
				float3 uvw = p * Stretch.xyz * scale + drift * _BaseRelativeSpeed;
				float n = tex3Dlod(_NoiseVolume, float4(uvw, 0)).r;
				if (detail) {
					float d = tex3Dlod(_NoiseVolume, float4(uvw * DetailTiling + drift * _DetailRelativeSpeed, 0)).r;
					n = lerp(n, n * d * 2, saturate(_NoiseDetailRange * 5));
				}
				float cover = saturate(1 - Coverage / 3);
				float density = saturate((n - cover) * max(threshold + 5, 1)) * gain;
				// Height bands (FogVolume's vertical gradient) and soft box sides.
				float3 size = _BoxMax.xyz - _BoxMin.xyz;
				float3 f = (p - _BoxMin.xyz) / size;
				density *= Band(_VerticalGradientParams.z, _VerticalGradientParams.w, f.y) * Band(_VerticalGradientParams.x, _VerticalGradientParams.y, f.y);
				float2 side = min(f.xz, 1 - f.xz) * size.xz / max(min(size.x, size.z) * 0.15, 1);
				return density * saturate(min(side.x, side.y));
			}

			float4 frag(v2f i) : SV_Target {
				float3 camera = mul(unity_WorldToObject, float4(_WorldSpaceCameraPos, 1)).xyz;
				float3 dir = normalize(i.local - camera);
				float3 inv = 1 / (dir + (dir == 0) * 1e-6);
				float3 ta = (_BoxMin.xyz - camera) * inv, tb = (_BoxMax.xyz - camera) * inv;
				float3 tmin = min(ta, tb), tmax = max(ta, tb);
				float tNear = max(max(max(tmin.x, tmin.y), tmin.z), 0);
				float tFar = min(min(tmax.x, tmax.y), tmax.z);
				if (tFar <= tNear) return 0;

				int steps = (int)clamp(STEP_COUNT, 4, MAX_STEPS);
				float dt = (tFar - tNear) / steps;
				// Start each pixel a little into its first step so the steps don't show as bands.
				float2 pixel = i.screen.xy / i.screen.w * _ScreenParams.xy;
				float t = tNear + dt * frac(52.9829189 * frac(dot(pixel, float2(0.06711056, 0.00583715))));

				float3 sun = normalize(mul((float3x3)unity_WorldToObject, L.xyz));
				float3 drift = Speed.xyz * _Time.y * 0.1;
				float sigma = NoiseDensity / max(_Visibility, 0.01);
				float shadowStep = (_BoxMax.y - _BoxMin.y) * 0.15;
				float facing = pow(saturate(dot(dir, sun)), 8);
				float3 lightColor = _LightColor.rgb * _LightExposure * (1 + facing * _InscatteringIntensity * 0.04);

				float transmittance = 1;
				float3 color = 0;
				[loop]
				for (int s = 0; s < MAX_STEPS; s++) {
					if (s >= steps || transmittance < 0.02) break;
					float3 p = camera + dir * t;
					float density = Density(p, drift, true);
					if (density > 0.001) {
						float shadow = Density(p + sun * shadowStep, drift, false);
						float lit = exp(-shadow * sigma * shadowStep * DirectLightingShadowDensity);
						float h = saturate((p.y - _BoxMin.y) / (_BoxMax.y - _BoxMin.y));
						float3 ambient = _AmbientColor.rgb * lerp(_AmbientHeightAbsorption.x, _AmbientHeightAbsorption.y, h) * ShadowBrightness;
						float3 shade = lerp(_FogColor.rgb * ambient, lightColor * lerp(LightExtinctionColor.rgb, 1, lit), lit);
						float absorbed = 1 - exp(-density * sigma * dt);
						color += transmittance * absorbed * _Color.rgb * (shade + ambient);
						transmittance *= 1 - absorbed;
					}
					t += dt;
				}

				float alpha = saturate((1 - transmittance) * _PushAlpha);
				if (alpha <= 0.001) return 0;
				float3 c = color / max(1 - transmittance, 1e-4);
				c = 1 - exp(-c * Exposure);
				c = saturate(pow(c, max(Gamma, 0.01)) + Offset);
				// _SrcBlend One (1) wants premultiplied colour, SrcAlpha (5) straight.
				return float4(_SrcBlend < 1.5 ? c * alpha : c, alpha);
			}
			ENDCG
		}
	}
	Fallback Off
}
