// AntiSphere: translated from the game's D3D11 programs (Amplify Shader Editor, Unlit, PEAK fog).
// Inside the scrolling triplanar mask the sphere shows the inverted scene colour (_CameraOpaqueTexture),
// elsewhere _BorderLight; the mask is compared against fresnel * depth fade. PEAK fog on top, camera fade alpha.
// Differences from the original: screen UVs come from URP's GetNormalizedScreenSpaceUV (the original rebuilt the
// same UV from SV_Position and clamped it half a texel inside the RT); MotionVectors/XR passes left out.
Shader "AntiSphere" {
	Properties {
		_Alpha ("Alpha", Float) = 0
		_TopTexture0 ("Top Texture 0", 2D) = "white" {}
		_SoftInverse ("SoftInverse", Float) = 0
		_Power ("Power", Float) = 1
		_CameraFadeLength ("CameraFadeLength", Float) = 2
		_CameraFadeOffset ("CameraFadeOffset", Float) = 0
		_DepthFade ("DepthFade", Float) = 2
		_BorderLight ("BorderLight", Float) = 0
		_Tiling ("Tiling", Float) = 1
		_Speed ("Speed", Float) = 0
		[RemapSliders] _Vector0 ("Vector 0", Vector) = (0,1,0,0)
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[ToggleUI] [HideInInspector] _AddPrecomputedVelocity ("Add Precomputed Velocity", Float) = 1
		[ToggleUI] [HideInInspector] _ReceiveShadows ("Receive Shadows", Float) = 1
		[HideInInspector] _XRMotionVectorsPass ("_XRMotionVectorsPass", Float) = 1
	}
	SubShader {
		Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Transparent" "Queue" = "Transparent" "UniversalMaterialType" = "Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _TopTexture0_ST;
			float2 _Vector0;
			float _BorderLight;
			float _SoftInverse;
			float _Tiling;
			float _Speed;
			float _Power;
			float _DepthFade;
			float _Alpha;
			float _CameraFadeLength;
			float _CameraFadeOffset;
		CBUFFER_END

		TEXTURE2D(_TopTexture0); SAMPLER(sampler_TopTexture0);

		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"
		#include "Assets/MCWeb/Shaders/PeakCharacterC.hlsl"
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_instancing
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareOpaqueTexture.hlsl"

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float eyeDepth : TEXCOORD2;
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.eyeDepth = -TransformWorldToView(o.positionWS).z;
				return o;
			}

			half4 frag(Varyings i, FRONT_FACE_TYPE isFrontFace : FRONT_FACE_SEMANTIC) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				float3 positionWS = i.positionWS;
				float3 normalWS = SafeNormalize(i.normalWS);
				float3 V = PeakViewDirWS(positionWS);

				// scrolling triplanar mask
				float3 scrollPos = positionWS + float3(0.0, _TimeParameters.x * _Speed, 0.0);
				float pattern = PeakCTriplanarASE(TEXTURE2D_ARGS(_TopTexture0, sampler_TopTexture0), _TopTexture0_ST, scrollPos, normalWS, _Tiling);
				pattern = lerp(_Vector0.x, _Vector0.y, pattern);

				// fresnel * depth fade against the scene
				float2 screenUV = GetNormalizedScreenSpaceUV(i.positionCS.xy);
				float depthDiff = PeakSceneEyeDepth(screenUV) - LinearEyeDepth(i.positionCS.z, _ZBufferParams);
				float fresnel = pow(max(1.0 - dot(normalWS, V), 0.0), _Power);
				float edge = IS_FRONT_VFACE(isFrontFace, true, false) ? saturate(depthDiff / _DepthFade) * fresnel : saturate(depthDiff * 0.5);
				float mask = (edge >= pattern) ? 1.0 : 0.0;

				// inverted scene colour inside, _BorderLight outside
				float3 inv = 1.0 - SampleSceneColor(screenUV);
				inv = lerp(inv, inv * inv * inv * 0.8, _SoftInverse);
				float3 color = lerp(_BorderLight.xxx, inv, mask);

				PeakFogResult fog = PeakFog(positionWS, normalWS, V, PeakSampleLightVolume(positionWS + normalWS * 2.0), false);
				color = lerp(color, fog.color, fog.amount);

				float alpha = saturate((i.eyeDepth - _ProjectionParams.y - _CameraFadeOffset) / _CameraFadeLength) * _Alpha;
				return half4(color, alpha);
			}
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode" = "DepthOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_instancing

			struct Attributes { float4 positionOS : POSITION; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				return o;
			}

			half4 frag(Varyings i) : SV_Target { return 0; }
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode" = "DepthNormalsOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_instancing

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 normalWS : TEXCOORD0; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				return half4(SafeNormalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
