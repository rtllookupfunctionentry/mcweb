// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Two subshaders like the original: LOD 300 (Unity 5.5 Standard BRDF1, gamma
// space) and LOD 150 (Standard BRDF3 with the unity_NHxRoughness lookup).
// Only the FORWARD (ForwardBase) passes have programs in the dump;
// FORWARD_DELTA, SHADOWCASTER, DEFERRED and META were not dumped and are left out.
// Bytecode notes: this is Unity's Standard forward-base pixel program with one
// change by the game: the ambient is _AmbientLight * _AmbientIntensity (plus
// the per-pixel L0/L1 light probe SH in the LOD 300 subshader) instead of the
// vertex SH. SHADOWS_SCREEN and VERTEXLIGHT_ON only change outputs the pixel
// program never reads (shadows are off in this port), so they are not declared.
// The light probe proxy volume branch (unity_ProbeVolumeParams.x == 1) is left
// out: LPPVs are not supported on WebGL, so that branch is never taken there.
// _ShadowX / _ShadowY / _TileHeightTint are not read by the forward pass.
// _AmbientLight / _AmbientIntensity are set per renderer by the game's C#
// through MaterialPropertyBlocks (CullingObjectCollector).
// The pixel code of T17_Standard_BarsHor, T17_Standard_BarsVert and
// T17_Standard_Corner is byte-for-byte the same.
Shader "T17_Standard_BarsVert" {
	Properties {
		_Color ("Color", Vector) = (1,1,1,1)
		_MainTex ("Albedo", 2D) = "white" {}
		_Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
		_Glossiness ("Smoothness", Range(0, 1)) = 0.5
		[Gamma] _Metallic ("Metallic", Range(0, 1)) = 0
		_MetallicGlossMap ("Metallic", 2D) = "white" {}
		_Parallax ("Height Scale", Range(0.005, 0.08)) = 0.02
		_ParallaxMap ("Height Map", 2D) = "black" {}
		_OcclusionStrength ("Strength", Range(0, 1)) = 1
		_OcclusionMap ("Occlusion", 2D) = "white" {}
		_EmissionColor ("Color", Vector) = (0,0,0,1)
		_EmissionMap ("Emission", 2D) = "white" {}
		_DetailMask ("Detail Mask", 2D) = "white" {}
		_DetailAlbedoMap ("Detail Albedo x2", 2D) = "grey" {}
		_DetailNormalMapScale ("Scale", Float) = 1
		_DetailNormalMap ("Normal Map", 2D) = "bump" {}
		[Enum(UV0,0,UV1,1)] _UVSec ("UV Set for secondary textures", Float) = 0
		_ShadowX ("ShadowX", Range(-1.5, 1.5)) = 0
		_ShadowY ("ShadowY", Range(-1.5, 1.5)) = 0
		_TileHeightTint ("Tile Height Tint", Vector) = (1,1,1,1)
		_AmbientLight ("AmbientLight", Vector) = (1,1,1,1)
		_AmbientIntensity ("AmbientIntensity", Float) = 1
		[HideInInspector] _Mode ("__mode", Float) = 0
		[HideInInspector] _SrcBlend ("__src", Float) = 1
		[HideInInspector] _DstBlend ("__dst", Float) = 0
		[HideInInspector] _ZWrite ("__zw", Float) = 1
	}

	CGINCLUDE
	#include "UnityCG.cginc"
	#include "UnityLightingCommon.cginc"   // _LightColor0 (Lighting.cginc would redeclare unity_NHxRoughness)

	sampler2D _MainTex;
	float4 _MainTex_ST;
	float4 _Color;
	float _Cutoff;
	float _Metallic;
	float _Glossiness;
	float _OcclusionStrength;
	sampler2D _OcclusionMap;
	sampler2D _BumpMap;           // _NORMALMAP only (not a property)
	float _BumpScale;             // _NORMALMAP only (not a property)
	float4 _AmbientLight;         // set by the game's C# (property block)
	float _AmbientIntensity;      // set by the game's C# (property block)
	sampler2D_float unity_NHxRoughness;

	struct appdata {
		float4 vertex : POSITION;
		float3 normal : NORMAL;
		float2 uv0 : TEXCOORD0;
		#if defined(_NORMALMAP)
		float4 tangent : TANGENT;
		#endif
	};

	// Unity 5.5 DecodeHDR as the bytecode does it (gamma space)
	float3 T17DecodeHDR (float4 data, float4 hdr)
	{
		float alpha = (hdr.w == 1.0) ? data.a : 1.0;
		return data.rgb * (alpha * hdr.x);
	}

	// Unity 5.5 BoxProjectedCubemapDirection (worldRefl is normalized inside)
	float3 T17BoxProject (float3 worldRefl, float3 worldPos, float4 probePos, float4 boxMin, float4 boxMax)
	{
		float3 nrdir = worldRefl * rsqrt(dot(worldRefl, worldRefl));
		float3 rbmax = (boxMax.xyz - worldPos) / nrdir;
		float3 rbmin = (boxMin.xyz - worldPos) / nrdir;
		float3 rbminmax = (nrdir > 0.0) ? rbmax : rbmin;
		float fa = min(min(rbminmax.x, rbminmax.y), rbminmax.z);
		return nrdir * fa + (worldPos - probePos.xyz);
	}

	// ---------- LOD 300: BRDF1 ----------
	struct v2f_full {
		float4 pos : SV_POSITION;
		float2 uv : TEXCOORD0;
		float3 eyeVec : TEXCOORD1;        // world pos - camera pos (not normalized)
		float3 normalWorld : TEXCOORD2;
		float3 posWorld : TEXCOORD3;
		#if defined(_NORMALMAP)
		float3 tangentWorld : TEXCOORD4;
		float3 binormalWorld : TEXCOORD5;
		#endif
	};

	v2f_full vert_full (appdata v)
	{
		v2f_full o;
		o.pos = UnityObjectToClipPos(v.vertex);
		o.uv = v.uv0 * _MainTex_ST.xy + _MainTex_ST.zw;
		float3 posWorld = mul(unity_ObjectToWorld, v.vertex).xyz;
		o.eyeVec = posWorld - _WorldSpaceCameraPos.xyz;
		o.posWorld = posWorld;
		float3 n = mul(v.normal, (float3x3)unity_WorldToObject);
		n = n * rsqrt(dot(n, n));
		o.normalWorld = n;
		#if defined(_NORMALMAP)
		float3 t = mul((float3x3)unity_ObjectToWorld, v.tangent.xyz);
		t = t * rsqrt(dot(t, t));
		o.tangentWorld = t;
		o.binormalWorld = cross(n, t) * (v.tangent.w * unity_WorldTransformParams.w);
		#endif
		return o;
	}

	float4 frag_full (v2f_full i) : SV_Target
	{
		float4 tex = tex2D(_MainTex, i.uv);
		#if defined(_ALPHATEST_ON)
		clip(tex.a * _Color.a - _Cutoff);
		#endif
		float3 albedo = tex.rgb * _Color.rgb;
		float3 specColor = _Metallic * (albedo - 0.220916) + 0.220916;
		float oneMinusReflectivity = -_Metallic * 0.779084 + 0.779084;
		float3 diffColor = oneMinusReflectivity * albedo;

		#if defined(_NORMALMAP)
		float4 packedN = tex2D(_BumpMap, i.uv);
		#if !defined(UNITY_NO_DXT5nm)
		packedN.x *= packedN.w;     // AG-encoded (DXT5nm) like the original's .wy read
		#endif
		float2 nTS = (packedN.xy * 2.0 - 1.0) * _BumpScale;
		float nTSz = sqrt(1.0 - min(dot(nTS, nTS), 1.0));
		float3 normal = i.tangentWorld * nTS.x + i.binormalWorld * nTS.y;
		normal = i.normalWorld * nTSz + normal;
		normal = normal * rsqrt(dot(normal, normal));
		#else
		float3 normal = i.normalWorld * rsqrt(dot(i.normalWorld, i.normalWorld));
		#endif

		float rcpEyeLen = rsqrt(dot(i.eyeVec, i.eyeVec));
		float3 eyeVec = rcpEyeLen * i.eyeVec;
		float occlusion = (1.0 - _OcclusionStrength) + tex2D(_OcclusionMap, i.uv).g * _OcclusionStrength;
		float perceptualRoughness = 1.0 - _Glossiness;
		float3 reflUVW = normal * -(2.0 * dot(eyeVec, normal)) + eyeVec;

		// ambient: _AmbientLight * _AmbientIntensity + L0/L1 SH, then linear -> gamma
		float4 n1 = float4(normal, 1.0);
		float3 sh;
		sh.r = dot(unity_SHAr, n1);
		sh.g = dot(unity_SHAg, n1);
		sh.b = dot(unity_SHAb, n1);
		float3 ambient = max(_AmbientLight.rgb * _AmbientIntensity + sh, 0.0);
		ambient = max(pow(ambient, 0.416667) * 1.055 - 0.055, 0.0);

		// reflection probes
		float3 dir0 = reflUVW;
		if (unity_SpecCube0_ProbePosition.w > 0.0)
			dir0 = T17BoxProject(reflUVW, i.posWorld, unity_SpecCube0_ProbePosition, unity_SpecCube0_BoxMin, unity_SpecCube0_BoxMax);
		float mip = (-perceptualRoughness * 0.7 + 1.7) * perceptualRoughness * 6.0;
		float4 env0 = UNITY_SAMPLE_TEXCUBE_LOD(unity_SpecCube0, dir0, mip);
		float3 spec0 = T17DecodeHDR(env0, unity_SpecCube0_HDR);
		float3 env = spec0;
		if (unity_SpecCube0_BoxMin.w < 0.99999)
		{
			float3 dir1 = reflUVW;
			if (unity_SpecCube1_ProbePosition.w > 0.0)
				dir1 = T17BoxProject(reflUVW, i.posWorld, unity_SpecCube1_ProbePosition, unity_SpecCube1_BoxMin, unity_SpecCube1_BoxMax);
			float4 env1 = UNITY_SAMPLE_TEXCUBE_SAMPLER_LOD(unity_SpecCube1, unity_SpecCube0, dir1, mip);
			float3 spec1 = T17DecodeHDR(env1, unity_SpecCube1_HDR);
			env = unity_SpecCube0_BoxMin.w * (spec0 - spec1) + spec1;
		}
		float3 giSpecular = occlusion * env;

		// BRDF1_Unity_PBS (gamma space)
		float3 lightDir = _WorldSpaceLightPos0.xyz;
		float3 halfDir = -i.eyeVec * rcpEyeLen + lightDir;
		halfDir = halfDir * rsqrt(max(dot(halfDir, halfDir), 0.001));
		float nvRaw = dot(normal, -eyeVec);
		float nl = saturate(dot(normal, lightDir));
		float nh = saturate(dot(normal, halfDir));
		float lh = saturate(dot(lightDir, halfDir));
		float fd90m1 = dot((lh * lh).xx, perceptualRoughness.xx) - 0.5;
		float t = 1.0 - nl;
		float t2 = t * t; t2 = t2 * t2;
		float lightScatter = fd90m1 * (t * t2) + 1.0;
		float nv = abs(nvRaw);
		float u = 1.0 - nv;
		float u2 = u * u; u2 = u2 * u2;
		float nvPow5 = u * u2;
		float viewScatter = fd90m1 * nvPow5 + 1.0;
		float diffuseTerm = nl * (viewScatter * lightScatter);

		float roughness = perceptualRoughness * perceptualRoughness;
		float oneMinusA = -perceptualRoughness * perceptualRoughness + 1.0;
		float lambdaV = nv * oneMinusA + roughness;
		float lambdaL = nl * oneMinusA + roughness;
		float vis = nl * lambdaV + nv * lambdaL;
		vis = 0.5 / (vis + 1e-5);
		float a2 = roughness * roughness;
		float d = (nh * a2 - nh) * nh + 1.0;
		float D = (a2 * 0.31831) / (d * d + 1e-7);
		float specularTerm = vis * D;
		specularTerm = specularTerm * 3.141593;
		specularTerm = sqrt(max(specularTerm, 0.0001));
		specularTerm = nl * specularTerm;
		float surfaceReduction = -(roughness * perceptualRoughness) * 0.28 + 1.0;
		specularTerm = specularTerm * ((dot(specColor, specColor) != 0.0) ? 1.0 : 0.0);
		float grazingTerm = saturate((_Glossiness - oneMinusReflectivity) + 1.0);

		float3 giDiffuse = ambient * occlusion + diffuseTerm * _LightColor0.rgb;
		float3 specLight = specularTerm * _LightColor0.rgb;
		float w = 1.0 - lh;
		float w2 = w * w; w2 = w2 * w2;
		float lhPow5 = w * w2;
		float3 fresnel = (1.0 - specColor) * lhPow5 + specColor;
		float3 c = diffColor * giDiffuse + fresnel * specLight;
		float3 fresnelLerp = nvPow5 * (grazingTerm - specColor) + specColor;
		c = (giSpecular * surfaceReduction) * fresnelLerp + c;
		return float4(c, 1.0);
	}

	// ---------- LOD 150: BRDF3 ----------
	struct v2f_simple {
		float4 pos : SV_POSITION;
		float2 uv : TEXCOORD0;
		float3 eyeVec : TEXCOORD1;        // normalized
		float3 normalWorld : TEXCOORD2;
		#if defined(_NORMALMAP)
		float3 tangentWorld : TEXCOORD3;
		float3 binormalWorld : TEXCOORD4;
		#endif
	};

	v2f_simple vert_simple (appdata v)
	{
		v2f_simple o;
		o.pos = UnityObjectToClipPos(v.vertex);
		o.uv = v.uv0 * _MainTex_ST.xy + _MainTex_ST.zw;
		float3 posWorld = mul(unity_ObjectToWorld, v.vertex).xyz;
		float3 e = posWorld - _WorldSpaceCameraPos.xyz;
		o.eyeVec = e * rsqrt(dot(e, e));
		float3 n = mul(v.normal, (float3x3)unity_WorldToObject);
		n = n * rsqrt(dot(n, n));
		o.normalWorld = n;
		#if defined(_NORMALMAP)
		float3 t = mul((float3x3)unity_ObjectToWorld, v.tangent.xyz);
		t = t * rsqrt(dot(t, t));
		o.tangentWorld = t;
		o.binormalWorld = cross(n, t) * (v.tangent.w * unity_WorldTransformParams.w);
		#endif
		return o;
	}

	float4 frag_simple (v2f_simple i) : SV_Target
	{
		float4 tex = tex2D(_MainTex, i.uv);
		#if defined(_ALPHATEST_ON)
		clip(tex.a * _Color.a - _Cutoff);
		#endif
		float perceptualRoughness = 1.0 - _Glossiness;

		#if defined(_NORMALMAP)
		// SM2 path: no _BumpScale and no renormalize, as in the bytecode
		float4 packedN = tex2D(_BumpMap, i.uv);
		#if !defined(UNITY_NO_DXT5nm)
		packedN.x *= packedN.w;
		#endif
		float2 nTS = packedN.xy * 2.0 - 1.0;
		float3 normal = i.tangentWorld * nTS.x + i.binormalWorld * nTS.y;
		float nTSz = sqrt(1.0 - min(dot(nTS, nTS), 1.0));
		normal = i.normalWorld * nTSz + normal;
		#else
		float3 normal = i.normalWorld * rsqrt(dot(i.normalWorld, i.normalWorld));
		#endif

		float3 reflUVW = normal * -(2.0 * dot(i.eyeVec, normal)) + i.eyeVec;
		float mip = (-perceptualRoughness * 0.7 + 1.7) * perceptualRoughness * 6.0;
		float4 env0 = UNITY_SAMPLE_TEXCUBE_LOD(unity_SpecCube0, reflUVW, mip);
		float3 giSpecular = T17DecodeHDR(env0, unity_SpecCube0_HDR);
		float occlusion = tex2D(_OcclusionMap, i.uv).g;
		giSpecular = giSpecular * occlusion;

		float nvRaw = dot(-i.eyeVec, normal);
		float3 reflDir = normal * -(nvRaw + nvRaw) - i.eyeVec;
		float nv = saturate(nvRaw);
		float3 lightDir = _WorldSpaceLightPos0.xyz;
		float nl = saturate(dot(normal, lightDir));
		float3 lightCol = nl * _LightColor0.rgb;
		float2 rlPow4AndFresnel = float2(dot(reflDir, lightDir), 1.0 - nv);
		rlPow4AndFresnel = rlPow4AndFresnel * rlPow4AndFresnel;
		rlPow4AndFresnel = rlPow4AndFresnel * rlPow4AndFresnel;

		float oneMinusReflectivity = -_Metallic * 0.779084 + 0.779084;
		float grazingTerm = saturate((_Glossiness - oneMinusReflectivity) + 1.0);
		float3 specColor = _Metallic * (_Color.rgb * tex.rgb - 0.220916) + 0.220916;
		float3 diffColor = oneMinusReflectivity * (tex.rgb * _Color.rgb);
		float3 fresnel = rlPow4AndFresnel.y * (grazingTerm - specColor) + specColor;
		float lut = tex2D(unity_NHxRoughness, float2(rlPow4AndFresnel.x, perceptualRoughness)).UNITY_ATTEN_CHANNEL * 16.0;
		float3 color = lut * specColor + diffColor;
		giSpecular = giSpecular * fresnel;
		float3 giDiffuse = occlusion * (_AmbientLight.rgb * _AmbientIntensity);
		float3 c = color * lightCol + (giDiffuse * diffColor + giSpecular);
		return float4(c, 1.0);
	}
	ENDCG

	SubShader {
		Tags { "RenderType"="Opaque" }
		LOD 300

		Pass {
			Name "FORWARD"
			Tags { "LightMode"="ForwardBase" "RenderType"="Opaque" "SHADOWSUPPORT"="true" }
			Blend [_SrcBlend] [_DstBlend]
			ZWrite [_ZWrite]
			ZTest LEqual
			Cull Back

			CGPROGRAM
			#pragma vertex vert_full
			#pragma fragment frag_full
			#pragma target 3.0
			#pragma shader_feature _ALPHATEST_ON
			ENDCG
		}
	}

	SubShader {
		Tags { "PerformanceChecks"="False" "RenderType"="Fade" }
		LOD 150

		Pass {
			Name "FORWARD"
			Tags { "LightMode"="ForwardBase" "PerformanceChecks"="False" "RenderType"="Fade" "SHADOWSUPPORT"="true" }
			Blend [_SrcBlend] [_DstBlend]
			ZWrite [_ZWrite]
			ZTest LEqual
			Cull Back

			CGPROGRAM
			#pragma vertex vert_simple
			#pragma fragment frag_simple
			#pragma target 3.0
			#pragma shader_feature _ALPHATEST_ON
			ENDCG
		}
	}
}
