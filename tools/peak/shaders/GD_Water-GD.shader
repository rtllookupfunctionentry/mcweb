// GD/Water-GD: translated from the game's D3D11 programs (Shader Graph, Unlit target, PEAK lighting + fog).
// Sea foam, a foam ring around the local player, three-sample sea noise, sun glint, depth-based shallow colour with
// refraction (_CameraOpaqueTexture), sky reflection by time of day, clouds, crud, foam, PEAK fog, fog-sphere alpha.
// Differences from the original / things to know:
//  - The global position at $Globals[133] (foam ring centre) is taken to be PlayerPos (PlayerShaderParams.cs), and
//    $Globals[140].x (sky-reflection gradient input) to be _TimeOfDay (DayNightManager.cs).
//  - The graph feeds its world-space Normal From Height result through a Tangent->World transform; that is kept
//    exactly as compiled (it is what the game renders).
//  - pow(cloudDir.y, 0.4) is clamped at y >= 1e-4 (the original gave NaN below the horizon).
//  - Additional lights are not added (the dumped non-Forward+ programs have none). Needs URP's depth and opaque
//    textures turned on, like the original.
//  - Screen UVs come from GetNormalizedScreenSpaceUV (the original clamped them half a texel inside the RT).
//  - MotionVectors pass left out (web build).
Shader "GD/Water-GD" {
	Properties {
		_SpecularPower ("Specular Power", Float) = 1
		_Cloudtex2 ("Cloud tex", 2D) = "white" {}
		_AddSpecular ("Add Specular", Float) = 0
		_NoShadowSpec ("No Shadow Spec", Float) = 0
		_cloudscale ("cloud scale", Float) = 0.25
		_Cloudtex ("Cloud tex", 2D) = "white" {}
		_WaterTintPreFoam ("Water Tint Pre Foam", Vector) = (1,1,1,0)
		_WaterTint ("Water Tint", Vector) = (1,1,1,0)
		_WaterColorShallow ("Water Color Shallow", Vector) = (0.3290762,0.4775463,0.8018868,0)
		_WaterColorPrimary ("Water Color Primary", Vector) = (0.3290762,0.4775463,0.8018868,0)
		_WaterColorSecodary ("Water Color Secodary", Vector) = (0.6775098,0.704675,0.8207547,0)
		_Depth ("Depth", Float) = 0
		_Foam ("Foam", 2D) = "white" {}
		_SeaNoise1 ("Sea Noise", 2D) = "white" {}
		_FoamTexture ("Foam Texture", Float) = 0
		_FoamDepth ("Foam Depth", Float) = 0
		[RemapSliders] _FoamSmooth ("Foam Smooth", Vector) = (0,1,0,0)
		_FoamTextureScale ("Foam Texture Scale", Float) = 1
		[HDR] _FoamTint ("Foam Tint", Vector) = (1,1,1,1)
		_SeaFoamTextureScale ("Sea Foam Texture Scale", Float) = 1
		_FoamNoisespeed ("Foam Noise speed", Float) = 1
		_FoamSeanoiseamount ("Foam Sea noise amount", Float) = 0
		[Header(Sea Noise)] _SeaNoise ("Sea Noise", 2D) = "white" {}
		_SeaNoiseAmount ("Sea Noise Amount", Float) = 1
		_SeaNoiseScale ("Sea Noise Scale", Float) = 1
		_SeaNoiseSpeed ("Sea Noise Speed", Float) = 1
		[Header(Sea Foam)] _SeaFoam ("Sea Foam", 2D) = "black" {}
		_SeaFoamNoisespeed ("Sea Foam Noise speed", Float) = 1
		[RemapSliders] _SeaFoamSmoothness ("Sea Foam Smoothness", Vector) = (0,1,0,0)
		_VertexOffset ("Vertex Offset", Float) = 0
		[RemapSliders] _CloudTightness ("Cloud Tightness", Vector) = (0,1,0,0)
		_CloudIntensity ("Cloud Intensity", Float) = 0.1
		[Header(Specular)] _SpecularIntensity ("Specular Intensity", Range(0, 1)) = 1
		[RemapSliders] _Specularsmooth ("Specular smooth", Vector) = (0,0,0,0)
		[Toggle] _UseRadialMask ("Use Radial Mask", Float) = 0
		[Header(Crud)] _Crud ("Crud", 2D) = "white" {}
		_CrudColor ("Crud Color", Vector) = (1,1,1,0)
		_CrudSpeed ("Crud Speed", Float) = 1
		_CrudScale ("Crud Scale", Float) = 1
		[RemapSliders] _CrudRemap ("Crud Remap", Vector) = (0,0,0,0)
		[Toggle] _FlipCrud ("Flip Crud", Float) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[ToggleUI] [HideInInspector] _AddPrecomputedVelocity ("Add Precomputed Velocity", Float) = 1
		[HideInInspector] _XRMotionVectorsPass ("_XRMotionVectorsPass", Float) = 1
	}
	SubShader {
		Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Transparent" "Queue" = "Transparent" "UniversalMaterialType" = "Unlit" "AlwaysRenderMotionVectors" = "False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _WaterColorSecodary;
			float4 _FoamTint;
			float4 _WaterTint;
			float4 _WaterTintPreFoam;
			float4 _CrudColor;
			float4 _WaterColorShallow;
			float4 _WaterColorPrimary;
			float2 _CloudTightness;
			float2 _CrudRemap;
			float2 _SeaFoamSmoothness;
			float2 _Specularsmooth;
			float2 _FoamSmooth;
			float _FlipCrud;
			float _SpecularPower;
			float _NoShadowSpec;
			float _AddSpecular;
			float _CrudSpeed;
			float _CrudScale;
			float _VertexOffset;
			float _cloudscale;
			float _SpecularIntensity;
			float _FoamTexture;
			float _FoamNoisespeed;
			float _FoamTextureScale;
			float _FoamSeanoiseamount;
			float _FoamDepth;
			float _SeaNoiseAmount;
			float _SeaNoiseSpeed;
			float _SeaNoiseScale;
			float _SeaFoamNoisespeed;
			float _SeaFoamTextureScale;
			float _Depth;
			float _CloudIntensity;
			float _UseRadialMask;
		CBUFFER_END

		TEXTURE2D(_SeaFoam); SAMPLER(sampler_SeaFoam);
		TEXTURE2D(_Foam); SAMPLER(sampler_Foam);
		TEXTURE2D(_SeaNoise); SAMPLER(sampler_SeaNoise);
		TEXTURE2D(_SeaNoise1); SAMPLER(sampler_SeaNoise1);
		TEXTURE2D(_Cloudtex2); SAMPLER(sampler_Cloudtex2);
		TEXTURE2D(_Cloudtex); SAMPLER(sampler_Cloudtex);
		TEXTURE2D(_Crud); SAMPLER(sampler_Crud);

		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"
		#include "Assets/MCWeb/Shaders/PeakCharacterC.hlsl"

		float3 WaterOffset(float3 positionOS)
		{
			return positionOS + float3(0.0, _VertexOffset * 0.0001, 0.0) * sin(_TimeParameters.x * 0.125);
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForwardOnly" }
			Blend SrcAlpha OneMinusSrcAlpha, SrcAlpha OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#pragma multi_compile_instancing
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareOpaqueTexture.hlsl"

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 tangentOS : TANGENT;
				float4 uv0 : TEXCOORD0;
				float4 color : COLOR;
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 tangentWS : TEXCOORD2;
				float4 uv : TEXCOORD3; // xy = uv0, z = eye depth, w = vertex colour r
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionWS = TransformObjectToWorld(WaterOffset(v.positionOS.xyz));
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.tangentWS = float4(SafeNormalize(TransformObjectToWorldDir(v.tangentOS.xyz, false)), (v.tangentOS.w > 0.0 ? 1.0 : -1.0) * GetOddNegativeScale());
				o.uv = float4(v.uv0.xy, -TransformWorldToView(TransformObjectToWorld(v.positionOS.xyz)).z, v.color.r);
				return o;
			}

			float WaterSrgbToLinear(float c)
			{
				return (c <= 0.04045) ? c * 0.077399 : pow(abs((c + 0.055) * 0.947867), 2.4);
			}

			// Sky reflection strength from the time of day (the graph's grey gradient, sRGB), 0.5 .. 1
			float WaterSkyReflection()
			{
				float4 k = saturate((_TimeOfDay - float4(0.211353, 0.4, 0.670588, 0.874998)) * float4(5.300617, 3.695514, 4.891895, 8.126202));
				float g = 1.0 - k.x;
				g = lerp(g, 0.0, k.y);
				g = lerp(g, 1.0, k.z);
				g = lerp(g, 1.0, k.w);
				return WaterSrgbToLinear(g) * 0.5 + 0.5;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				float3 positionWS = i.positionWS;
				float t = _TimeParameters.x;
				float renorm = rsqrt(max(dot(i.normalWS, i.normalWS), 1e-20));
				float3 normalGeo = i.normalWS * renorm;
				float3 tangentWS = i.tangentWS.xyz * renorm;
				float3 bitangentWS = cross(i.normalWS, i.tangentWS.xyz) * i.tangentWS.w * renorm;
				float3 V = PeakViewDirWS(positionWS);
				PeakMainLight light = PeakGetMainLight(positionWS);

				// sea foam (rotated sample up close, slow large sample far above / below)
				float far = min(PeakSmooth01(saturate((abs(positionWS.y - _WorldSpaceCameraPos.y) - 50.0) * 0.002222)), 1.0);
				float2 sfUV = positionWS.xz * _SeaFoamTextureScale;
				float sfT = t * _SeaFoamNoisespeed;
				float sn, cs;
				sincos(sfT * 0.1, sn, cs);
				float2 sfRot = float2(dot(sfUV, float2(cs, sn)), dot(sfUV, float2(-sn, cs)));
				float sfA = SAMPLE_TEXTURE2D(_SeaFoam, sampler_SeaFoam, sfUV * 0.066667 + sfT).r;
				float sfB = SAMPLE_TEXTURE2D(_SeaFoam, sampler_SeaFoam, sfRot).r;
				float sfC = SAMPLE_TEXTURE2D(_SeaFoam, sampler_SeaFoam, sfUV + sfT).r;
				float seaFoam = sfC * lerp(sfB, sfA, far);

				// foam ring around the player (offsets the noise, crud and foam UVs)
				float pd = length(PlayerPos - positionWS);
				float ringTex = SAMPLE_TEXTURE2D(_Foam, sampler_Foam, (pd * 0.1 - t * 0.01).xx).r;
				float ring = (1.0 - PeakSmooth01(min(pd * 0.5, 1.0))) * ringTex * PeakSmooth01(saturate((pd - 0.5) * 0.666667));

				// sea noise
				float snT = t * _SeaNoiseSpeed;
				float2 snUV1 = positionWS.xz * _SeaNoiseScale + snT + ring;
				float2 snUV2 = positionWS.xz * _SeaNoiseScale - snT * 0.1 + ring;
				float n1 = SAMPLE_TEXTURE2D(_SeaNoise, sampler_SeaNoise, snUV1).r;
				float n2 = SAMPLE_TEXTURE2D(_SeaNoise1, sampler_SeaNoise1, snUV2).r;
				float n3 = SAMPLE_TEXTURE2D(_SeaNoise, sampler_SeaNoise, snUV2 * 0.1).r;
				float seaNoise = n1 * n2 * n3 * _SeaNoiseAmount;

				// sun glint on the reflected view direction
				float3 reflDir = V * float3(1.0, -1.0, 1.0) + seaNoise * 0.2;
				float3 glint = light.color * pow(saturate(dot(-light.direction, reflDir)), 11.0);
				float3 foamMask = smoothstep(_SeaFoamSmoothness.x, _SeaFoamSmoothness.y, glint * 0.433962 + seaFoam);

				// water depth against the scene
				float2 screenUV = GetNormalizedScreenSpaceUV(i.positionCS.xy);
				float depthDiff = PeakSceneEyeDepth(screenUV) - LinearEyeDepth(i.positionCS.z, _ZBufferParams);
				float depthN = min(abs(depthDiff / _Depth), 1.0);

				// normal (Normal From Height 0.55, then Tangent->World as in the graph)
				float height = depthN * foamMask.x + seaNoise * 0.1;
				float3 nH = PeakCNormalFromHeight(height, positionWS, normalGeo, 0.55);
				float3 normalWS = tangentWS * nH.x + bitangentWS * nH.y + normalGeo * nH.z;

				// lighting
				float4 lv = PeakSampleLightVolume(positionWS + normalGeo * 2.0);
				float diffuse = PeakWrapDiffuse(dot(normalWS, light.direction), light.atten);
				float D = PeakSpecularD(normalWS, light.direction, V, 1.0); // roughness 0.001
				float3 lighting = PeakMainLightSpecular(D, 0.0, _SpecularPower, _AddSpecular, _NoShadowSpec, diffuse, light) + lv.rgb;

				// water colour: refracted scene + shallow colour in the shallows, primary/secondary in deep water
				float3 waterColor = lerp(_WaterColorPrimary.rgb, _WaterColorSecodary.rgb, seaNoise);
				float2 refrUV = screenUV + foamMask.xy * depthN * float2(0.1, 1.0);
				float3 shallow = SampleSceneColor(refrUV) + _WaterColorShallow.rgb;
				waterColor = lerp(shallow, waterColor, PeakSmooth01(min(depthN * 10.0, 1.0)));
				float3 color = lerp(lighting * waterColor, PeakSkyGradient(reflDir), WaterSkyReflection());
				color *= _WaterTintPreFoam.rgb;

				// clouds
				float3 cloudDir = V + foamMask * depthN + seaNoise;
				float2 cloudUV = cloudDir.xz * _cloudscale / pow(max(cloudDir.y, 1e-4), 0.4);
				float c1 = SAMPLE_TEXTURE2D(_Cloudtex, sampler_Cloudtex, cloudUV - t * 0.001).r;
				float c2 = SAMPLE_TEXTURE2D(_Cloudtex2, sampler_Cloudtex2, (cloudUV + t * 0.001) * 2.0).r;
				float cloud = smoothstep(_CloudTightness.x, _CloudTightness.y, max(c1, c2)) * _CloudIntensity;
				float3 clouds = cloud * SkyMidColor.rgb;

				// crud
				float crud = SAMPLE_TEXTURE2D(_Crud, sampler_Crud, positionWS.xz * _CrudScale + t * _CrudSpeed + ring).r;
				crud = (_FlipCrud != 0.0) ? 1.0 - crud : crud;
				float3 crudTint = saturate(smoothstep(_CrudRemap.x, _CrudRemap.y, crud) + _CrudColor.rgb);
				color = saturate(clouds * dot(crudTint, float3(0.333333, 0.333333, 0.333333)) + color);

				// foam
				float fT = t * _FoamNoisespeed;
				float2 fUV = positionWS.xz * _FoamTextureScale;
				float f1 = SAMPLE_TEXTURE2D(_Foam, sampler_Foam, fUV - fT * 0.5 + ring).r;
				float f2 = SAMPLE_TEXTURE2D(_Foam, sampler_Foam, fUV + fT + ring).r;
				float edgeFoam = (_TimeParameters.y * 0.2 + 0.8) * depthN * _FoamDepth;
				float foamBase = 1.0 - edgeFoam * lerp(1.0, seaNoise, _FoamSeanoiseamount);
				float foam = smoothstep(_FoamSmooth.x, _FoamSmooth.y, (2.0 * f1 * f2 - 1.0) * _FoamTexture + foamBase);
				float3 foamColor = depthN * foamMask + foam;
				float foamShade = min(saturate(light.atten + depthN) / (foam * 0.5 + 0.5), 1.0);
				color += light.hue * foamColor * _FoamTint.rgb;
				color *= crudTint;
				color *= _WaterTint.rgb;
				color *= saturate(PeakSmooth01(foamShade) + _WaterColorPrimary.rgb + 0.25);

				// fog
				PeakFogResult fog = PeakFog(positionWS, normalGeo, V, lv, false);
				color = lerp(color, fog.color, fog.amount);

				// sun sparkle on the sea foam
				float sparkle = max(max(glint.x, glint.y), glint.z) * seaFoam * 3.0;
				sparkle = PeakSmooth01(saturate((sparkle - _Specularsmooth.x) / (_Specularsmooth.y - _Specularsmooth.x)));
				color += light.color * sparkle * _SpecularIntensity * (light.atten * 0.9 + 0.1);

				// alpha: fog sphere, optional radial mask (uv0), vertex colour r, near-camera fade
				float radial = (_UseRadialMask != 0.0) ? PeakSmooth01(saturate((length(i.uv.xy - 0.5) - 0.3) * -10.0)) : 1.0;
				float alpha = PeakFogSphere(positionWS) * radial * i.uv.w * saturate((i.uv.z - _ProjectionParams.y) * 3.333333);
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
			Cull Off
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
				o.positionCS = TransformObjectToHClip(WaterOffset(v.positionOS.xyz));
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
			Cull Off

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
				o.positionCS = TransformObjectToHClip(WaterOffset(v.positionOS.xyz));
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
