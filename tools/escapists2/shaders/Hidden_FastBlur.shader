// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Mobile-blur based depth blur driven by BlurOptimized.cs with Graphics.Blit and fixed pass numbers.
// ALL nine passes must stay at their index:
//   0 downsample (4 taps)                 1/2 vertical/horizontal 7-tap gauss (StandardGauss)
//   3/4 vertical/horizontal SGX gauss (SgxGauss = pass offset 2)
//   5/6 vertical/horizontal gauss scaled by _DepthSoftening (run on the depth copy)
//   7 depth -> colour (depth < 0.1 becomes 1)
//   8 composite: _OrigTex vs blurred _MainTex, mixed by _BlurredDepth distance past _DistanceParams.x
Shader "Hidden/FastBlur" {
	Properties {
		_MainTex ("Base (RGB)", 2D) = "white" {}
	}
	SubShader {

	CGINCLUDE
	#include "UnityCG.cginc"

	sampler2D _MainTex;
	float4 _MainTex_TexelSize;
	float4 _Parameter;
	float _DepthSoftening;
	float4 _DistanceParams;
	sampler2D _OrigTex;
	sampler2D_float _BlurredDepth;
	sampler2D_float _CameraDepthTexture;
	sampler2D_float _LastCameraDepthTexture;

	static const float4 curve4[7] = {
		float4(0.0205, 0.0205, 0.0205, 0.0),
		float4(0.0855, 0.0855, 0.0855, 0.0),
		float4(0.232, 0.232, 0.232, 0.0),
		float4(0.324, 0.324, 0.324, 1.0),
		float4(0.232, 0.232, 0.232, 0.0),
		float4(0.0855, 0.0855, 0.0855, 0.0),
		float4(0.0205, 0.0205, 0.0205, 0.0)
	};

	struct appdata {
		float4 vertex : POSITION;
		float2 texcoord : TEXCOORD0;
	};

	// ---- pass 0: downsample
	struct v2f_tap {
		float4 pos : SV_POSITION;
		float4 uv20 : TEXCOORD0;   // xy = uv20, zw = uv21
		float4 uv22 : TEXCOORD1;   // xy = uv22, zw = uv23
	};

	v2f_tap vert4Tap (appdata v)
	{
		v2f_tap o;
		o.pos = UnityObjectToClipPos(v.vertex);
		o.uv20.xy = v.texcoord + _MainTex_TexelSize.xy;
		o.uv20.zw = v.texcoord + _MainTex_TexelSize.xy * float2(-0.5, -0.5);
		o.uv22.xy = v.texcoord + _MainTex_TexelSize.xy * float2(0.5, -0.5);
		o.uv22.zw = v.texcoord + _MainTex_TexelSize.xy * float2(-0.5, 0.5);
		return o;
	}

	float4 fragDownsample (v2f_tap i) : SV_Target
	{
		float4 color = tex2D(_MainTex, i.uv20.xy);
		color += tex2D(_MainTex, i.uv20.zw);
		color += tex2D(_MainTex, i.uv22.xy);
		color += tex2D(_MainTex, i.uv22.zw);
		return color * 0.25;
	}

	// ---- passes 1, 2, 5, 6: 7-tap gauss
	struct v2f_withBlurCoords8 {
		float4 pos : SV_POSITION;
		float4 uv : TEXCOORD0;
		float2 offs : TEXCOORD1;
	};

	v2f_withBlurCoords8 vertBlurHorizontal (appdata v)
	{
		v2f_withBlurCoords8 o;
		o.pos = UnityObjectToClipPos(v.vertex);
		o.uv = float4(v.texcoord.xy, 1.0, 1.0);
		o.offs = _MainTex_TexelSize.xy * float2(1.0, 0.0) * _Parameter.x;
		return o;
	}

	v2f_withBlurCoords8 vertBlurVertical (appdata v)
	{
		v2f_withBlurCoords8 o;
		o.pos = UnityObjectToClipPos(v.vertex);
		o.uv = float4(v.texcoord.xy, 1.0, 1.0);
		o.offs = _MainTex_TexelSize.xy * float2(0.0, 1.0) * _Parameter.x;
		return o;
	}

	float4 fragBlur8 (v2f_withBlurCoords8 i) : SV_Target
	{
		float2 netFilterWidth = i.offs;
		float2 coords = i.uv.xy - netFilterWidth * 3.0;
		float4 color = 0;
		for (int l = 0; l < 7; l++)
		{
			float4 tap = tex2D(_MainTex, coords);
			color += tap * curve4[l];
			coords += netFilterWidth;
		}
		return color;
	}

	float4 fragBlur8Depth (v2f_withBlurCoords8 i) : SV_Target
	{
		float2 netFilterWidth = i.offs * _DepthSoftening;
		float2 coords = i.uv.xy - netFilterWidth * 3.0;
		float4 color = 0;
		for (int l = 0; l < 7; l++)
		{
			float4 tap = tex2D(_MainTex, coords);
			color += tap * curve4[l];
			coords += netFilterWidth;
		}
		return color;
	}

	// ---- passes 3, 4: SGX gauss
	struct v2f_withBlurCoordsSGX {
		float4 pos : SV_POSITION;
		float2 uv : TEXCOORD0;
		float4 offs0 : TEXCOORD1;
		float4 offs1 : TEXCOORD2;
		float4 offs2 : TEXCOORD3;
	};

	v2f_withBlurCoordsSGX vertBlurVerticalSGX (appdata v)
	{
		v2f_withBlurCoordsSGX o;
		o.pos = UnityObjectToClipPos(v.vertex);
		o.uv = v.texcoord.xy;
		float offsetMagnitude = _MainTex_TexelSize.y * _Parameter.x;
		o.offs0 = v.texcoord.xyxy + offsetMagnitude * float4(0.0, -3.0, 0.0, 3.0);
		o.offs1 = v.texcoord.xyxy + offsetMagnitude * float4(0.0, -2.0, 0.0, 2.0);
		o.offs2 = v.texcoord.xyxy + offsetMagnitude * float4(0.0, -1.0, 0.0, 1.0);
		return o;
	}

	v2f_withBlurCoordsSGX vertBlurHorizontalSGX (appdata v)
	{
		v2f_withBlurCoordsSGX o;
		o.pos = UnityObjectToClipPos(v.vertex);
		o.uv = v.texcoord.xy;
		float offsetMagnitude = _MainTex_TexelSize.x * _Parameter.x;
		o.offs0 = v.texcoord.xyxy + offsetMagnitude * float4(-3.0, 0.0, 3.0, 0.0);
		o.offs1 = v.texcoord.xyxy + offsetMagnitude * float4(-2.0, 0.0, 2.0, 0.0);
		o.offs2 = v.texcoord.xyxy + offsetMagnitude * float4(-1.0, 0.0, 1.0, 0.0);
		return o;
	}

	float4 fragBlurSGX (v2f_withBlurCoordsSGX i) : SV_Target
	{
		float4 color = tex2D(_MainTex, i.uv) * curve4[3];
		color += (tex2D(_MainTex, i.offs0.xy) + tex2D(_MainTex, i.offs0.zw)) * curve4[0];
		color += (tex2D(_MainTex, i.offs1.xy) + tex2D(_MainTex, i.offs1.zw)) * curve4[1];
		color += (tex2D(_MainTex, i.offs2.xy) + tex2D(_MainTex, i.offs2.zw)) * curve4[2];
		return color;
	}

	// ---- passes 7, 8
	struct v2f_simple {
		float4 pos : SV_POSITION;
		float2 uv : TEXCOORD0;
	};

	v2f_simple vertSimple (appdata v)
	{
		v2f_simple o;
		o.pos = UnityObjectToClipPos(v.vertex);
		o.uv = v.texcoord.xy;
		return o;
	}

	float4 fragDepth (v2f_simple i) : SV_Target
	{
		float d = tex2D(_LastCameraDepthTexture, i.uv).x;
		return (d < 0.1) ? float4(1.0, 1.0, 1.0, 1.0) : d.xxxx;
	}

	float4 fragComposite (v2f_simple i) : SV_Target
	{
		float4 orig = tex2D(_OrigTex, i.uv);
		if (orig.a == 0.0)
			return float4(orig.rgb, 0.0);

		float2 uvUp = float2(0.0, 32.0 / _MainTex_TexelSize.w) + i.uv;
		float d = tex2D(_CameraDepthTexture, i.uv).x;
		float dUp = tex2D(_CameraDepthTexture, uvUp).x;
		float dist = (1.0 / (_ZBufferParams.x * d + _ZBufferParams.y)) * _ProjectionParams.z;
		if ((0.001 < d - dUp) && (_DistanceParams.x >= dist))
			return orig;

		float blurred01 = 1.0 / (_ZBufferParams.x * tex2D(_BlurredDepth, i.uv).x + _ZBufferParams.y);
		if (blurred01 * _ProjectionParams.z < _DistanceParams.x)
			return orig;
		float t = saturate((blurred01 * _ProjectionParams.z - _DistanceParams.x) * _DistanceParams.z);
		return lerp(orig, tex2D(_MainTex, i.uv), t);
	}
	ENDCG

		// Pass 0: downsample
		Pass {
			ZWrite Off
			ZTest LEqual
			Cull Off

			CGPROGRAM
			#pragma vertex vert4Tap
			#pragma fragment fragDownsample
			ENDCG
		}

		// Pass 1: vertical gauss
		Pass {
			ZWrite Off
			ZTest Always
			Cull Off

			CGPROGRAM
			#pragma vertex vertBlurVertical
			#pragma fragment fragBlur8
			ENDCG
		}

		// Pass 2: horizontal gauss
		Pass {
			ZWrite Off
			ZTest Always
			Cull Off

			CGPROGRAM
			#pragma vertex vertBlurHorizontal
			#pragma fragment fragBlur8
			ENDCG
		}

		// Pass 3: vertical SGX gauss
		Pass {
			ZWrite Off
			ZTest Always
			Cull Off

			CGPROGRAM
			#pragma vertex vertBlurVerticalSGX
			#pragma fragment fragBlurSGX
			ENDCG
		}

		// Pass 4: horizontal SGX gauss
		Pass {
			ZWrite Off
			ZTest Always
			Cull Off

			CGPROGRAM
			#pragma vertex vertBlurHorizontalSGX
			#pragma fragment fragBlurSGX
			ENDCG
		}

		// Pass 5: vertical gauss * _DepthSoftening
		Pass {
			ZWrite Off
			ZTest Off
			Cull Off

			CGPROGRAM
			#pragma vertex vertBlurVertical
			#pragma fragment fragBlur8Depth
			ENDCG
		}

		// Pass 6: horizontal gauss * _DepthSoftening
		Pass {
			ZWrite Off
			ZTest Off
			Cull Off

			CGPROGRAM
			#pragma vertex vertBlurHorizontal
			#pragma fragment fragBlur8Depth
			ENDCG
		}

		// Pass 7: depth to colour
		Pass {
			ZWrite Off
			ZTest Always
			Cull Off

			CGPROGRAM
			#pragma vertex vertSimple
			#pragma fragment fragDepth
			ENDCG
		}

		// Pass 8: composite
		Pass {
			ZWrite Off
			ZTest Always
			Cull Off

			CGPROGRAM
			#pragma vertex vertSimple
			#pragma fragment fragComposite
			ENDCG
		}
	}
}
