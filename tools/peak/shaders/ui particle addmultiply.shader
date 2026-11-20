// "UI Extensions/Particles/~Additive-Multiply", translated from PEAK's D3D11 programs (built-in pipeline UI particle shader) for
// URP / WebGL 2. rgb = 2 * tint * texture * colour, alpha = 2 * tint.a * colour.a * (1 - texture.a).
// SOFTPARTICLES_ON fades by the camera depth texture (URP's SampleSceneDepth); URP never sets that
// built-in keyword, so the soft variant is only used if something enables it. UNITY_UI_ALPHACLIP
// changes nothing in the original programs, so it is not compiled as a keyword here.
Shader "UI Extensions/Particles/~Additive-Multiply" {
	Properties {
		_TintColor ("Tint Color", Vector) = (0.5,0.5,0.5,0.5)
		_MainTex ("Particle Texture", 2D) = "white" {}
		_InvFade ("Soft Particles Factor", Range(0.01, 3)) = 1
		_StencilComp ("Stencil Comparison", Float) = 8
		_Stencil ("Stencil ID", Float) = 0
		_StencilOp ("Stencil Operation", Float) = 0
		_StencilWriteMask ("Stencil Write Mask", Float) = 255
		_StencilReadMask ("Stencil Read Mask", Float) = 255
		_ColorMask ("Color Mask", Float) = 15
		[Toggle(UNITY_UI_ALPHACLIP)] _UseUIAlphaClip ("Use Alpha Clip", Float) = 0
	}
	SubShader {
		Tags { "Queue"="Transparent" "IgnoreProjector"="True" "RenderType"="Transparent" "PreviewType"="Plane" "CanUseSpriteAtlas"="True" }
		LOD 0

		Pass {
			Stencil {
				Ref [_Stencil]
				Comp [_StencilComp]
				Pass [_StencilOp]
				ReadMask [_StencilReadMask]
				WriteMask [_StencilWriteMask]
			}
			Blend One OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest [unity_GUIZTestMode]
			Cull Off
			ColorMask RGB

			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ SOFTPARTICLES_ON
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
			#if defined(SOFTPARTICLES_ON)
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
			#endif

			float4 _TintColor;
			float4 _MainTex_ST;
			float _InvFade;
			TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);

			struct Attributes {
				float3 positionOS : POSITION;
				float4 color : COLOR;
				float2 uv : TEXCOORD0;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float4 color : COLOR;
				float2 uv : TEXCOORD0;
			#if defined(SOFTPARTICLES_ON)
				float4 projPos : TEXCOORD1; // xyw = screen pos, z = eye depth
			#endif
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				float3 positionWS = TransformObjectToWorld(v.positionOS);
				o.positionCS = TransformWorldToHClip(positionWS);
			#if defined(SOFTPARTICLES_ON)
				o.projPos = ComputeScreenPos(o.positionCS);
				o.projPos.z = -TransformWorldToView(positionWS).z;
			#endif
				o.color = v.color;
				o.uv = TRANSFORM_TEX(v.uv, _MainTex);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				float4 col = i.color;
			#if defined(SOFTPARTICLES_ON)
				float sceneZ = LinearEyeDepth(SampleSceneDepth(i.projPos.xy / i.projPos.w), _ZBufferParams);
				float fade = saturate(_InvFade * (sceneZ - i.projPos.z));
				col *= fade;
			#endif
				float4 tex = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, i.uv);
				float3 rgb = 2.0 * (tex.rgb * _TintColor.rgb * col.rgb);
				float a = 2.0 * _TintColor.a * col.a * (1.0 - tex.a);
				return half4(rgb, a);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
