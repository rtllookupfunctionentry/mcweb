// "UI Extensions/UI Image Crop", translated from PEAK's D3D11 programs (built-in pipeline shader)
// for URP / WebGL 2. Vertex colour rgb with alpha 0.1, times the texture; pixels right of _XCrop
// or above (1 - _YCrop) get alpha 0.
Shader "UI Extensions/UI Image Crop" {
	Properties {
		_MainTex ("Base (RGB)", 2D) = "white" {}
		_XCrop ("X Crop", Range(0, 1)) = 1
		_YCrop ("Y Crop", Range(0, 1)) = 1
	}
	SubShader {
		Tags { "Queue"="Transparent" "IgnoreProjector"="True" "RenderType"="Transparent" }
		LOD 0

		Pass {
			Blend SrcAlpha OneMinusSrcAlpha, SrcAlpha OneMinusSrcAlpha
			ZWrite Off
			ZTest LEqual
			Cull Back
			ColorMask RGBA

			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex vert
			#pragma fragment frag
			#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

			float4 _MainTex_ST;
			float _XCrop;
			float _YCrop;
			TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);

			struct Attributes {
				float3 positionOS : POSITION;
				float4 color : COLOR;
				float2 uv : TEXCOORD0;
			};

			struct Varyings {
				float4 positionCS : SV_POSITION;
				float4 color : COLOR;
				float2 uv : TEXCOORD0;
			};

			Varyings vert(Attributes v)
			{
				Varyings o;
				o.positionCS = TransformObjectToHClip(v.positionOS);
				o.color = float4(v.color.rgb, 0.1);
				o.uv = TRANSFORM_TEX(v.uv, _MainTex);
				return o;
			}

			half4 frag(Varyings i) : SV_Target
			{
				float a = ((_YCrop >= 1.0 - i.uv.y) ? 1.0 : 0.0) * ((_XCrop >= i.uv.x) ? 1.0 : 0.0);
				return float4(i.color.rgb, a) * SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, i.uv);
			}
			ENDHLSL
		}
	}
	Fallback Off
}
