// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Only the FORWARD (ForwardBase) pass has programs in the dump; FORWARD_DELTA,
// SHADOWCASTER, DEFERRED and META were not dumped and are left out.
// Bytecode notes: T17_CHARACTER_MASK_HAIR and _EMISSION compile to exactly the same
// code as without them (the hair mask is always applied), so they are not declared.
// The light / SH / view-dir outputs of the vertex program are never read by the
// pixel program and are skipped.
Shader "T17_Character_Head" {
	Properties {
		_Color ("Color", Vector) = (1,1,1,1)
		_HairMaskTex ("Hair Mask", 2D) = "white" {}
		_HairTex ("Hair", 2D) = "black" {}
		_HatTex ("Hat", 2D) = "black" {}
		_UpperAccTex ("Upper Acc.", 2D) = "black" {}
		_LowerAccTex ("Lower Acc.", 2D) = "black" {}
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
			#pragma shader_feature _ALPHATEST_ON
			#pragma multi_compile __ T17_CHARACTER_UI
			#include "UnityCG.cginc"

			sampler2D _HairMaskTex;
			float4 _HairMaskTex_ST;
			sampler2D _HairTex;
			sampler2D _HatTex;
			sampler2D _UpperAccTex;
			sampler2D _LowerAccTex;
			float4 _SpecColor;        // not a property: stays 0 unless set
			float4 _Color;
			float _Cutoff;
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
				o.uv = v.uv0 * _HairMaskTex_ST.xy + _HairMaskTex_ST.zw;
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				float4 lower = tex2D(_LowerAccTex, i.uv);
				float4 upper = tex2D(_UpperAccTex, i.uv);
				float4 hair  = tex2D(_HairTex, i.uv);
				float4 mask  = tex2D(_HairMaskTex, i.uv);
				float4 hat   = tex2D(_HatTex, i.uv);
				float hairA = hair.w * mask.x;
			#if defined(_ALPHATEST_ON)
				float a = upper.w + lower.w;
				a = a + hat.w;
				a = hair.w * mask.x + a;
				if (a * _Color.w - _Cutoff < 0.0) discard;
			#endif
				float3 lowerPM = lower.xyz * lower.w;
				float3 c = -lower.w * lower.xyz + upper.xyz;
				c = upper.w * c + lowerPM;
				c = hairA * (hair.xyz - c) + c;
				c = hat.w * (hat.xyz - c) + c;
				c = c * _Color.xyz;
				c = c * _TileHeightTint.xyz;
				float oneMinusSpec = 1.0 - max(max(_SpecColor.y, _SpecColor.x), _SpecColor.z);
				c = oneMinusSpec * c;
				float3 ambient = _AmbientLight.xyz * _AmbientIntensity;
				float4 o;
				o.xyz = c * ambient;
			#if defined(T17_CHARACTER_UI)
				float pulse = min(max(cos(_Time.y + _Time.y), 0.2), 0.8);
				float3 lit = pulse * float3(0.97, 0.86, 0.4) + o.xyz;
				o.xyz = (0.0 < _Highlight) ? lit : o.xyz;
			#endif
				o.w = 1.0;
				return o;
			}
			ENDCG
		}
	}
}
