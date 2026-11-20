// W/Character: translated from the game's D3D11 programs (Shader Graph, Unlit target, PEAK lighting).
// Differences from the original:
//  - The 8x8 dither is indexed from URP's normalized screen UV * _ScaledScreenParams (same table and step;
//    the pattern may be mirrored vertically against the D3D11 build).
//  - MotionVectors pass left out (web build).
Shader "W/Character" {
	Properties {
		_SpecularPower ("Specular Power", Float) = 1
		_AddSpecular ("Add Specular", Float) = 0
		_NoShadowSpec ("No Shadow Spec", Float) = 0
		_Interactable ("_Interactable", Float) = 0
		[Toggle( _INTERACTABLE_ON )] _INTERACTABLE ("INTERACTABLE", Float) = 0
		[Toggle] _UseSkinTone ("Use Skin Tone", Float) = 0
		[ToggleUI] _UseRawVertexColor ("Use Raw Vertex Color", Float) = 0
		[Toggle] _UseTextureAlpha ("Use Texture Alpha", Float) = 0
		[Toggle] _UseRawVertexColor ("Use Raw Vertex Color", Float) = 0
		[Toggle] _Stepalphabyvertexcolor ("Step alpha by vertex color", Float) = 0
		_VertexColor ("Vertex Color", Range(0, 1)) = 0
		_MainTex ("MainTex", 2D) = "white" {}
		_MainTexMovement ("MainTex Movement", Vector) = (0,0,0,0)
		[RemapSliders] _HeightMaskSmoothness ("Height Mask Smoothness", Vector) = (0,0,0,0)
		[Toggle] _FlipHeightMask ("Flip Height Mask", Float) = 0
		[Header(BASE)] [Header(.)] _SkinColor ("Skin Color", Vector) = (1,1,1,0)
		[HDR] _Tint ("Tint", Vector) = (1,1,1,1)
		_HueStr ("HueStr", Range(0, 1)) = 1
		_HueShifts ("HueShifts", Vector) = (0,0,0,0)
		_VertexGhost ("VertexGhost", Float) = 0
		[Header(BASE)] [Header(.)] [HDR] _BaseColor ("BaseColor", Vector) = (1,1,1,0)
		_BaseSmooth ("BaseSmooth", Range(0, 1)) = 0
		[Header(1)] [Header(.)] [HDR] _Color1 ("Color1", Vector) = (1,1,1,0)
		_Smooth1 ("Smooth1", Range(0, 1)) = 0
		_Height1 ("Height1", Float) = 0
		[SingleLineTexture] _Texture1 ("Texture1", 2D) = "white" {}
		_UV1 ("UV1", Float) = 1
		_Tex1Movement ("Tex1 Movement", Vector) = (0,0,0,0)
		[Toggle] _Flip1 ("Flip 1", Float) = 0
		[Toggle] _Triplanar1On ("Triplanar 1 On", Float) = 0
		[RemapSliders] _Remap1 ("Remap1", Vector) = (0,1,0,0)
		[Toggle] _UseHeightMask1 ("Use Height Mask 1", Float) = 0
		[Header(2)] [Header(.)] [HDR] _Color2 ("Color2", Vector) = (1,1,1,0)
		_Smooth2 ("Smooth2", Range(0, 1)) = 0
		_Height2 ("Height2", Float) = 0
		[SingleLineTexture] _Texture2 ("Texture2", 2D) = "white" {}
		_UV2 ("UV2", Float) = 1
		_Tex2Movement ("Tex2 Movement", Vector) = (0,0,0,0)
		[Toggle] _Flip2 ("Flip 2", Float) = 0
		[Toggle] _Triplanar2On ("Triplanar 2 On", Float) = 0
		[RemapSliders] _Remap2 ("Remap2", Vector) = (0,1,0,0)
		[Toggle] _UseHeightMask2 ("Use Height Mask 2", Float) = 0
		[Header(3)] [Header(.)] [HDR] _Color3 ("Color3", Vector) = (1,1,1,0)
		_Smooth3 ("Smooth3", Range(0, 1)) = 0
		_Height3 ("Height3", Float) = 0
		[SingleLineTexture] _Texture3 ("Texture3", 2D) = "white" {}
		_UV3 ("UV3", Float) = 1
		_Tex3Movement ("Tex3 Movement", Vector) = (0,0,0,0)
		[Toggle] _Flip3 ("Flip 3", Float) = 0
		[Toggle] _Triplanar3On ("Triplanar 3 On", Float) = 0
		[RemapSliders] _Remap3 ("Remap3", Vector) = (0,1,0,0)
		[Toggle] _UseHeightMask3 ("Use Height Mask 3", Float) = 0
		[Header(3)] [Header(.)] [HDR] _Color4 ("Color4", Vector) = (1,1,1,0)
		_Smooth4 ("Smooth4", Range(0, 1)) = 0
		_Height4 ("Height4", Float) = 0
		[SingleLineTexture] _Texture4 ("Texture4", 2D) = "white" {}
		_UV4 ("UV4", Float) = 1
		_Tex4Movement ("Tex4 Movement", Vector) = (0,0,0,0)
		[Toggle] _Flip4 ("Flip 4", Float) = 0
		_PointPing ("PointPing", Float) = 0
		_Opacity ("Opacity", Range(0, 1)) = 1
		_StatusGlow ("StatusGlow", Range(0, 1)) = 0
		[HDR] _StatusColor ("StatusColor", Vector) = (2.600001,0.5094339,4,1)
		[Toggle] _Triplanar4On ("Triplanar 4 On", Float) = 0
		[RemapSliders] _Remap4 ("Remap4", Vector) = (0,1,0,0)
		[Toggle] _UseHeightMask4 ("Use Height Mask 4", Float) = 0
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
		[HideInInspector] _AlphaClip ("__clip", Float) = 0
	}
	SubShader {
		Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry" "UniversalMaterialType" = "Unlit" "AlwaysRenderMotionVectors" = "False" }
		LOD 0

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _BaseColor;
			float4 _MainTex_ST;
			float4 _SkinColor;
			float4 _Tint;
			float4 _Color4;
			float4 _Color3;
			float4 _Color2;
			float4 _HueShifts;
			float4 _Color1;
			float3 _StatusColor;
			float _CharPad156;
			float2 _MainTexMovement;
			float2 _Remap1;
			float2 _Tex4Movement;
			float2 _Remap4;
			float2 _Tex3Movement;
			float2 _Tex1Movement;
			float2 _Remap3;
			float2 _HeightMaskSmoothness;
			float2 _Remap2;
			float2 _Tex2Movement;
			float _UseTextureAlpha;
			float _StatusGlow;
			float _Opacity;
			float _BaseSmooth;
			float _Interactable;
			float _Smooth1;
			float _Smooth2;
			float _Smooth3;
			float _AddSpecular;
			float _VertexGhost;
			float _NoShadowSpec;
			float _SpecularPower;
			float _Height2;
			float _Height3;
			float _Height4;
			float _HueStr;
			float _Smooth4;
			float _Height1;
			float _UV4;
			float _VertexColor;
			float _UseHeightMask1;
			float _Flip1;
			float _Triplanar1On;
			float _UV1;
			float _FlipHeightMask;
			float _UseHeightMask2;
			float _Flip2;
			float _Triplanar2On;
			float _UseRawVertexColor;
			float _UV2;
			float _Flip3;
			float _Triplanar3On;
			float _UV3;
			float _UseHeightMask4;
			float _Flip4;
			float _Triplanar4On;
			float _PointPing;
			float _UseSkinTone;
			float _UseHeightMask3;
			float _Stepalphabyvertexcolor;
		CBUFFER_END

		TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
		TEXTURE2D(_Texture1); SAMPLER(sampler_Texture1);
		TEXTURE2D(_Texture2); SAMPLER(sampler_Texture2);
		TEXTURE2D(_Texture3); SAMPLER(sampler_Texture3);
		TEXTURE2D(_Texture4); SAMPLER(sampler_Texture4);

		#define PEAK_NO_FOG
		#include "Assets/MCWeb/Shaders/PeakLighting.hlsl"
		#include "Assets/MCWeb/Shaders/PeakCharacterC.hlsl"

		float4 CharacterMainTex(float2 uv0)
		{
			return SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv0 * _MainTex_ST.xy + _MainTex_ST.zw + _TimeParameters.x * _MainTexMovement);
		}

		// Dithered opacity (_Opacity, vertex-colour ghosting close to the camera, _PointPing) times the texture alpha.
		float CharacterAlpha(float2 positionCSxy, float3 positionWS, float vertexR, float mainTexA)
		{
			float threshold = PeakCBayer8(positionCSxy);
			float camDist = length(_WorldSpaceCameraPos.xz - positionWS.xz);
			float near = PeakSmooth01(saturate((camDist - 1.0) * 5.0));
			float ghost = (_UseRawVertexColor != 0.0) ? saturate(near) : saturate(near + 1.0 - vertexR);
			float opacity = lerp(1.0, ghost, _VertexGhost) * _Opacity;
			opacity *= saturate(vertexR - _PointPing + 1.0);
			float dither = (saturate(opacity * 1.00001) >= threshold) ? 1.0 : 0.0;
			float texAlpha = (_Stepalphabyvertexcolor != 0.0) ? ((vertexR >= mainTexA) ? 1.0 : 0.0) : mainTexA;
			return (_UseTextureAlpha != 0.0) ? dither * texAlpha : dither;
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForwardOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile _ _ADDITIONAL_LIGHTS
			#pragma multi_compile_fragment _ _ADDITIONAL_LIGHT_SHADOWS
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#pragma shader_feature_local _INTERACTABLE_ON
			#pragma multi_compile_instancing

			struct Attributes {
				float4 positionOS : POSITION;
				float3 normalOS : NORMAL;
				float4 uv0 : TEXCOORD0;
				float4 uv1 : TEXCOORD1;
				float4 color : COLOR;
				UNITY_VERTEX_INPUT_INSTANCE_ID
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 uv : TEXCOORD2;    // xy = uv0, zw = uv1
				float4 color : COLOR;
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
				o.uv = float4(v.uv0.xy, v.uv1.xy);
				o.color = v.color;
				return o;
			}

			// One colour layer: mesh UV (uv1) or planar UV, * _UVn + time * movement; flip; optional height mask; remap.
			float CharacterLayer(TEXTURE2D_PARAM(tex, samp), float2 uvMesh, float2 uvPlanar, float triplanar, float uvScale,
			                     float2 movement, float flip, float useHeightMask, float heightMask, float2 remap, float strength)
			{
				float2 uv = ((triplanar != 0.0) ? uvPlanar : uvMesh) * uvScale + _TimeParameters.x * movement;
				float s = SAMPLE_TEXTURE2D(tex, samp, uv).r;
				s = (flip != 0.0) ? 1.0 - s : s;
				s = (useHeightMask != 0.0) ? s * heightMask : s;
				return smoothstep(remap.x, remap.y, s) * strength;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				float3 positionWS = i.positionWS;
				float2 uv0 = i.uv.xy;
				float2 uv1 = i.uv.zw;

				float4 mainTex = CharacterMainTex(uv0);
				float alpha = CharacterAlpha(i.positionCS.xy, positionWS, i.color.r, mainTex.a);
				PeakAlphaClip(alpha, 0.5);

				float3 normalGeo = SafeNormalize(i.normalWS);
				float3 viewDirWS = PeakViewDirWS(positionWS);
				float2 uvPlanar = PeakPlanarUV(positionWS, normalGeo, 0.1);

				float heightMask = smoothstep(_HeightMaskSmoothness.x, _HeightMaskSmoothness.y, uv1.y);
				heightMask = (_FlipHeightMask != 0.0) ? 1.0 - heightMask : heightMask;

				float m2 = CharacterLayer(TEXTURE2D_ARGS(_Texture2, sampler_Texture2), uv1, uvPlanar, _Triplanar2On, _UV2, _Tex2Movement, _Flip2, _UseHeightMask2, heightMask, _Remap2, _Color2.a);
				// layer 1's height mask input is 0 in the compiled graph (the layer vanishes when it is enabled)
				float m1 = CharacterLayer(TEXTURE2D_ARGS(_Texture1, sampler_Texture1), uv1, uvPlanar, _Triplanar1On, _UV1, _Tex1Movement, _Flip1, _UseHeightMask1, 0.0, _Remap1, _Color1.a);
				float m3 = CharacterLayer(TEXTURE2D_ARGS(_Texture3, sampler_Texture3), uv1, uvPlanar, _Triplanar3On, _UV3, _Tex3Movement, _Flip3, _UseHeightMask3, heightMask, _Remap3, _Color3.a);
				float m4 = CharacterLayer(TEXTURE2D_ARGS(_Texture4, sampler_Texture4), uv1, uvPlanar, _Triplanar4On, _UV4, _Tex4Movement, _Flip4, _UseHeightMask4, heightMask, _Remap4, _Color4.a);

				float3 albedo = lerp(_BaseColor.rgb, _Color1.rgb, m1);
				albedo = lerp(albedo, _Color2.rgb, m2);
				albedo = lerp(albedo, _Color3.rgb, m3);
				albedo = lerp(albedo, _Color4.rgb, m4);
				albedo *= (_UseSkinTone != 0.0) ? _SkinColor.rgb : _Tint.rgb;
				albedo *= mainTex.rgb;
				albedo *= lerp(i.color.r, 1.0, _VertexColor);
				albedo *= (_UseRawVertexColor != 0.0) ? i.color.rgb : 1.0;
				float hueOffset = m1 * _HueShifts.x + m2 * _HueShifts.y + m3 * _HueShifts.z + m4 * _HueShifts.w;
				albedo = lerp(albedo, PeakHue(albedo, hueOffset), _HueStr);

				float smoothness = lerp(_BaseSmooth, _Smooth1, m1);
				smoothness = lerp(smoothness, _Smooth2, m2);
				smoothness = lerp(smoothness, _Smooth3, m3);
				smoothness = lerp(smoothness, _Smooth4, m4);

				float height = m1 * _Height1 + m2 * _Height2 + m3 * _Height3 + m4 * _Height4;
				float3 normalWS = PeakCNormalFromHeight(height, positionWS, normalGeo, 0.015);

				PeakMainLight light = PeakGetMainLight(positionWS);
				float NdotL = dot(normalWS, light.direction);
				float diffuse = PeakWrapDiffuse(NdotL, light.atten);
				float D = PeakSpecularD(normalWS, light.direction, viewDirWS, smoothness);
				float3 lighting = PeakMainLightSpecular(D, 0.0, _SpecularPower, _AddSpecular, _NoShadowSpec, diffuse, light);
				lighting += PeakAdditionalLights(positionWS, normalWS, smoothness);
				// light volume, clamped so a strongly coloured volume can't oversaturate the characters
				float3 lv = PeakSampleLightVolume(positionWS + normalGeo * 2.0).rgb;
				lighting += min(max(lv, 0.0), normalize(lv) * 0.7 + 0.3);

				float3 color = albedo * lighting;
			#if defined(_INTERACTABLE_ON)
				color += PeakInteractableGlow(i.positionCS.xy, positionWS, normalGeo) * _Interactable;
			#endif
				float rim = PeakRim(i.positionCS.xy, positionWS, light.direction, smoothness);
				color += albedo * rim * light.color * PeakRimShade(light.atten, dot(normalGeo, light.direction));

				// status glow (fresnel edge towards _StatusColor)
				float fresnel = saturate(1.25 - dot(normalGeo, viewDirWS));
				float status = PeakSmooth01(saturate((fresnel - 0.5) * 10.0)) * _StatusGlow;
				color = lerp(color, _StatusColor, status);

				return half4(color, (_AlphaToMaskAvailable != 0.0) ? alpha : 1.0);
			}
			ENDHLSL
		}

		Pass {
			Name "ShadowCaster"
			Tags { "LightMode" = "ShadowCaster" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
			#pragma multi_compile_instancing

			float3 _LightDirection;
			float3 _LightPosition;

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float4 uv : TEXCOORD1; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				float3 positionWS = TransformObjectToWorld(v.positionOS.xyz);
				float3 normalWS = TransformObjectToWorldNormal(v.normalOS);
			#if defined(_CASTING_PUNCTUAL_LIGHT_SHADOW)
				float3 lightDirectionWS = normalize(_LightPosition - positionWS);
			#else
				float3 lightDirectionWS = _LightDirection;
			#endif
				o.positionCS = ApplyShadowClamping(TransformWorldToHClip(ApplyShadowBias(positionWS, normalWS, lightDirectionWS)));
				o.positionWS = positionWS;
				o.uv = float4(v.uv0.xy, v.color.r, 0);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				PeakAlphaClip(CharacterAlpha(i.positionCS.xy, i.positionWS, i.uv.z, CharacterMainTex(i.uv.xy).a), 0.5);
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
			Cull Off
			ColorMask 0

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_instancing

			struct Attributes { float4 positionOS : POSITION; float4 uv0 : TEXCOORD0; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 positionWS : TEXCOORD0; float4 uv : TEXCOORD1; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.uv = float4(v.uv0.xy, v.color.r, 0);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				PeakAlphaClip(CharacterAlpha(i.positionCS.xy, i.positionWS, i.uv.z, CharacterMainTex(i.uv.xy).a), 0.5);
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
			Cull Off

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_instancing

			struct Attributes { float4 positionOS : POSITION; float3 normalOS : NORMAL; float4 uv0 : TEXCOORD0; float4 color : COLOR; UNITY_VERTEX_INPUT_INSTANCE_ID };
			struct Varyings { float4 positionCS : SV_POSITION; float3 normalWS : TEXCOORD0; float3 positionWS : TEXCOORD1; float4 uv : TEXCOORD2; UNITY_VERTEX_INPUT_INSTANCE_ID };

			Varyings vert(Attributes v)
			{
				Varyings o;
				UNITY_SETUP_INSTANCE_ID(v);
				UNITY_TRANSFER_INSTANCE_ID(v, o);
				o.positionWS = TransformObjectToWorld(v.positionOS.xyz);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = TransformObjectToWorldNormal(v.normalOS);
				o.uv = float4(v.uv0.xy, v.color.r, 0);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				UNITY_SETUP_INSTANCE_ID(i);
				clip(CharacterAlpha(i.positionCS.xy, i.positionWS, i.uv.z, CharacterMainTex(i.uv.xy).a) - 0.5); // no alpha-to-coverage path here
				return half4(normalize(i.normalWS), 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
