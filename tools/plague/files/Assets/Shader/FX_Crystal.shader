// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "FX/Crystal"
{
	Properties
	{
		_MainColor ("Main Color", Color) = (1,1,1,1)
		_Specular ("Specular", Color) = (1,1,1,1)
		_Gloss ("Gloss", Range(8,256)) = 20
		_MainTex ("Main Texture", 2D) = "white" {}
		_CubeMap ("CubeMap", Cube) = "_Skybox" {}
		_BumpMap ("Distortion Map", 2D) = "white" {}
		_NormalMap ("Normal Map", 2D) = "white" {}
		_NormalIntensity ("Normal Intensity", Range(-10,10)) = 0.73
		_DistortionIntensity ("Distortion Intensity", Range(-1,1)) = 0.73
		_Fresnel ("Fresnel", Range(0,1)) = 0.25
		_FresnelBoost ("Fresnel Boost", Float) = 4
		_EmissiveBoost ("Emissive Boost", Range(1,5)) = 2.58
		_Opacity ("Opacity", Range(0,1)) = 0.306
	}
	CGINCLUDE
	#include "UnityCG.cginc"
	float4 _LightColor0;
	float4 _MainColor;
	float4 _Specular;
	float _Gloss;
	sampler2D _MainTex;
	float4 _MainTex_ST;
	samplerCUBE _CubeMap;
	sampler2D _BumpMap;
	float4 _BumpMap_ST;
	sampler2D _NormalMap;
	float4 _NormalMap_ST;
	float _NormalIntensity;
	float _DistortionIntensity;
	float _Fresnel;
	float _FresnelBoost;
	float _EmissiveBoost;
	float _Opacity;
	sampler2D _ReflectionTex;
	struct appdata_t
	{
		float4 vertex : POSITION;
		float3 normal : NORMAL;
		float4 tangent : TANGENT;
		float2 texcoord : TEXCOORD0;
	};
	struct v2f
	{
		float4 pos : SV_POSITION;
		float4 screenPos : TEXCOORD0;
		float2 uv0 : TEXCOORD1;
		float4 tbn0 : TEXCOORD2; // tangent, binormal, normal rows + world position in w
		float4 tbn1 : TEXCOORD3;
		float4 tbn2 : TEXCOORD4;
	};
	v2f vert (appdata_t v)
	{
		v2f o;
		float3 wp = mul(unity_ObjectToWorld, v.vertex).xyz;
		o.pos = UnityObjectToClipPos(v.vertex);
		o.screenPos = ComputeGrabScreenPos(o.pos);
		o.uv0 = v.texcoord;
		float3 n = UnityObjectToWorldNormal(v.normal);
		float3 t = normalize(mul((float3x3)unity_ObjectToWorld, v.tangent.xyz));
		float3 b = cross(n, t) * v.tangent.w;
		o.tbn0 = float4(t.x, b.x, n.x, wp.x);
		o.tbn1 = float4(t.y, b.y, n.y, wp.y);
		o.tbn2 = float4(t.z, b.z, n.z, wp.z);
		return o;
	}
	float2 unpackXY (float4 t)
	{
		return float2(t.a * t.r, t.g) * 2.0 - 1.0;
	}
	float4 frag (v2f i) : SV_Target
	{
		float3 nts;
		nts.xy = unpackXY(tex2D(_NormalMap, TRANSFORM_TEX(i.uv0, _NormalMap))) * _NormalIntensity
			+ unpackXY(tex2D(_BumpMap, TRANSFORM_TEX(i.uv0, _BumpMap))) * _DistortionIntensity;
		nts.z = sqrt(1.0 - min(dot(nts.xy, nts.xy), 1.0));
		float3 N = normalize(float3(dot(i.tbn0.xyz, nts), dot(i.tbn1.xyz, nts), dot(i.tbn2.xyz, nts)));
		float3 wp = float3(i.tbn0.w, i.tbn1.w, i.tbn2.w);
		float3 V = normalize(_WorldSpaceCameraPos - wp);
		float3 L = normalize(_WorldSpaceLightPos0.xyz - wp * _WorldSpaceLightPos0.w);
		float pulse = ((_SinTime.z + 1.0) * 0.1 + 0.8) * _EmissiveBoost;
		float a = pow(1.0 - dot(pulse * V, N), 5.0);
		float fa = _Fresnel * a + (1.0 - _Fresnel);
		float b = pow(1.0 - dot(V, N), 5.0);
		float fb = (1.0 - _Fresnel) * b + _Fresnel + 1.0;
		float fres = (fb - fa) * _FresnelBoost;
		float3 col = texCUBE(_CubeMap, reflect(-V, N)).rgb * fres * tex2D(_MainTex, TRANSFORM_TEX(i.uv0, _MainTex)).rgb * _MainColor.rgb;
		col += _LightColor0.rgb * _Specular.rgb * pow(saturate(dot(N, normalize(L + V))), _Gloss);
		float3 grab = tex2D(_ReflectionTex, i.screenPos.xy / i.screenPos.w + nts.xy).rgb;
		return float4(lerp(grab, col, _Opacity), 1.0);
	}
	ENDCG
	SubShader
	{
		Tags { "Queue" = "Transparent" "IgnoreProjector" = "True" "RenderType" = "Transparent" }
		GrabPass { "_ReflectionTex" }
		Pass
		{
			Name "FORWARD"
			Tags { "LightMode" = "ForwardBase" }
			ZWrite On
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_fwdbase
			#pragma target 3.0
			ENDCG
		}
		Pass
		{
			Name "FORWARD_DELTA"
			Tags { "LightMode" = "ForwardAdd" }
			Blend One One
			ZWrite On
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile_fwdadd
			#pragma target 3.0
			ENDCG
		}
	}
	Fallback "Legacy Shaders/VertexLit"
}
