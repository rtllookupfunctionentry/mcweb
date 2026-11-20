// PEAK "Decal" (Shader Graph Unlit, transparent; a mesh volume drawn from the
// inside with ZTest Always, not a URP decal projector), translated from the
// game's D3D11 programs for WebGL 2. The scene point behind each pixel is
// rebuilt from the depth texture; a triplanar texture there, a flicker and
// the distance from the object's centre give the colour and alpha. The
// original rebuilds the position with D3D's inverse camera matrices; this
// uses URP's ComputeWorldSpacePosition for the same point. _FlipInner has no
// keyword in the shipped programs (it changes nothing), so only _FLIP1_ON
// is compiled.
Shader "Decal" {
	Properties {
		_Opacity ("Opacity", Range(0, 1)) = 1
		_TriplanarScale ("Triplanar Scale", Float) = 1
		[HDR] _BaseColor ("BaseColor", Vector) = (0,0,0,1)
		_Inner ("Inner", Range(0, 1)) = 0
		[Toggle( _FLIPINNER_ON )] _FlipInner ("FlipInner", Float) = 0
		[RemapSliders] _AlphaRemap ("AlphaRemap", Vector) = (0,1,0,0)
		[SingleLineTexture] _Texture1 ("Texture 1", 2D) = "white" {}
		[Toggle( _FLIP1_ON )] _Flip1 ("Flip1", Float) = 0
		[RemapSliders] _Remap1 ("Remap 1", Vector) = (0,1,0,0)
		[HDR] _Color1 ("Color 1", Vector) = (1,1,1,0)
		_Shape1 ("Shape1", Float) = 0
		_Pow ("Pow", Float) = 1
		_DistanceMult ("DistanceMult", Vector) = (1,1,1,0)
		_FlickerSpeed ("FlickerSpeed", Float) = 0
		[RemapSliders] _FlickerRemap ("FlickerRemap", Vector) = (0,1,0,0)
		[RemapSliders] _FlickerRange ("FlickerRange", Vector) = (1,1,0,0)
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _BaseColor;
			float4 _Color1;
			float3 _DistanceMult;
			float2 _Remap1;
			float2 _FlickerRange;
			float2 _FlickerRemap;
			float2 _AlphaRemap;
			float _TriplanarScale;
			float _FlickerSpeed;
			float _Inner;
			float _Shape1;
			float _Pow;
			float _Opacity;
		CBUFFER_END

		TEXTURE2D(_Texture1); SAMPLER(sampler_Texture1);
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite Off
			ZTest Always
			Cull Front

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma shader_feature_local _ _FLIP1_ON

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS   : NORMAL;
				float4 tangentOS  : TANGENT;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS   : TEXCOORD1;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				// The opaque scene point behind this pixel.
				float2 screenUV = GetNormalizedScreenSpaceUV(i.positionCS);
				float3 P = ComputeWorldSpacePosition(screenUV, SampleSceneDepth(screenUV), UNITY_MATRIX_I_VP);

				// Triplanar uv from the scene's surface normal (derivatives of P).
				float3 c = normalize(cross(ddy(P), ddx(P)));
				float wSide = (abs(c.x) >= abs(c.z)) ? 1.0 : 0.0;
				float wTop = (abs(c.y) >= 0.7) ? 1.0 : 0.0;
				float2 uv = lerp(P.xy * _TriplanarScale, P.zy * _TriplanarScale, wSide);
				uv = lerp(uv, P.xz * _TriplanarScale, wTop);
				float tex = SAMPLE_TEXTURE2D(_Texture1, sampler_Texture1, uv).r;
			#if defined(_FLIP1_ON)
				tex = 1.0 - tex;
			#endif
				float m1 = PeakE_SS(saturate((tex - _Remap1.x) / (_Remap1.y - _Remap1.x)));

				// Flicker: the same texture read at (time * speed, time * speed).
				float flick = SAMPLE_TEXTURE2D(_Texture1, sampler_Texture1, (_TimeParameters.x * _FlickerSpeed).xx).r;
				flick = PeakE_SS(saturate((flick - _FlickerRemap.x) / (_FlickerRemap.y - _FlickerRemap.x)));
				float s = lerp(_FlickerRange.x, _FlickerRange.y, flick) * m1;

				// Falloff from the object's centre (half the object's x scale).
				float dist = length((P - UNITY_MATRIX_M._m03_m13_m23) * _DistanceMult) + s * _Shape1;
				float halfSize = length(UNITY_MATRIX_M[0].xyz) * 0.5;
				float fall = saturate((dist - _Inner * halfSize) / (halfSize - halfSize * _Inner));
				fall = pow(1.0 - PeakE_SS(fall), _Pow);

				float4 col = lerp(_BaseColor, _Color1, s * _Color1.a);
				float a = PeakE_SS(saturate((col.a * fall - _AlphaRemap.x) / (_AlphaRemap.y - _AlphaRemap.x))) * _Opacity;
				return float4(col.rgb, a);
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode"="ShadowCaster" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Front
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
			Cull Front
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
			Cull Front

			HLSLPROGRAM
			#pragma vertex PeakE_DepthVert
			#pragma fragment PeakE_DepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
