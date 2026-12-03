// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Only the FORWARD (ForwardBase) pass has programs in the dump; FORWARD_DELTA,
// SHADOWCASTER, DEFERRED and META were not dumped and are left out.
// Bytecode notes: the _Cutoff test and the _Alpha < 0.08 discard are always on
// (no _ALPHATEST_ON keyword). _EMISSION only ever appears together with
// _ALPHAPREMULTIPLY_ON and adds nothing; T17_CHARACTER_UI compiles to the same code
// as without it (no highlight in the ghost), so neither is declared.
Shader "T17_Ghost" {
	Properties {
		_Color ("Color", Vector) = (1,1,1,1)
		_MainTex ("Albedo", 2D) = "white" {}
		_Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
		_Alpha ("Transparency", Range(0, 1)) = 1
		_BumpFlip ("Normal Flip", Float) = 1
		_TileHeightTint ("Tile Height Tint", Vector) = (1,1,1,1)
		_AmbientLight ("AmbientLight", Vector) = (1,1,1,1)
		_AmbientIntensity ("AmbientIntensity", Float) = 1
		_Depth ("Depth", Float) = -1
		_CharacterStencilTexture ("Character Stencil Texture", 2D) = "" {}
		_CharacterID ("Character ID", Float) = 0
		_Highlight ("Highlight", Float) = 0
		[HideInInspector] _Mode ("__mode", Float) = 0
		[HideInInspector] _SrcBlend ("__src", Float) = 1
		[HideInInspector] _DstBlend ("__dst", Float) = 0
		[HideInInspector] _ZWrite ("__zw", Float) = 1
	}
	SubShader {
		Tags { "PerformanceChecks"="False" "RenderType"="Transparent" }

		Pass {
			Name "FORWARD"
			Tags { "LightMode"="ForwardBase" "PerformanceChecks"="False" "RenderType"="Transparent" "SHADOWSUPPORT"="true" }
			Blend [_SrcBlend] [_DstBlend]
			ZWrite [_ZWrite]
			ZTest LEqual
			Cull Off

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#pragma shader_feature _ALPHAPREMULTIPLY_ON
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;
			float4 _Color;
			float _Cutoff;
			float _Metallic;          // not a property: stays 0 unless set
			float4 _AmbientLight;
			float _AmbientIntensity;
			float4 _TileHeightTint;
			float _Alpha;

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
				o.pos = UnityObjectToClipPos(v.vertex.xyz);
				o.uv = v.uv0 * _MainTex_ST.xy + _MainTex_ST.zw;
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				float4 tex = tex2D(_MainTex, i.uv);
				if (tex.w * _Color.w - _Cutoff < 0.0) discard;
				if (_Alpha < 0.08) discard;
				float3 c = tex.xyz * _Color.xyz;
				c = c * _TileHeightTint.xyz;
				float oneMinusRefl = -_Metallic * 0.779084 + 0.779084;
				c = oneMinusRefl * c;
				float4 o;
			#if defined(_ALPHAPREMULTIPLY_ON)
				c = c * _Alpha;
				o.w = _Alpha * oneMinusRefl + (1.0 - oneMinusRefl);
			#else
				o.w = 1.0;
			#endif
				float3 ambient = _AmbientLight.xyz * _AmbientIntensity;
				o.xyz = c * ambient;
				return o;
			}
			ENDCG
		}
	}
	//CustomEditor "EscapistsShaderGUI"
}
