// PEAK "Shockwave" (Shader Graph Unlit, transparent, alpha clip), translated
// from the game's D3D11 programs for WebGL 2. Refracts the opaque scene
// (needs URP's Opaque Texture) along the view-space normal, more at the
// fresnel edge; fades in over the first 5 units from the near plane. Vertex
// colour .r scales the alpha. The clip at 0.01 was compiled into every
// shipped variant, so it is always on here.
Shader "Shockwave" {
	Properties {
		_Alpha ("Alpha", Range(0, 1)) = 1
		_Zoom_Flat ("Zoom_Flat", Float) = 0
		_Zoom_Fresnel ("Zoom_Fresnel", Float) = 0
		_BiasScalePower_Fresnel ("BiasScalePower_Fresnel", Vector) = (0,1,5,0)
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" "AlwaysRenderMotionVectors"="False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"

		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareOpaqueTexture.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float3 _BiasScalePower_Fresnel;
			float _Zoom_Flat;
			float _Zoom_Fresnel;
			float _Alpha;
		CBUFFER_END

		// Alpha: fade in from the near plane by the vertex's eye depth.
		float ShockwaveAlpha(float eyeDepth, float4 color) {
			return saturate((eyeDepth - _ProjectionParams.y) * 0.2) * _Alpha * color.r;
		}

		// Shader Graph's alpha clip at 0.01 (sharpened when alpha-to-coverage is on).
		void ShockwaveClip(float alpha) {
			float x = alpha - 0.01;
			float w = abs(ddx(alpha)) + abs(ddy(alpha));
			float sharp = saturate((x - w * 0.5) / max(w, 0.0001) + 1.0) - 0.0001;
			clip((_AlphaToMaskAvailable != 0.0) ? sharp : x);
		}

		struct ShockwaveDepthAttributes {
			float4 positionOS : POSITION;
			float3 normalOS   : NORMAL;
			float4 tangentOS  : TANGENT;
			float4 color      : COLOR;
		};

		struct ShockwaveDepthVaryings {
			float4 positionCS : SV_POSITION;
			float3 normalWS   : TEXCOORD0;
			float  eyeDepth   : TEXCOORD1;
			float4 color      : COLOR;
		};

		ShockwaveDepthVaryings ShockwaveDepthVert(ShockwaveDepthAttributes v) {
			ShockwaveDepthVaryings o;
			float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
			o.positionCS = TransformWorldToHClip(positionWS);
			o.normalWS = TransformObjectToWorldNormal(v.normalOS);
			o.eyeDepth = -TransformWorldToView(positionWS).z;
			o.color = v.color;
			return o;
		}

		ShockwaveDepthVaryings ShockwaveShadowVert(ShockwaveDepthAttributes v) {
			ShockwaveDepthVaryings o = ShockwaveDepthVert(v);
			float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
			float4 positionCS = PeakE_ShadowBiasedHClip(positionWS, o.normalWS);
		#if UNITY_REVERSED_Z
			positionCS.z = min(positionCS.z, UNITY_NEAR_CLIP_VALUE);
		#else
			positionCS.z = max(positionCS.z, UNITY_NEAR_CLIP_VALUE);
		#endif
			o.positionCS = positionCS;
			return o;
		}

		half4 ShockwaveZeroFrag(ShockwaveDepthVaryings i) : SV_Target {
			ShockwaveClip(ShockwaveAlpha(i.eyeDepth, i.color));
			return 0;
		}

		half4 ShockwaveDepthNormalsFrag(ShockwaveDepthVaryings i) : SV_Target {
			clip(ShockwaveAlpha(i.eyeDepth, i.color) - 0.01);
			return half4(normalize(i.normalWS), 0.0);
		}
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

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS   : NORMAL;
				float4 tangentOS  : TANGENT;
				float4 color      : COLOR;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS   : TEXCOORD1;
				float  eyeDepth   : TEXCOORD3;
				float4 color      : COLOR;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.eyeDepth = -TransformWorldToView(o.positionWS).z;
				o.color = v.color;
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				float alpha = ShockwaveAlpha(i.eyeDepth, i.color);
				ShockwaveClip(alpha);

				float3 N = normalize(i.normalWS);
				float3 viewDir = GetWorldSpaceNormalizeViewDir(i.positionWS);
				float fresnel = pow(1.0 - dot(N, viewDir), _BiasScalePower_Fresnel.z);
				fresnel = saturate(_BiasScalePower_Fresnel.y * fresnel + _BiasScalePower_Fresnel.x);
				float zoom = _Zoom_Fresnel * fresnel + _Zoom_Flat;
				float2 offset = TransformWorldToViewDir(N, false).xy * zoom;

				float2 uv = offset * alpha + GetNormalizedScreenSpaceUV(i.positionCS);
				return float4(SampleSceneColor(uv), alpha);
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
			#pragma vertex ShockwaveShadowVert
			#pragma fragment ShockwaveZeroFrag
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
			#pragma vertex ShockwaveDepthVert
			#pragma fragment ShockwaveZeroFrag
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
			#pragma vertex ShockwaveDepthVert
			#pragma fragment ShockwaveDepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
