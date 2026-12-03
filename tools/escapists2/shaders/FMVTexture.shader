// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Video frame from luma (_MainTex.r) + chroma (_ChromaTex.rg) planes: BT.601 YUV -> RGB, then the
// original's XYZ->RGB and RGB->XYZ matrix pair (kept as-is). Outside 0..1 uvs it draws opaque black.
// The original's stencil block only takes Ref / ReadMask / WriteMask from properties; Comp and Pass
// are fixed (Always / Keep), and _StencilComp / _StencilOp are not used in its render state.
Shader "FMVTexture" {
	Properties {
		_MainTex ("Luminance Texture", 2D) = "black" {}
		_ChromaTex ("Chroma Texture", 2D) = "green" {}
		_StencilComp ("Stencil Comparison", Float) = 8
		_Stencil ("Stencil ID", Float) = 0
		_StencilOp ("Stencil Operation", Float) = 0
		_StencilWriteMask ("Stencil Write Mask", Float) = 255
		_StencilReadMask ("Stencil Read Mask", Float) = 255
		_ColorMask ("Color Mask", Float) = 15
	}
	SubShader {
		Tags { "CanUseSpriteAtlas"="true" "IgnoreProjector"="true" "PreviewType"="Plane" "Queue"="Transparent" "RenderType"="Transparent" }

		Pass {
			Tags { "CanUseSpriteAtlas"="true" "IgnoreProjector"="true" "PreviewType"="Plane" "Queue"="Transparent" "RenderType"="Transparent" }
			Stencil {
				Ref [_Stencil]
				ReadMask [_StencilReadMask]
				WriteMask [_StencilWriteMask]
				Comp Always
				Pass Keep
			}
			Blend SrcAlpha OneMinusSrcAlpha
			ColorMask [_ColorMask]
			ZWrite Off
			ZTest [unity_GUIZTestMode]
			Cull Off

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			float4 _MainTex_ST;
			sampler2D _ChromaTex;
			float4 _ChromaTex_ST;

			struct appdata {
				float4 vertex : POSITION;
				float2 texcoord : TEXCOORD0;
			};

			struct v2f {
				float4 pos : SV_POSITION;
				float4 uv : TEXCOORD0;   // xy = luma uv, zw = chroma uv
			};

			v2f vert (appdata v)
			{
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.uv.xy = TRANSFORM_TEX(v.texcoord, _MainTex);
				o.uv.zw = TRANSFORM_TEX(v.texcoord, _ChromaTex);
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				bool outside = (i.uv.x < 0.0) || (i.uv.y < 0.0) || (1.0 < i.uv.x) || (1.0 < i.uv.y);

				float3 yuv;
				yuv.x = tex2D(_MainTex, i.uv.xy).r - 0.0625;
				yuv.yz = tex2D(_ChromaTex, i.uv.zw).rg - 0.5;

				float3 rgb;
				rgb.r = dot(float2(1.1644, 1.7927), yuv.xz);
				rgb.g = dot(float3(1.1644, -0.2133, -0.5329), yuv.xyz);
				rgb.b = dot(float2(1.1644, 2.1124), yuv.xy);

				float3 t;
				t.x = dot(float3(3.2406, -1.5372, -0.4986), rgb);
				t.y = dot(float3(-0.9689, 1.8758, 0.0415), rgb);
				t.z = dot(float3(0.0557, -0.2040, 1.0570), rgb);

				float4 col;
				col.x = dot(float3(0.4124, 0.3576, 0.1805), t);
				col.y = dot(float3(0.2126, 0.7152, 0.0722), t);
				col.z = dot(float3(0.0193, 0.1192, 0.9502), t);
				col.w = 1.0;

				return outside ? float4(0.0, 0.0, 0.0, 1.0) : col;
			}
			ENDCG
		}
	}
}
