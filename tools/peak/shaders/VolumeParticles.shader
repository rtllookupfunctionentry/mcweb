// PEAK "VolumeParticles" (Shader Graph Unlit, transparent), translated from
// the game's D3D11 programs for WebGL 2: drifting 3D-noise puffs shaded by
// the main light (with shadow) and the sky gradient, fogged with PEAK's sky
// fog (PeakParticlesE.hlsl).
Shader "VolumeParticles" {
	Properties {
		_WindDir ("Wind Dir", Vector) = (0,0,0,0)
		_Offset ("Offset", Float) = 0
		[RemapSliders] _Smoothstep ("Smoothstep", Vector) = (0,1,0,0)
		_DepthFadeDistance ("Depth Fade Distance", Float) = 2
		_scale ("scale", Float) = 1
		_3DNoise ("3D Noise", 3D) = "white" {}
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float3 _WindDir;
			float2 _Smoothstep;
			float _Offset;
			float _scale;
			float _DepthFadeDistance;
		CBUFFER_END

		TEXTURE3D(_3DNoise); SAMPLER(sampler_3DNoise);
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile_fragment _ _SHADOWS_SOFT

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS   : NORMAL;
				float4 tangentOS  : TANGENT;
				float4 color      : COLOR;
				float4 uv0        : TEXCOORD0;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS   : TEXCOORD1;
				float4 color      : COLOR;
				float4 uv0        : TEXCOORD3;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.color = v.color;
				o.uv0 = float4(v.uv0.xyz, 0);
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				float3 N = normalize(i.normalWS);
				float3 viewDir = GetWorldSpaceNormalizeViewDir(i.positionWS);
				float4 lv = PeakE_SampleLightVolume(i.positionWS + N * 2.0);
				PeakEFog fog = PeakE_Fog(i.positionWS, N, viewDir, lv, 0.0);

				// Two 3D noise lookups: at the drifting position, and offset towards the light.
				float3 p = _TimeParameters.x * _WindDir + i.positionWS;
				float n0 = SAMPLE_TEXTURE3D(_3DNoise, sampler_3DNoise, p * _scale * 0.01).r - _Smoothstep.x;
				float n1 = SAMPLE_TEXTURE3D(_3DNoise, sampler_3DNoise, (_MainLightPosition.xyz * _Offset + p) * _scale * 0.01).r;
				float3 dir = n1 * 0.1 + viewDir;

				float3 lightTint = PeakE_MainLightTint();
				float maxC = max(max(_MainLightColor.g, _MainLightColor.r), _MainLightColor.b);
				float atten = PeakE_MainLightAtten(i.positionWS);
				float forward = saturate(dot(-_MainLightPosition.xyz, dir));
				float3 glow = lightTint * (forward * forward) * maxC * atten;
				float shade = (dot(N, _MainLightPosition.xyz) * 0.5 + 0.5) * (n1 * ((atten - 1.0) * 0.5 + 1.0));
				float3 lit = saturate((shade * lightTint + glow + PeakE_SkyGradient(dir)) * 0.5) * i.color.rgb;
				float3 color = lerp(lit, fog.color, fog.amount);

				float alpha = PeakE_SS(saturate(n0 / (_Smoothstep.y - _Smoothstep.x)));
				float circle = min(min(length(i.uv0.xy - 0.5), 1.0) * 2.0, 1.0);
				alpha = alpha * max(1.0 - PeakE_SS(circle), 0.0) * i.color.a;
				alpha *= min(abs((PeakE_SceneEyeDepth(i.positionCS) - PeakE_FragEyeDepth(i.positionCS)) / _DepthFadeDistance), 1.0);
				return float4(color, alpha * PeakE_FogSphereAlpha(i.positionWS));
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode"="ShadowCaster" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex PeakE_ShadowVert
			#pragma fragment PeakE_ZeroFrag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode"="DepthOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex PeakE_DepthVert
			#pragma fragment PeakE_ZeroFrag
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex PeakE_DepthVert
			#pragma fragment PeakE_DepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
