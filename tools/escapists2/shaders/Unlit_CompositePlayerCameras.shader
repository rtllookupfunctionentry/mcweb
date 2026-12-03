// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Used by CompositePlayerCameras.OnRenderImage: Graphics.Blit(source, destination, mat)
// (pass 0; _MainTex/source is not read). The C# sets _ActiveCameras (SetInt),
// _OffsetX/_OffsetY/_Scale (overscan of the player render textures), and per player i:
// _CamTex<i> = that player camera's targetTexture, _CamRect<i> = (combine rect x, y, 1/w, 1/h).
// _ActiveCameras is compared as an integer in the bytecode, so it is an int here.
Shader "Unlit/CompositePlayerCameras" {
	Properties {
		_CamTex0 ("Player 1 Texture", 2D) = "white" {}
		_CamTex1 ("Player 2 Texture", 2D) = "white" {}
		_CamTex2 ("Player 3 Texture", 2D) = "white" {}
		_CamTex3 ("Player 4 Texture", 2D) = "white" {}
		_CamRect0 ("Player 1 Viewport", Vector) = (0,0,0,0)
		_CamRect1 ("Player 2 Viewport", Vector) = (0,0,0,0)
		_CamRect2 ("Player 3 Viewport", Vector) = (0,0,0,0)
		_CamRect3 ("Player 4 Viewport", Vector) = (0,0,0,0)
		_ActiveCameras ("ActiveCameras", Float) = 4
		_OffsetX ("OffsetX", Float) = 0
		_OffsetY ("OffsetY", Float) = 0
		_Scale ("Scale", Float) = 1
	}
	SubShader {
		Tags { "RenderType"="Opaque" }
		LOD 100

		Pass {
			Tags { "RenderType"="Opaque" }
			ZWrite On
			ZTest LEqual
			Cull Back

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#include "UnityCG.cginc"

			sampler2D _CamTex0;
			sampler2D _CamTex1;
			sampler2D _CamTex2;
			sampler2D _CamTex3;
			float4 _CamTex0_ST;
			float4 _CamRect0;
			float4 _CamRect1;
			float4 _CamRect2;
			float4 _CamRect3;
			int _ActiveCameras;
			float _OffsetX;
			float _OffsetY;
			float _Scale;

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
				o.uv = v.uv * _CamTex0_ST.xy + _CamTex0_ST.zw;
				o.pos = UnityObjectToClipPos(v.vertex.xyz);
				return o;
			}

			float2 CamUV (float2 uv, float4 rect)
			{
				float2 p = (uv - rect.xy) * rect.zw + float2(_OffsetX, _OffsetY);
				// D3D render textures start at the top (the original's flip); GL's at the bottom.
				#if UNITY_UV_STARTS_AT_TOP
				return float2(p.x * _Scale, -p.y * _Scale + 1.0);
				#else
				return float2(p.x * _Scale, p.y * _Scale);
				#endif
			}

			float4 frag (v2f i) : SV_Target
			{
				int cam;
				int keep;
				if (_ActiveCameras == 2)
				{
					cam = (i.uv.x < 0.5) ? 0 : 1;
					keep = -1;
				}
				else
				{
					bool left = i.uv.x < 0.5;
					bool low = i.uv.y < 0.5;
					// 3 cameras: left half = 0, right half split: low = 1, high = 2
					int three = left ? 0 : (low ? 1 : 2);
					// 4 cameras: quadrants
					int four = left ? (low ? 0 : 2) : (low ? 1 : 3);
					bool is3 = _ActiveCameras == 3;
					bool is4 = _ActiveCameras == 4;
					cam = is3 ? three : four;
					keep = (is3 || is4) ? -1 : 0;
				}
				cam = cam & keep;

				if (cam == 0) return tex2D(_CamTex0, CamUV(i.uv, _CamRect0));
				if (cam == 1) return tex2D(_CamTex1, CamUV(i.uv, _CamRect1));
				if (cam == 2) return tex2D(_CamTex2, CamUV(i.uv, _CamRect2));
				if (cam == 3) return tex2D(_CamTex3, CamUV(i.uv, _CamRect3));
				return float4(0, 0, 0, 0);
			}
			ENDCG
		}
	}
}
