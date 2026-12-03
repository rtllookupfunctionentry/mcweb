// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Only the FORWARD (ForwardBase) pass has programs in the dump; SHADOWCASTER,
// DEFERRED and META were not dumped and are left out.
// Bytecode notes: the forward pixel program is byte-for-byte the T17_Standard one
// (unlit: albedo * _Color * _TileHeightTint * (1 - reflectivity from _Metallic)
// * _AmbientLight * _AmbientIntensity). _AmbientLightOther, _AmbientIntensityOther,
// _InsideOutsideMapTexture and _Depth are not read by the forward pass.
// SHADOWS_SCREEN / VERTEXLIGHT_ON produce the same pixel code, so they are not
// declared. The original only has _ALPHABLEND_ON together with _ALPHATEST_ON.
Shader "T17_Standard_DualAmbient" {
	Properties {
		_Color ("Color", Vector) = (1,1,1,1)
		_MainTex ("Albedo", 2D) = "white" {}
		_Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
		_TileHeightTint ("Tile Height Tint", Vector) = (1,1,1,1)
		_AmbientLight ("AmbientLight", Vector) = (1,1,1,1)
		_AmbientIntensity ("AmbientIntensity", Float) = 1
		_AmbientLightOther ("AmbientLightOther", Vector) = (1,1,1,1)
		_AmbientIntensityOther ("AmbientIntensityOther", Float) = 1
		_Depth ("Depth", Float) = -1
		_InsideOutsideMapTexture ("InOutTexture", 2D) = "" {}
		[HideInInspector] _Mode ("__mode", Float) = 0
		[HideInInspector] _SrcBlend ("__src", Float) = 1
		[HideInInspector] _DstBlend ("__dst", Float) = 0
		[HideInInspector] _ZWrite ("__zw", Float) = 1
	}
	SubShader {
		Tags { "PerformanceChecks"="False" "RenderType"="Opaque" }

		Pass {
			Name "FORWARD"
			Tags { "LightMode"="ForwardBase" "PerformanceChecks"="False" "RenderType"="Opaque" "SHADOWSUPPORT"="true" }
			Blend [_SrcBlend] [_DstBlend]
			ZWrite [_ZWrite]
			ZTest LEqual
			Cull Back

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#pragma shader_feature _ALPHATEST_ON
			#pragma shader_feature _ALPHABLEND_ON
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;
			float4 _Color;
			float _Cutoff;
			float _Metallic;          // not a property: stays 0 unless set
			float4 _AmbientLight;
			float _AmbientIntensity;
			float4 _TileHeightTint;

			struct appdata {
				float4 vertex : POSITION;
				float2 uv0 : TEXCOORD0;
			};

			struct v2f {
				float4 pos : SV_POSITION;
				float2 uv : TEXCOORD0;
			};

			v2f vert (appdata v)
			{
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.uv = v.uv0 * _MainTex_ST.xy + _MainTex_ST.zw;
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				float4 t = tex2D(_MainTex, i.uv);
				#if defined(_ALPHATEST_ON)
				clip(t.a * _Color.a - _Cutoff);
				#endif
				float3 c = t.rgb * _Color.rgb;
				c = c * _TileHeightTint.rgb;
				float oneMinusReflectivity = -_Metallic * 0.779084 + 0.779084;
				c = oneMinusReflectivity * c;
				float3 ambient = _AmbientLight.rgb * _AmbientIntensity;
				float4 o;
				o.rgb = c * ambient;
				#if defined(_ALPHABLEND_ON)
				o.a = t.a * _Color.a;
				#else
				o.a = 1.0;
				#endif
				return o;
			}
			ENDCG
		}
	}
	//CustomEditor "EscapistsShaderGUI"
}
