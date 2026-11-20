// PEAK "FireHaze" (Shader Graph Unlit, transparent), translated from the
// game's D3D11 programs for WebGL 2. Heat haze: the scene behind the mesh is
// rebuilt from the depth texture, pushed by a scrolling triplanar distortion
// texture and re-read from the opaque texture (needs URP's Opaque Texture).
// Alpha falls off from the object's centre (a sphere the object's x scale
// wide). The original rebuilds the world position with D3D's inverse camera
// matrices; this uses URP's ComputeWorldSpacePosition for the same point.
Shader "FireHaze" {
	Properties {
		_Opacity ("Opacity", Range(0, 1)) = 1
		_TriplanarScale ("Triplanar Scale", Float) = 1
		_Inner ("Inner", Range(0, 1)) = 0
		_Pow ("Pow", Float) = 1
		_Dist ("Dist", 2D) = "white" {}
		_Scroll ("Scroll", Vector) = (0,0,0,0)
		_DistortStr ("DistortStr", Float) = 0
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[ToggleUI] [HideInInspector] _AddPrecomputedVelocity ("Add Precomputed Velocity", Float) = 1
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Transparent" "Queue"="Transparent" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Assets/MCWeb/Shaders/PeakParticlesE.hlsl"
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareOpaqueTexture.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float3 _Scroll;
			float _TriplanarScale;
			float _Inner;
			float _Pow;
			float _Opacity;
			float _DistortStr;
		CBUFFER_END

		TEXTURE2D(_Dist); SAMPLER(sampler_Dist);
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

				// Falloff from the object's centre.
				float objScale = length(UNITY_MATRIX_M[0].xyz);
				float halfSize = objScale * 0.5;
				float fall = saturate((length(P - UNITY_MATRIX_M._m03_m13_m23) - _Inner * halfSize) / (halfSize - halfSize * _Inner));
				float alpha = pow(1.0 - PeakE_SS(fall), _Pow) * _Opacity;

				float d = SAMPLE_TEXTURE2D(_Dist, sampler_Dist, _TimeParameters.x * _Scroll.xy * alpha + uv).r * _DistortStr;
				float camFade = PeakE_SS(saturate(length(P - _WorldSpaceCameraPos) - 2.0));
				float3 P2 = P + d * camFade;

				float4 sp = ComputeScreenPos(TransformWorldToHClip(P2));
				float3 scene = SampleSceneColor(sp.xy / sp.w);
				return float4(scene, alpha);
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
