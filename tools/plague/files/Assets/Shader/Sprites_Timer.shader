// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Sprites/Timer"
{
	Properties
	{
		[PerRendererData] _MainTex ("Sprite Texture", 2D) = "white" {}
		_Color ("Tint", Color) = (1,1,1,1)
		_ElapsedTime ("Time", Float) = 1
		[MaterialToggle] PixelSnap ("Pixel snap", Float) = 0
		[HideInInspector] _RendererColor ("RendererColor", Color) = (1,1,1,1)
		[HideInInspector] _Flip ("Flip", Vector) = (1,1,1,1)
		[PerRendererData] _AlphaTex ("External Alpha", 2D) = "white" {}
		[PerRendererData] _EnableExternalAlpha ("Enable External Alpha", Float) = 0
	}
	SubShader
	{
		Tags { "Queue" = "Transparent" "IgnoreProjector" = "True" "RenderType" = "Transparent" "PreviewType" = "Plane" "CanUseSpriteAtlas" = "True" }
		Cull Off
		Lighting Off
		ZWrite Off
		Blend One One
		Pass
		{
			CGPROGRAM
			#pragma vertex SpriteVert
			#pragma fragment frag
			#pragma target 2.0
			#pragma multi_compile_instancing
			#pragma multi_compile _ PIXELSNAP_ON
			#pragma multi_compile _ ETC1_EXTERNAL_ALPHA
			#include "UnitySprites.cginc"
			float _ElapsedTime;
			fixed4 frag (v2f IN) : SV_Target
			{
				float2 p = IN.texcoord * 2.0 - 1.0;
				float a = atan2(p.x + 0.000796 * p.y, 0.000796 * p.x - p.y);
				float shown = ceil(saturate((a + 3.141593) * 0.159155) - _ElapsedTime);
				fixed4 c = SampleSpriteTexture(IN.texcoord) * IN.color;
				c.rgb *= c.a * shown;
				return c;
			}
			ENDCG
		}
	}
}
