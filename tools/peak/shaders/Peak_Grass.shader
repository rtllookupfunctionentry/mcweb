// Peak/Grass: translated from PEAK's D3D11 programs (Shader Graph, Unlit target with
// PEAK's own lighting).
//
// MISSING ON WEBGL: the original vertex shader has no mesh input. It reads blades from a
// StructuredBuffer filled by the GrassGeometryCompute compute shader and is drawn with
// DrawProcedural: element = SV_VertexID / 6, corner = SV_VertexID % 6; the 148-byte element
// holds 6 corners x (position float3 + uv float2) in floats 0..29, the blade normal in
// floats 30..32 and 4 floats this shader does not read. WebGL 2 has neither compute shaders
// nor structured buffers, so this translation takes an ordinary mesh with that data baked
// per vertex instead:
//   POSITION      = corner position (the buffer's space; the original then applies
//                   unity_ObjectToWorld to it, and also uses it as a world position for
//                   the player push, the wind lookup, the top-layer UVs and the light volume)
//   NORMAL        = blade normal (floats 30..32)
//   TEXCOORD0.xy  = corner uv (y = height up the blade: scales push, wind and back-light)
//   (the mesh TEXCOORD0 the original also reads has nothing bound in the procedural draw, so
//   it is 0 here: a constant, not a mesh channel; only used by a top layer whose
//   _TopTriplanar*On is off.)
// The mesh is built by MCWebGrass.cs (files/Assets/MCWeb), the kernel translated to C#.
//
// CAMERA-FACING FLIP: the kernel turns every blade whose face points away from the camera
// 180 degrees about its normal, so with Cull Back each blade shows its front. That gives the
// same corner positions with uv.x mirrored (1 <-> 0.01) and the other winding. The mesh is
// built once, unturned, so Forward / DepthOnly / DepthNormals are Cull Off here and the Forward
// pass mirrors the blade uv.x (1.01 - x) on back faces. For a flat quad and a perspective
// camera that is the kernel's test exactly. (ShadowCaster stays Cull Back: GrassRenderer draws
// with ShadowCastingMode.Off.)
//
// Other differences from the original:
//  - DBuffer decals (_DBUFFER_MRT3) left out, as are Forward+ / DOTS variants.
//  - Additional lights: the original loops the Forward+ light lists; here the same per-light
//    math runs over URP's per-object lights under _ADDITIONAL_LIGHTS (blade normal, as the original).
//  - LOD_FADE_CROSSFADE uses URP's LODFadeCrossFade.
//  - The vertex wind texture is bound as _WindTexture (the material also has _WindTexture1;
//    which one the original vertex shader binds is not recorded in the dump).
//  - UnityPerMaterial: _UVWindSpeed / _UVWindAmount / _UVWIndScale are unused by the dumped
//    programs; they are placed in the free slots (@88, @144, @188), which is a guess.
//  - MotionVectors pass left out.
Shader "Peak/Grass" {
	Properties {
		_AddSpecular ("Add Specular", Float) = 0
		_PlayerPushRadius ("Player Push Radius", Vector) = (0,0,0,0)
		_PlayerPushAmount ("Player Push Amount", Float) = 1
		_GlobalWorldScale ("Global World Scale", Float) = 1
		[Header(MAIN SHADER)] [Header(.)] [HDR] _Tint ("Tint", Vector) = (1,1,1,1)
		_TopHueStr ("Top HueStr", Range(0, 1)) = 1
		_CavityMapHueShift ("Cavity Map Hue Shift", Float) = 1
		[RemapSliders] _CavityMapHuetightness ("Cavity Map Hue tightness", Vector) = (0,1,0,0)
		_TopHueShifts ("Top HueShifts", Vector) = (0,0,0,0)
		_TopBaseSmooth ("Top BaseSmooth", Range(0, 1)) = 0
		[Header(1)] [Header(.)] [HDR] _TopColor1 ("Top Color1", Vector) = (1,1,1,0)
		_TopSmooth1 ("Top Smooth1", Range(0, 1)) = 0
		[SingleLineTexture] _TopTex ("Top Tex", 2D) = "white" {}
		[Toggle] _TopTriplanar1On ("Top Triplanar 1 On", Float) = 1
		_TopUV1 ("Top UV1", Float) = 1
		[Toggle] _FlipTop1 ("Flip Top 1", Float) = 0
		[RemapSliders] _TopRemap1 ("Top Remap1", Vector) = (0,1,0,0)
		[Header(2)] [Header(.)] [HDR] _TopColor2 ("Top Color2", Vector) = (1,1,1,0)
		_TopSmooth2 ("Top Smooth2", Range(0, 1)) = 0
		[SingleLineTexture] _TopTex2 ("Top Tex 2", 2D) = "white" {}
		_TopUV2 ("Top UV2", Float) = 1
		[Toggle] _TopTriplanar2On ("Top Triplanar 2 On", Float) = 1
		[Toggle] _Flip2 ("Flip Top 2", Float) = 0
		[RemapSliders] _TopRemap2 ("Top Remap2", Vector) = (0,1,0,0)
		_TopColor ("Top Color", Vector) = (0.02118193,0.6415094,0.2101335,0)
		_GrassMask ("Grass Mask", 2D) = "white" {}
		_UVWindSpeed ("UV Wind Speed", Vector) = (0,0,0,0)
		_UVWindAmount ("UV Wind Amount", Float) = 0
		_WindTexture1 ("Wind Texture", 2D) = "white" {}
		_WindTexture ("Wind Texture", 2D) = "white" {}
		_UVWIndScale ("UV WInd Scale", Float) = 0
		_VertexWindScale ("Vertex Wind Scale", Float) = 1
		_VertexWindSpeed ("Vertex Wind Speed", Float) = 1
		[HideInInspector] _QueueOffset ("_QueueOffset", Float) = 0
		[HideInInspector] _QueueControl ("_QueueControl", Float) = -1
		[HideInInspector] [NoScaleOffset] unity_Lightmaps ("unity_Lightmaps", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_LightmapsInd ("unity_LightmapsInd", 2DArray) = "" {}
		[HideInInspector] [NoScaleOffset] unity_ShadowMasks ("unity_ShadowMasks", 2DArray) = "" {}
	}
	SubShader {
		Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry" "UniversalMaterialType" = "Unlit" }

		HLSLINCLUDE
		#pragma target 3.5
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

		CBUFFER_START(UnityPerMaterial)
			float4 _TopHueShifts;
			float4 _Tint;
			float4 _TopColor;
			float4 _TopColor1;
			float4 _TopColor2;
			float2 _TopRemap2;
			float2 _UVWindSpeed;
			float2 _PlayerPushRadius;
			float2 _CavityMapHuetightness;
			float2 _TopRemap1;
			float _TopHueStr;
			float _CavityMapHueShift;
			float _AddSpecular;
			float _TopUV2;
			float _TopTriplanar2On;
			float _VertexWindScale;
			float _UVWindAmount;
			float _TopSmooth2;
			float _GlobalWorldScale;
			float _TopUV1;
			float _TopTriplanar1On;
			float _FlipTop1;
			float _TopSmooth1;
			float _TopBaseSmooth;
			float _PlayerPushAmount;
			float _VertexWindSpeed;
			float _Flip2;
			float _UVWIndScale;
		CBUFFER_END

		TEXTURE2D(_TopTex); SAMPLER(sampler_TopTex);
		TEXTURE2D(_TopTex2); SAMPLER(sampler_TopTex2);
		TEXTURE2D(_GrassMask); SAMPLER(sampler_GrassMask);
		TEXTURE2D(_WindTexture); SAMPLER(sampler_WindTexture);
		#define PEAKB_HAS_WIND_TEXTURE
		TEXTURE2D(_WindTexture1); SAMPLER(sampler_WindTexture1);

		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
		#if defined(LOD_FADE_CROSSFADE)
		#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/LODCrossFade.hlsl"
		#endif
		#include "Assets/MCWeb/Shaders/PeakSurfaceB.hlsl"

		struct GrassAttributes {
			float4 positionOS : POSITION;
			float3 normalOS : NORMAL;
			float4 uv0 : TEXCOORD0; // blade uv
		};

		void GrassLODFade(float4 positionCS)
		{
		#if defined(LOD_FADE_CROSSFADE)
			LODFadeCrossFade(positionCS);
		#endif
		}

		// Player (camera) push + wind; returns the world position.
		float3 GrassVertexWS(float3 p, float2 uv)
		{
			float3 cam = _WorldSpaceCameraPos.xyz;
			float push = 1.0 - PeakB_Smooth01(saturate((length(cam - p) - _PlayerPushRadius.x) / (_PlayerPushRadius.y - _PlayerPushRadius.x)));
			float2 pushXZ = (p.xz - cam.xz) * push * _PlayerPushAmount * uv.y;
			float w = SAMPLE_TEXTURE2D_LOD(_WindTexture, sampler_WindTexture, p.xy * _VertexWindScale + _TimeParameters.x * _VertexWindSpeed, 0).r * 2.0 - 1.0;
			w *= uv.y;
			p += float3(w * 0.05 + pushXZ.x, 0.0, w * 0.25 + pushXZ.y);
			return TransformObjectToWorld(p);
		}

		// The graph's normal output: world-to-object applied as a row vector, then the object-to-world normal transform.
		float3 GrassNormalWS(float3 n)
		{
			float3x3 w2o = (float3x3)GetWorldToObjectMatrix();
			return normalize(mul(w2o, mul(n, w2o)));
		}

		float GrassLayer(TEXTURE2D_PARAM(tex, samp), float2 uv, float flip, float2 remap, float colorA)
		{
			float m = SAMPLE_TEXTURE2D(tex, samp, uv).r;
			m = (flip != 0) ? 1.0 - m : m;
			m = PeakB_Smooth01(saturate((m - remap.x) / (remap.y - remap.x)));
			return m * colorA;
		}
		ENDHLSL

		Pass {
			Name "Forward"
			Tags { "LightMode" = "UniversalForwardOnly" }
			Blend One Zero, One Zero
			ZWrite On
			ZTest LEqual
			Cull Off // see the header: the mesh's back faces are the compute path's turned blades

			HLSLPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
			#pragma multi_compile _ _ADDITIONAL_LIGHTS
			#pragma multi_compile_fragment _ _ADDITIONAL_LIGHT_SHADOWS
			#pragma multi_compile_fragment _ _SHADOWS_SOFT
			#pragma multi_compile_fragment _ LOD_FADE_CROSSFADE

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float3 positionWS : TEXCOORD0;
				float3 normalWS : TEXCOORD1;
				float4 uvs : TEXCOORD2;       // xy = mesh uv stand-in, zw = blade uv
				float3 bladePos : TEXCOORD3;  // buffer position, before push / wind
				float3 bladeNormal : TEXCOORD4;
			};

			Varyings vert(GrassAttributes v) {
				Varyings o;
				o.positionWS = GrassVertexWS(v.positionOS.xyz, v.uv0.xy);
				o.positionCS = TransformWorldToHClip(o.positionWS);
				o.normalWS = GrassNormalWS(v.normalOS);
				o.uvs = float4(0.0, 0.0, v.uv0.xy); // xy: the unbound mesh uv
				o.bladePos = v.positionOS.xyz;
				o.bladeNormal = v.normalOS;
				return o;
			}

			float4 frag(Varyings i, FRONT_FACE_TYPE isFrontFace : FRONT_FACE_SEMANTIC) : SV_Target {
				GrassLODFade(i.positionCS);
				// The compute path turns a blade that faces away 180 degrees: same place, uv.x mirrored.
				i.uvs.z = IS_FRONT_VFACE(isFrontFace, i.uvs.z, 1.01 - i.uvs.z);
				float3 bn = i.bladeNormal; // the original lights with the raw (interpolated) buffer normal

				// cavity: light-volume alpha at the shaded point
				float lvA = PeakB_LightVolume(i.positionWS, normalize(i.normalWS)).a;
				float cav = 1.0 - PeakB_Smooth01(saturate((lvA - _CavityMapHuetightness.x) / (_CavityMapHuetightness.y - _CavityMapHuetightness.x)));

				float2 planar = i.bladePos.xz * _GlobalWorldScale;
				float2 uv1 = (_TopTriplanar1On != 0) ? planar * _TopUV1 : i.uvs.xy * _TopUV1;
				float2 uv2 = (_TopTriplanar2On != 0) ? planar * _TopUV2 : i.uvs.xy * _TopUV2;
				float m2 = GrassLayer(TEXTURE2D_ARGS(_TopTex2, sampler_TopTex2), uv2, _Flip2, _TopRemap2, _TopColor2.a);
				float m1 = GrassLayer(TEXTURE2D_ARGS(_TopTex, sampler_TopTex), uv1, _FlipTop1, _TopRemap1, _TopColor1.a);

				float hue = m1 * _TopHueShifts.x + m2 * _TopHueShifts.y + cav * _CavityMapHueShift;
				float3 col = lerp(_TopColor.rgb, _TopColor1.rgb, m1);
				col = lerp(col, _TopColor2.rgb, m2);
				col *= _Tint.rgb;
				col = lerp(col, PeakB_Hue(col, hue), _TopHueStr);

				// light volume at the blade root position
				float3 lvRgb = PeakB_SampleLightVolumeRaw(i.bladePos + bn * 2.0).rgb * _AmbienceStrength * (1.0 - _AmbienceMin) + _AmbienceMin;

				float smooth = lerp(_TopBaseSmooth, _TopSmooth1, m1);
				smooth = lerp(smooth, _TopSmooth2, m2);
				float rough = 1.0 - smooth;
				rough = clamp(rough * rough, 0.001, 1.0);

				float3 viewDir = GetWorldSpaceNormalizeViewDir(i.positionWS);
				float Dp, atten;
				float3 light = PeakB_MainLightEx(i.positionWS, bn, viewDir, rough, 0.0, 1.0, _AddSpecular, 0.0, Dp, atten);
				light += PeakB_AdditionalLights(i.positionWS, bn, smooth);
				light += lvRgb;

				// sun through the blade
				float3 L = _MainLightPosition.xyz * rsqrt(max(dot(_MainLightPosition.xyz, _MainLightPosition.xyz), 0.0));
				float3 back = _MainLightColor.rgb * saturate(dot(-L, viewDir));
				back = back * back * col * i.uvs.w * atten;

				float mask = SAMPLE_TEXTURE2D(_GrassMask, sampler_GrassMask, i.uvs.zw).r;
				return float4(col * light * mask + back, 1.0);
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
			#pragma multi_compile_fragment _ LOD_FADE_CROSSFADE

			struct Varyings { float4 positionCS : SV_POSITION; };

			Varyings vert(GrassAttributes v) {
				Varyings o;
				float3 posWS = GrassVertexWS(v.positionOS.xyz, v.uv0.xy);
				o.positionCS = PeakB_ShadowPositionCS(posWS, GrassNormalWS(v.normalOS));
				return o;
			}
			float4 frag(Varyings i) : SV_Target {
				GrassLODFade(i.positionCS);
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
			#pragma multi_compile_fragment _ LOD_FADE_CROSSFADE

			struct Varyings { float4 positionCS : SV_POSITION; };

			Varyings vert(GrassAttributes v) {
				Varyings o;
				o.positionCS = TransformWorldToHClip(GrassVertexWS(v.positionOS.xyz, v.uv0.xy));
				return o;
			}
			float4 frag(Varyings i) : SV_Target {
				GrassLODFade(i.positionCS);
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
			#pragma multi_compile_fragment _ LOD_FADE_CROSSFADE

			struct Varyings { float4 positionCS : SV_POSITION; float3 normalWS : TEXCOORD0; };

			Varyings vert(GrassAttributes v) {
				Varyings o;
				o.positionCS = TransformWorldToHClip(GrassVertexWS(v.positionOS.xyz, v.uv0.xy));
				o.normalWS = GrassNormalWS(v.normalOS);
				return o;
			}
			float4 frag(Varyings i) : SV_Target {
				GrassLODFade(i.positionCS);
				return float4(normalize(i.normalWS), 0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
