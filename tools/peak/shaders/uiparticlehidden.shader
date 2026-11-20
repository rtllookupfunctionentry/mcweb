// "UI/Particles/Hidden", translated from PEAK's D3D11 programs for URP / WebGL 2.
// The original outputs position 0 and discards every pixel (draws nothing).
Shader "UI/Particles/Hidden" {
	Properties {
	}
	SubShader {
		Tags { "Queue"="Geometry" "RenderType"="Opaque" }
		LOD 100

		Pass {
			Blend One Zero, One Zero
			ZWrite Off
			ZTest LEqual
			Cull Off
			ColorMask RGBA

			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex vert
			#pragma fragment frag
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

			struct Attributes { float4 positionOS : POSITION; };
			struct Varyings { float4 positionCS : SV_POSITION; };

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionCS = float4(0.0, 0.0, 0.0, 0.0);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				clip(-1.0);
				return half4(0.0, 0.0, 0.0, 0.0);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
