// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Vertical sprite "sheen" sweep: like T17_UI_ScrollImage, but the sample uv is built from the vertex uv.y only
// (u = v/_SheenScale - 2*_EffectLerp + _SheenCutoffPoint + 1 + _PositionOffset), then rotated by _Rotation degrees; output is premultiplied
// (sprite * vertex colour * _Color) with alpha * sin(_EffectLerp * 3.14) * _SheenAlpha.
// The original has no stencil block (no stencil properties). Not a UI-clipped shader (no _ClipRect).
Shader "T17_UI/T17_UI_VerticalScrollImage" {
	Properties {
		[PerRendererData] _MainTex ("Sprite Texture", 2D) = "white" {}
		_Color ("Tint", Vector) = (1,1,1,1)
		[MaterialToggle] PixelSnap ("Pixel snap", Float) = 0
		TileHeightTint ("Tile Height Tint", Vector) = (1,1,1,1)
		_AmbientLight ("AmbientLight", Vector) = (1,1,1,1)
		_AmbientIntensity ("AmbientIntensity", Float) = 1
		_EffectLerp ("Effect lerp", Range(0, 1)) = 0
		_Rotation ("Rotation", Float) = 0
		_SheenAlpha ("Sheen Alpha", Range(0, 1)) = 0.68
		_SheenScale ("Sheen Scale", Float) = 1
		_SheenCutoffPoint ("Sheen Cutoff Point", Float) = 0
		_PositionOffset ("Position Offset", Range(-1, 1)) = -0.7
	}
	SubShader {
		Tags { "CanUseSpriteAtlas"="true" "IgnoreProjector"="true" "PreviewType"="Plane" "Queue"="Transparent" "RenderType"="Transparent" }

		Pass {
			Tags { "CanUseSpriteAtlas"="true" "IgnoreProjector"="true" "PreviewType"="Plane" "Queue"="Transparent" "RenderType"="Transparent" }
			Blend One OneMinusSrcAlpha
			ZWrite Off
			ZTest Always
			Cull Off

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma shader_feature __ PIXELSNAP_ON
			#pragma multi_compile __ ETC1_EXTERNAL_ALPHA
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			sampler2D _AlphaTex;
			float4 _Color;
			float _Rotation;
			float _EffectLerp;
			float _SheenScale;
			float _SheenCutoffPoint;
			float _SheenAlpha;
			float _PositionOffset;

			struct appdata_t {
				float3 vertex : POSITION;
				float4 color : COLOR;
				float2 texcoord : TEXCOORD0;
			};

			struct v2f {
				float4 vertex : SV_POSITION;
				float4 color : COLOR;
				float2 texcoord : TEXCOORD0;
			};

			v2f vert (appdata_t IN)
			{
				v2f OUT;
				OUT.vertex = UnityObjectToClipPos(IN.vertex);
				#ifdef PIXELSNAP_ON
				OUT.vertex = UnityPixelSnap(OUT.vertex);
				#endif
				OUT.color = IN.color * _Color;

				float2 p;
				p.y = IN.texcoord.y / _SheenScale;
				p.x = (((p.y - _EffectLerp * 2.0) + _SheenCutoffPoint) + 1.0) + _PositionOffset;
				p += float2(-0.5, -0.5);
				float s, c;
				sincos(_Rotation * 0.0174532924, s, c);
				float2 r;
				r.x = dot(p, float2(c, s));
				r.y = dot(p, float2(-s, c));
				OUT.texcoord = r + 0.5;
				return OUT;
			}

			float4 frag (v2f IN) : SV_Target
			{
				float sheen = sin(_EffectLerp * 3.14) * _SheenAlpha;
				float4 color = tex2D(_MainTex, IN.texcoord);
				#ifdef ETC1_EXTERNAL_ALPHA
				color.a = tex2D(_AlphaTex, IN.texcoord).r;
				#endif
				color *= IN.color;
				float a = sheen * color.a;
				return float4(a * color.rgb, a);
			}
			ENDCG
		}
	}
}
