// GD/UIScreenMesh: translated from PEAK's D3D11 programs (Amplify/Shader
// Graph Sprite Unlit, transparent). Screen-space streak / pull effect on a
// mesh: polar pull texture, vignette, stretch and a 2D simplex noise wobble.
// Both passes compile to the same program in the original.
// Not translated: the SKINNED_SPRITE variant (bone transforms come from a
// structured buffer, which WebGL 2 does not have).
Shader "GD/UIScreenMesh" {
	Properties {
		_MainTex ("MainTex", 2D) = "white" {}
		_PullTexture ("Pull Texture", 2D) = "white" {}
		[RemapSliders] _Vingnette ("Vingnette ", Vector) = (0,0,0,0)
		[RemapSliders] _PullSmoothstep ("Pull Smoothstep", Vector) = (0,0,0,0)
		_StreakAmount ("Streak Amount", Float) = 0
		_StretchAmount ("Stretch Amount", Float) = 0
		_StreakScale ("Streak Scale", Float) = 0
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" "ShaderGraphShader"="true" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float2 _Vingnette;
			float2 _PullSmoothstep;
			float _StreakScale;
			float _StreakAmount;
			float _StretchAmount;
		CBUFFER_END

		TEXTURE2D(_PullTexture); SAMPLER(sampler_PullTexture);
		TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);

		float4 _RendererColor; // SpriteRenderer color (URP 2D)

		struct Attributes {
			float3 positionOS : POSITION;
			float4 uv0 : TEXCOORD0;
			float4 color : COLOR;
			UNITY_VERTEX_INPUT_INSTANCE_ID
		};

		struct Varyings {
			float4 positionCS : SV_POSITION;
			float4 uv0 : TEXCOORD0;
			float4 color : TEXCOORD1;
			float3 positionWS : TEXCOORD2;
			float4 screenPos : TEXCOORD3;
			UNITY_VERTEX_OUTPUT_STEREO
		};

		Varyings vert(Attributes input) {
			Varyings output = (Varyings)0;
			UNITY_SETUP_INSTANCE_ID(input);
			UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
			float3 positionOS = input.positionOS;
			positionOS.xy *= unity_SpriteProps.xy; // sprite flip
			float3 positionWS = TransformObjectToWorld(positionOS);
			output.positionCS = TransformWorldToHClip(positionWS);
			output.positionWS = positionWS;
			output.uv0 = input.uv0;
			output.color = input.color * _RendererColor * unity_SpriteColor;
			output.screenPos = ComputeScreenPos(output.positionCS);
			return output;
		}

		// 2D simplex noise as the graph compiles it (mod 289 permutation)
		float3 Mod289(float3 x) { return x - floor(x * 0.003460) * 289.0; }
		float2 Mod289(float2 x) { return x - floor(x * 0.003460) * 289.0; }
		float3 Permute(float3 x) { return Mod289((x * 34.0 + 1.0) * x); }

		float Simplex2D(float2 v) {
			float2 i = floor(v + dot(v, 0.366025));
			float2 x0 = v - i + dot(i, 0.211325);
			float2 i1 = (x0.y < x0.x) ? float2(1.0, 0.0) : float2(0.0, 1.0);
			float4 x12 = x0.xyxy + float4(0.211325, 0.211325, -0.577350, -0.577350);
			x12.xy -= i1;
			i = Mod289(i);
			float3 p = Permute(Permute(i.y + float3(0.0, i1.y, 1.0)) + i.x + float3(0.0, i1.x, 1.0));
			float3 m = max(0.5 - float3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
			m = m * m;
			m = m * m;
			float3 x = 2.0 * frac(p * 0.024390) - 1.0;
			float3 h = abs(x) - 0.5;
			float3 ox = floor(x + 0.5);
			float3 a0 = x - ox;
			m *= 1.792843 - 0.853735 * (a0 * a0 + h * h);
			float3 g;
			g.x = a0.x * x0.x + h.x * x0.y;
			g.yz = a0.yz * x12.xz + h.yz * x12.yw;
			return dot(m, g);
		}

		half4 frag(Varyings input) : SV_Target {
			float2 screenUV = input.screenPos.xy / input.screenPos.w;

			// polar angle around the screen centre, turned by time
			float2 d = 0.5 - screenUV;
			float angle = atan2(d.x, d.y);
			float v = (angle * 0.318310 + 1.0) * 0.5 - 0.5;
			float s, c;
			sincos(_Time.y, s, c);
			float2 pullUV = (float2(v * (c + s), v * (c - s)) + 0.5) * _StreakScale;
			float pull = SAMPLE_TEXTURE2D(_PullTexture, sampler_PullTexture, pullUV).r;

			float2 centered = screenUV - 0.5;
			float box = max(abs(centered.x), abs(centered.y));
			float vignette = 1.0 - smoothstep(_Vingnette.x, _Vingnette.y, box);
			float pullMask = 1.0 - smoothstep(_PullSmoothstep.x, _PullSmoothstep.y, box);

			float streak = pull * centered.x * vignette;
			float2 stretch = pow(pullMask, 11.0) * centered;
			float2 uv = float2(streak * _StreakAmount, 0.0) + input.uv0.xy;
			uv = stretch * _StretchAmount + uv;

			float noise = (Simplex2D(_TimeParameters.x * 20.0 + screenUV) * 65.0 + 0.5) * 2.0 - 1.0;
			uv = (noise * _StretchAmount) * 0.02 + uv;

			return SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv) * input.color;
		}
		ENDHLSL

		Pass {
			Name "Sprite Unlit"
			Tags { "LightMode"="Universal2D" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			ENDHLSL
		}

		Pass {
			Name "Sprite Unlit Forward"
			Tags { "LightMode"="UniversalForward" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			ENDHLSL
		}
	}
	Fallback Off
}
