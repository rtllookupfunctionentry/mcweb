// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Unity UI style: (texture + _TextureSampleAdd) * vertex colour * _Color, rect clipping, then
// alpha - 0.01 and clip(alpha - 0.01) in every variant (UNITY_UI_ALPHACLIP changes nothing in the original).
// Alpha blend factors are Zero Zero in the original (destination alpha is cleared).
// The original has no stencil block (no stencil properties).
Shader "UI/OverlayWorldUI" {
	Properties {
		[PerRendererData] _MainTex ("Sprite Texture", 2D) = "white" {}
		_Color ("Tint", Vector) = (1,1,1,1)
		[Toggle(UNITY_UI_ALPHACLIP)] _UseUIAlphaClip ("Use Alpha Clip", Float) = 0
	}
	SubShader {
		Tags { "CanUseSpriteAtlas"="true" "IgnoreProjector"="true" "PreviewType"="Plane" "Queue"="Transparent" "RenderType"="Transparent" }

		Pass {
			Name "DEFAULT"
			Tags { "CanUseSpriteAtlas"="true" "IgnoreProjector"="true" "PreviewType"="Plane" "Queue"="Transparent" "RenderType"="Transparent" }
			Blend SrcAlpha OneMinusSrcAlpha, Zero Zero
			ZWrite Off
			ZTest [unity_GUIZTestMode]
			Cull Off

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 2.0
			#include "UnityCG.cginc"
			#include "UnityUI.cginc"

			#pragma shader_feature __ UNITY_UI_ALPHACLIP
			#pragma multi_compile_local __ UNITY_UI_CLIP_RECT

			sampler2D _MainTex;
			float4 _Color;
			float4 _TextureSampleAdd;
			float4 _ClipRect;

			struct appdata_t {
				float4 vertex : POSITION;
				float4 color : COLOR;
				float2 texcoord : TEXCOORD0;
			};

			struct v2f {
				float4 vertex : SV_POSITION;
				float4 color : COLOR;
				float2 texcoord : TEXCOORD0;
				float4 worldPosition : TEXCOORD1;
			};

			v2f vert (appdata_t IN)
			{
				v2f OUT;
				OUT.vertex = UnityObjectToClipPos(IN.vertex);
				OUT.color = IN.color * _Color;
				OUT.texcoord = IN.texcoord;
				OUT.worldPosition = IN.vertex;
				return OUT;
			}

			float4 frag (v2f IN) : SV_Target
			{
				float4 color = (tex2D(_MainTex, IN.texcoord) + _TextureSampleAdd) * IN.color;
				#ifdef UNITY_UI_CLIP_RECT
				color.a *= UnityGet2DClipping(IN.worldPosition.xy, _ClipRect);
				#endif
				color.a -= 0.01;
				clip(color.a - 0.01);
				return color;
			}
			ENDCG
		}
	}
}
