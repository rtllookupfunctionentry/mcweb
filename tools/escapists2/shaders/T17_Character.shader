// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Only the FORWARD (ForwardBase) pass has programs in the dump; FORWARD_DELTA,
// SHADOWCASTER, DEFERRED and META were not dumped and are left out.
// Bytecode notes: _EMISSION and _NORMALMAP produce the same code as without them,
// so they are not declared. The light / SH / view-dir outputs of the vertex
// program are never read by the pixel program and are skipped.
Shader "T17_Character" {
	Properties {
		_Color ("Color", Vector) = (1,1,1,1)
		_MainTex ("Albedo", 2D) = "white" {}
		_Cutoff ("Alpha Cutoff", Range(0, 1)) = 0.5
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
		Tags { "PerformanceChecks"="False" "RenderType"="Opaque" }

		Pass {
			Name "FORWARD"
			Tags { "LightMode"="ForwardBase" "PerformanceChecks"="False" "RenderType"="Opaque" "SHADOWSUPPORT"="true" }
			Blend [_SrcBlend] [_DstBlend]
			ZWrite [_ZWrite]
			ZTest LEqual
			Cull Off

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#pragma shader_feature _ _ALPHATEST_ON _ALPHAPREMULTIPLY_ON
			#pragma multi_compile __ T17_CHARACTER_UI
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;
			float4 _Color;
			float _Cutoff;
			float _Metallic;          // not a property: stays 0 unless set
			float4 _AmbientLight;
			float _AmbientIntensity;
			float4 _TileHeightTint;
			float _Highlight;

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
				float oneMinusRefl = -_Metallic * 0.779084 + 0.779084;
				float3 ambient = _AmbientLight.xyz * _AmbientIntensity;
				float4 o;
			#if defined(_ALPHAPREMULTIPLY_ON)
				float4 c = tex.wxyz * _Color.wxyz;      // x = alpha, yzw = rgb
				c.yzw = c.yzw * _TileHeightTint.xyz;
				c.yzw = oneMinusRefl * c.yzw;
				c.yzw = c.x * c.yzw;
				o.xyz = ambient * c.yzw;
				o.w = c.x * oneMinusRefl + (1.0 - oneMinusRefl);
			#else
				#if defined(_ALPHATEST_ON)
				if (tex.w * _Color.w - _Cutoff < 0.0) discard;
				#endif
				float3 c = tex.xyz * _Color.xyz;
				c = c * _TileHeightTint.xyz;
				c = oneMinusRefl * c;
				o.xyz = c * ambient;
				o.w = 1.0;
			#endif
			#if defined(T17_CHARACTER_UI)
				float pulse = min(max(cos(_Time.y + _Time.y), 0.2), 0.8);
				float3 lit = pulse * float3(0.97, 0.86, 0.4) + o.xyz;
				o.xyz = (0.0 < _Highlight) ? lit : o.xyz;
			#endif
				return o;
			}
			ENDCG
		}
	}
	//CustomEditor "EscapistsShaderGUI"
}
