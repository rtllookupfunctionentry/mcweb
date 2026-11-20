// GD/HeliRotors: translated from PEAK's D3D11 programs (Shader Graph Unlit,
// opaque, double sided). Polar (angle, radius) UVs around the uv centre
// scroll a distort texture that blends Main/Secondary colour; lit by PEAK's
// light volume (_LightMap) and its own main light model (soft wrap diffuse,
// constant specular as the graph compiles it).
// UnityPerMaterial: the fields at bytes 56, 64, 84, 88, 92 are used by no
// program; their names are inferred from the leftover properties. Bytes
// 96..111 are unknown padding.
Shader "GD/HeliRotors" {
	Properties {
		_SpecularPower ("Specular Power", Float) = 1
		_AddSpecular ("Add Specular", Float) = 0
		_NoShadowSpec ("No Shadow Spec", Float) = 0
		_DistortTex ("Distort Tex", 2D) = "white" {}
		_DistortMovementSpeed ("Distort Movement Speed", Vector) = (0,0,0,0)
		_DistortTexScale ("Distort Tex Scale", Vector) = (0,0,0,0)
		_BladeMovementSpeed ("Blade Movement Speed", Vector) = (0,0,0,0)
		_Distortionamount ("Distortion amount", Vector) = (0,0,0,0)
		_TwistAmount ("Twist Amount", Float) = 0
		_BladeSize ("Blade Size", Range(0, 1)) = 0
		_Rotors ("Rotors", Float) = 0
		_MainColor ("Main Color", Vector) = (1,1,1,0)
		_SecondaryColor ("Secondary Color", Vector) = (1,1,1,0)
		[RemapSliders] _ColorRemap ("Color Remap", Vector) = (0,0,0,0)
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline"="UniversalPipeline" "RenderType"="Opaque" "Queue"="Geometry" "UniversalMaterialType"="Unlit" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _MainColor;
			float4 _SecondaryColor;
			float2 _ColorRemap;
			float2 _DistortTexScale;
			float2 _DistortMovementSpeed;
			float2 _BladeMovementSpeed;    // @56, unused
			float2 _Distortionamount;      // @64, unused
			float _SpecularPower;
			float _NoShadowSpec;
			float _AddSpecular;
			float _TwistAmount;            // @84, unused
			float _BladeSize;              // @88, unused
			float _Rotors;                 // @92, unused
			float4 _HeliRotorsPad96;       // @96, unused, name unknown
		CBUFFER_END

		TEXTURE2D(_DistortTex); SAMPLER(sampler_DistortTex);

		#include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode"="UniversalForwardOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

			// PEAK light volume (LightVolume.SetShaderVars)
			TEXTURE3D(_LightMap); SAMPLER(sampler_LightMap);
			float3 _GridOffset;
			float _RaySpacing;
			float3 _GridRes;
			float _AmbienceStrength;
			float _AmbienceMin;

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float2 uv : TEXCOORD2;
				UNITY_VERTEX_OUTPUT_STEREO
			};

			Varyings vert(Attributes input) {
				Varyings output = (Varyings)0;
				UNITY_SETUP_INSTANCE_ID(input);
				UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
				float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
				output.positionCS = TransformWorldToHClip(positionWS);
				output.positionWS = positionWS;
				output.normalWS = TransformObjectToWorldNormal(input.normalOS);
				output.uv = input.uv0.xy;
				return output;
			}

			half4 frag(Varyings input) : SV_Target {
				UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
				float3 positionWS = input.positionWS;

				Light mainLight = GetMainLight(TransformWorldToShadowCoord(positionWS));
				float shadow = clamp(mainLight.shadowAttenuation * mainLight.distanceAttenuation, 0.01, 1.0);

				float3 lightDirWS = normalize(_MainLightPosition.xyz);
				float3 normalWS = normalize(input.normalWS);

				// light volume, sampled 2 units out along the normal
				float3 volumeUV = ((normalWS * 2.0 + positionWS - _GridOffset) / _RaySpacing + 0.5) / _GridRes;
				float3 volume = SAMPLE_TEXTURE3D(_LightMap, sampler_LightMap, volumeUV).xyz * _AmbienceStrength;

				float wrap = saturate(2.0 * dot(normalize(normalWS), lightDirWS));
				wrap = wrap * wrap * (3.0 - 2.0 * wrap);
				float diffuse = min(wrap, shadow);
				float band = saturate((diffuse - 0.45) * 9.999998);
				diffuse = (band * band * (3.0 - 2.0 * band) + diffuse) * 0.5;
				diffuse = max(diffuse, 0.01);

				float lightMax = max(max(_MainLightColor.y, _MainLightColor.x), _MainLightColor.z) + 0.0;
				float3 lightTint = _MainLightColor.xyz / lightMax;
				// specular term as compiled: (1/pi)^SpecularPower
				float specPow = exp2(_SpecularPower * -1.651496);
				float spec = specPow * _AddSpecular + 0.659155;
				float3 direct = (lightTint * lightTint) * spec * lightMax;
				direct = specPow * _NoShadowSpec + diffuse * direct;
				float3 light = direct + (volume * (1.0 - _AmbienceMin) + _AmbienceMin);

				// polar uv around the centre
				float2 centered = 0.5 - input.uv;
				float angle = atan2(centered.x, centered.y);
				float radius = min(length(centered) * 2.0, 1.0);
				float2 polarUV;
				polarUV.x = (angle * 0.318310 + 1.0) * _DistortTexScale.x * 0.5;
				polarUV.y = radius * _DistortTexScale.y;
				polarUV = _TimeParameters.x * _DistortMovementSpeed + polarUV;
				float tex = SAMPLE_TEXTURE2D(_DistortTex, sampler_DistortTex, polarUV).r;
				float3 color = lerp(_MainColor.xyz, _SecondaryColor.xyz, smoothstep(_ColorRemap.x, _ColorRemap.y, tex));
				return half4(saturate(light * color), 1.0);
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode"="ShadowCaster" }
			ZWrite On
			ZTest LEqual
			Cull Off
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex PeakEnvDShadowVert
			#pragma fragment PeakEnvDNullFrag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			ENDHLSL
		}

		Pass {
			Name "DepthOnly"
			Tags { "LightMode"="DepthOnly" }
			ZWrite On
			ZTest LEqual
			Cull Off
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex PeakEnvDDepthVert
			#pragma fragment PeakEnvDNullFrag
			ENDHLSL
		}

		Pass {
			Name "DepthNormals"
			Tags { "LightMode"="DepthNormalsOnly" }
			ZWrite On
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex PeakEnvDDepthVert
			#pragma fragment PeakEnvDDepthNormalsFrag
			ENDHLSL
		}
	}
	Fallback Off
}
