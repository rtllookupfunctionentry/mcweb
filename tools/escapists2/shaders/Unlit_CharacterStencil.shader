// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Drawn by CharacterStencilRenderer (command buffer) into an R8 target: writes
// _CharacterID (the C# sets CharacterID / 255) where the character texture alpha >= 0.9.
Shader "Unlit/CharacterStencil" {
	Properties {
		_CharacterTexture ("", 2D) = "" {}
		_CharacterID ("Character ID", Float) = 0
	}
	SubShader {
		Tags { "RenderType"="Opaque" }

		Pass {
			Tags { "RenderType"="Opaque" }
			ZWrite Off
			ZTest LEqual
			Cull Off

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _CharacterTexture;
			float4 _CharacterTexture_ST;
			float _CharacterID;

			struct appdata {
				float4 vertex : POSITION;
				float2 uv : TEXCOORD0;
			};

			struct v2f {
				float2 uv : TEXCOORD0;
				float4 pos : SV_POSITION;
			};

			v2f vert (appdata v)
			{
				v2f o;
				o.uv = v.uv * _CharacterTexture_ST.xy + _CharacterTexture_ST.zw;
				o.pos = UnityObjectToClipPos(v.vertex.xyz);
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				float4 t = tex2D(_CharacterTexture, i.uv);
				if (t.w < 0.9) discard;
				return _CharacterID.xxxx;
			}
			ENDCG
		}
	}
}
