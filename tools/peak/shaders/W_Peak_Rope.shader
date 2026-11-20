// W/Peak_Rope: translated from PEAK's D3D11 programs (Shader Graph, Unlit target with
// PEAK's own lighting). Rope = the W/Peak standard surface (no Mask1 / BaseTexAmount /
// SpecularPower / NoShadowSpec) + a vertex jitter and break pinch along TEXCOORD1.y,
// a broken-rope tint and a cutoff along TEXCOORD1.y.
// Differences from the original:
//  - DBuffer decals (_DBUFFER_MRT3) left out, as are Forward+ / DOTS variants.
//  - Additional lights: the original loops the Forward+ light lists; here the same per-light
//    math runs over URP's per-object lights under _ADDITIONAL_LIGHTS.
//  - MotionVectors pass left out.
Shader "W/Peak_Rope" {
	Properties {
		_AddSpecular ("Add Specular", Float) = 0
		_BaseTexture ("Base Texture", 2D) = "white" {}
		_Interactable ("_Interactable", Float) = 0
		[Toggle( _INTERACTABLE_ON )] _INTERACTABLE ("INTERACTABLE", Float) = 0
		_BaseMetallic ("Base Metallic", Range(0, 1)) = 0
		_ViewDirBlend ("View Dir Blend", Float) = 0
		[Toggle] _UseUV2 ("Use UV 2", Float) = 1
		[Header(MAIN SHADER)] [Header(.)] [HDR] _Tint ("Tint", Vector) = (1,1,1,1)
		_HueStr2 ("Cavity Map Hue Shift", Float) = 0
		_HueStr1 ("HueStr", Range(0, 1)) = 1
		_HueShifts1 ("HueShifts", Vector) = (0,0,0,0)
		[Header(BASE)] [Header(.)] [HDR] _BaseColor ("BaseColor", Vector) = (1,1,1,0)
		_BaseSmooth ("BaseSmooth", Range(0, 1)) = 0
		[Header(1)] [Header(.)] [HDR] _Color1 ("Color1", Vector) = (1,1,1,0)
		_Smooth1 ("Smooth1", Range(0, 1)) = 0
		[SingleLineTexture] _Texture1 ("Texture1", 2D) = "white" {}
		[Toggle] _Triplanar1On ("Triplanar 1 On", Float) = 0
		[Toggle] _TopDown1On ("Top Down 1 On", Float) = 0
		_UV1 ("UV1", Float) = 1
		[Toggle] _Flip1 ("Flip 1", Float) = 0
		[RemapSliders] _Remap1 ("Remap1", Vector) = (0,1,0,0)
		_MoveAmount1 ("MoveAmount1", Vector) = (0,0,0,0)
		[Header(2)] [Header(.)] [HDR] _Color21 ("Color2", Vector) = (1,1,1,0)
		_Smooth2 ("Smooth2", Range(0, 1)) = 0
		[SingleLineTexture] _Texture2 ("Texture2", 2D) = "white" {}
		[Toggle] _Triplanar2On ("Triplanar 2 On", Float) = 0
		[Toggle] _TopDown2On ("Top Down 2 On", Float) = 0
		_UV2 ("UV2", Float) = 1
		[Toggle] _Flip2 ("Flip 2", Float) = 0
		[RemapSliders] _Remap2 ("Remap2", Vector) = (0,1,0,0)
		_MoveAmount2 ("MoveAmount2", Vector) = (0,0,0,0)
		[Header(3)] [Header(.)] [HDR] _Color3 ("Color3", Vector) = (1,1,1,0)
		_Smooth3 ("Smooth3", Range(0, 1)) = 0
		[SingleLineTexture] _Texture3 ("Texture3", 2D) = "white" {}
		[Toggle] _Triplanar3On ("Triplanar 3 On", Float) = 0
		[Toggle] _TopDown3On ("Top Down 3 On", Float) = 0
		_UV3 ("UV3", Float) = 1
		[Toggle] _Flip3 ("Flip 3", Float) = 0
		[RemapSliders] _Remap3 ("Remap3", Vector) = (0,1,0,0)
		_MoveAmount3 ("MoveAmount3", Vector) = (0,0,0,0)
		_RopeBreaks ("Rope Breaks", 2D) = "black" {}
		_BrokenRopeColor ("Broken Rope Color", Vector) = (0,0,0,0)
		_RopeBreakAmount ("Rope Break Amount", Range(0, 1)) = 0
		[RemapSliders] _BreaksSmoothstep ("Breaks Smoothstep", Vector) = (0,0,0,0)
		[Header(SHAKE)] [Header(.)] _RopeJitter ("Rope Jitter", 2D) = "black" {}
		_JitterScale ("Jitter Scale", Float) = 0
		_JitterAmount ("Jitter Amount", Float) = 0
		_JitterDirection ("Jitter Direction", Vector) = (0,0,0,0)
		_JitterSpeed ("Jitter Speed", Float) = 0
		[Toggle( _INVERT_ON )] _Invert ("Invert", Float) = 0
		_VertexColorAmount ("Vertex Color Amount", Range(0, 1)) = 1
		_RopeCutoff ("Rope Cutoff", Range(0, 1)) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry" "UniversalMaterialType" = "Unlit" }

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _BaseColor;
			float4 _RopeBreaks_ST;
			float4 _Color3;
			float4 _Color21;
			float4 _BaseTexture_ST;
			float4 _BrokenRopeColor;
			float4 _HueShifts1;
			float4 _Color1;
			float4 _Tint;
			float3 _JitterDirection;
			float2 _Remap2;
			float2 _Remap3;
			float2 _BreaksSmoothstep;
			float2 _Remap1;
			float2 _MoveAmount2;
			float2 _MoveAmount3;
			float2 _MoveAmount1;
			float _UV3;
			float _Triplanar3On;
			float _BaseSmooth;
			float _HueStr1;
			float _Smooth1;
			float _Smooth2;
			float _Smooth3;
			float _AddSpecular;
			float _BaseMetallic;
			float _VertexColorAmount;
			float _HueStr2;
			float _TopDown3On;
			float _TopDown2On;
			float _UV2;
			float _Triplanar2On;
			float _Interactable;
			float _Flip2;
			float _UV1;
			float _UseUV2;
			float _ViewDirBlend;
			float _Triplanar1On;
			float _TopDown1On;
			float _Flip1;
			float _JitterAmount;
			float _JitterScale;
			float _JitterSpeed;
			float _RopeBreakAmount;
			float _Flip3;
			float _RopeCutoff;
		CBUFFER_END

		TEXTURE2D(_BaseTexture); SAMPLER(sampler_BaseTexture);
		TEXTURE2D(_Texture1); SAMPLER(sampler_Texture1);
		TEXTURE2D(_Texture2); SAMPLER(sampler_Texture2);
		TEXTURE2D(_Texture3); SAMPLER(sampler_Texture3);
		TEXTURE2D(_RopeBreaks); SAMPLER(sampler_RopeBreaks);
		TEXTURE2D(_RopeJitter); SAMPLER(sampler_RopeJitter);

		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
		#include "Assets/MCWeb/Shaders/PeakSurfaceB.hlsl"

		// Jitter (shake) and break pinch along the rope (v = TEXCOORD1.y). Every pass.
		float3 RopeVertex(float3 positionOS, float3 normalOS, float v)
		{
			float u = v * _RopeBreaks_ST.y + _RopeBreaks_ST.w;
			float j = SAMPLE_TEXTURE2D_LOD(_RopeJitter, sampler_RopeJitter, (_TimeParameters.x * _JitterSpeed + u).xx, 0).r;
			float3 jitter = (j * 2.0 - 1.0) * _JitterScale * _JitterDirection * _JitterAmount;
			jitter *= PeakB_Smooth01(saturate(u));
			float b = SAMPLE_TEXTURE2D_LOD(_RopeBreaks, sampler_RopeBreaks, u.xx, 0).r;
			b = PeakB_Smooth01(saturate((b - _BreaksSmoothstep.x) / (_BreaksSmoothstep.y - _BreaksSmoothstep.x)));
			return positionOS + jitter - normalOS * (b * _RopeBreakAmount) * 0.05;
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForwardOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile _ _ADDITIONAL_LIGHTS
			#pragma multi_compile_fragment _ _ADDITIONAL_LIGHT_SHADOWS
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#pragma shader_feature_local_fragment _INTERACTABLE_ON
			#pragma shader_feature_local_fragment _INVERT_ON

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				float4 uv1 : TEXCOORD1;
				float4 uv2 : TEXCOORD2;
				float4 color : COLOR;
			};
			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 uv0 : TEXCOORD2;
				float4 uv12 : TEXCOORD3; // xy = TEXCOORD1, zw = TEXCOORD2
				float4 color : COLOR;
			};

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionWS = TransformObjectToWorld(RopeVertex(v.positionOS.xyz, v.normalOS, v.uv1.y));
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv0 = float4(v.uv0.xyz, 0);
				o.uv12 = float4(v.uv1.xy, v.uv2.xy);
				o.color = v.color;
				return o;
			}

			float4 frag(Varyings i) : SV_Target {
				float outAlpha = PeakB_AlphaClipOpaque(i.uv12.y, 1.0 - _RopeCutoff);
				float4 baseTex = SAMPLE_TEXTURE2D(_BaseTexture, sampler_BaseTexture, (i.uv0.xy * _BaseTexture_ST.xy + _BaseTexture_ST.zw));

				float3 n = normalize(i.normalWS);
				float3 viewDir = GetWorldSpaceNormalizeViewDir(i.positionWS);
				float vb = PeakB_ViewBlend(n, viewDir) * _ViewDirBlend;
				float2 uvPlanar = PeakB_PlanarUV(i.positionWS, n, 0.1) + vb;
				float2 uvMesh = ((_UseUV2 != 0) ? i.uv12.xy : i.uv0.xy) + vb;
				float2 uvTop = i.positionWS.xz + vb;

				float m1 = PeakB_LayerMask(TEXTURE2D_ARGS(_Texture1, sampler_Texture1), uvMesh, uvPlanar, uvTop,
					_Triplanar1On, _TopDown1On, _UV1, _MoveAmount1, _Flip1, _Remap1, _Color1.a);
				float m2 = PeakB_LayerMask(TEXTURE2D_ARGS(_Texture2, sampler_Texture2), uvMesh, uvPlanar, uvTop,
					_Triplanar2On, _TopDown2On, _UV2, _MoveAmount2, _Flip2, _Remap2, _Color21.a);
				float m3 = PeakB_LayerMask(TEXTURE2D_ARGS(_Texture3, sampler_Texture3), uvMesh, uvPlanar, uvTop,
					_Triplanar3On, _TopDown3On, _UV3, _MoveAmount3, _Flip3, _Remap3, _Color3.a);

				float smooth = lerp(_BaseSmooth, _Smooth1, m1);
				smooth = lerp(smooth, _Smooth2, m2);
				smooth = lerp(smooth, _Smooth3, m3);
				float rough = 1.0 - smooth;
				rough = clamp(rough * rough, 0.001, 1.0);

				float4 lv = PeakB_LightVolume(i.positionWS, n);
				float Dp;
				float3 light = PeakB_MainLight(i.positionWS, n, viewDir, rough, _BaseMetallic,
					1.0, _AddSpecular, 0.0, Dp);
				light += PeakB_AdditionalLights(i.positionWS, n, smooth);
				light += lv.rgb;

				float hue = m1 * _HueShifts1.x + m2 * _HueShifts1.y + m3 * _HueShifts1.z
					+ PeakB_DarkFactor(lv.a) * _HueStr2;
				float3 col = baseTex.rgb * _BaseColor.rgb;
				col = lerp(col, _Color1.rgb, m1);
				col = lerp(col, _Color21.rgb, m2);
				col = lerp(col, _Color3.rgb, m3);
				col *= _Tint.rgb;
				col = lerp(col, PeakB_Hue(col, hue), _HueStr1);

				float3 rgb = light * col;
				rgb *= lerp(1.0, i.color.rgb, _VertexColorAmount);
				rgb *= baseTex.rgb;
			#if defined(_INVERT_ON)
				rgb = 0.5 - rgb * 2.0;
			#endif
			#if defined(_INTERACTABLE_ON)
				rgb += PeakB_InteractableGlowUV(i.positionCS, i.uv0.xy) * _Interactable * PeakB_InteractableColor;
			#endif
				float brk = SAMPLE_TEXTURE2D(_RopeBreaks, sampler_RopeBreaks, (i.uv12.y * _RopeBreaks_ST.y + _RopeBreaks_ST.w).xx).r;
				rgb *= saturate((1.0 - brk * baseTex.r) + _BrokenRopeColor.rgb);
				return float4(rgb, outAlpha);
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode" = "ShadowCaster" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Back
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv1 : TEXCOORD1; };
			struct Varyings { float4 positionCS : SV_POSITION; float4 uv1 : TEXCOORD0; };

			Varyings vert(Attributes v) {
				Varyings o;
				float3 posWS = TransformObjectToWorld(RopeVertex(v.positionOS.xyz, v.normalOS, v.uv1.y));
				o.positionCS = PeakB_ShadowPositionCS(posWS, TransformObjectToWorldDir(v.normalOS)); // the graph uses the object-to-world matrix for the normal here
				o.uv1 = float4(v.uv1.xy, 0, 0);
				return o;
			}
			float4 frag(Varyings i) : SV_Target {
				PeakB_AlphaClip(i.uv1.y, 1.0 - _RopeCutoff);
				return 0;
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

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv1 : TEXCOORD1; };
			struct Varyings { float4 positionCS : SV_POSITION; float4 uv1 : TEXCOORD0; };

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionCS = TransformObjectToHClip(RopeVertex(v.positionOS.xyz, v.normalOS, v.uv1.y));
				o.uv1 = float4(v.uv1.xy, 0, 0);
				return o;
			}
			float4 frag(Varyings i) : SV_Target {
				PeakB_AlphaClip(i.uv1.y, 1.0 - _RopeCutoff);
				return 0;
			}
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

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv1 : TEXCOORD1; };
			struct Varyings { float4 positionCS : SV_POSITION; float3 normalWS : TEXCOORD0; float4 uv1 : TEXCOORD1; };

			Varyings vert(Attributes v) {
				Varyings o;
				o.positionCS = TransformObjectToHClip(RopeVertex(v.positionOS.xyz, v.normalOS, v.uv1.y));
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv1 = float4(v.uv1.xy, 0, 0);
				return o;
			}
			float4 frag(Varyings i) : SV_Target {
				PeakB_ClipPlain(i.uv1.y, 1.0 - _RopeCutoff);
				return float4(normalize(i.normalWS), 0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
