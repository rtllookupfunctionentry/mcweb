// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Hidden/Amplify Color/BlendMaskLinear3d"
{
	Properties
	{
		_MainTex ("Base (RGB)", 2D) = "" {}
	}
	CGINCLUDE
		#include "UnityCG.cginc"
		sampler2D _MainTex;
		float4 _MainTex_TexelSize;
		sampler2D _RgbTex;
		sampler2D _LerpRgbTex;
		sampler2D _RgbBlendCacheTex;
		sampler2D _MaskTex;
		sampler3D _RgbTex3d;
		sampler3D _LerpRgbTex3d;
		float _lerpAmount;

		struct v2f
		{
			float4 pos : SV_POSITION;
			float4 uv : TEXCOORD0; // xy = screen, zw = mask (flipped like the source on D3D)
		};
		v2f vert (appdata_img v)
		{
			v2f o;
			o.pos = UnityObjectToClipPos(v.vertex);
			o.uv.xyz = v.texcoord.xyx;
			o.uv.w = _MainTex_TexelSize.y < 0 ? 1.0 - v.texcoord.y : v.texcoord.y;
			return o;
		}

		float3 toGamma (float3 c)
		{
			return c < 0.0031308 ? c * 12.92 : 1.055 * pow(c, 0.41666) - 0.055;
		}
		float3 toLinear (float3 c)
		{
			return c <= 0.04045 ? c * 0.0773993 : pow(c * 0.9478673 + 0.0521327, 2.4);
		}

		// 2D LUT: 32 slices of 32x32 laid out side by side.
		float4 lut2d (sampler2D lut, float3 c)
		{
			float3 uvw = c * float3(0.0302734, 0.96875, 31.0) + float3(0.00048828, 0.015625, 0.0);
		#if defined(QUALITY_MOBILE)
			float slice = floor(uvw.z + 0.5);
			return tex2D(lut, uvw.xy + float2(slice * 0.03125, 0.0));
		#else
			float f = frac(c.b * 31.0);
			float2 uv = uvw.xy + float2((uvw.z - f) * 0.03125, 0.0);
			float4 a = tex2D(lut, uv);
			float4 b = tex2D(lut, uv + float2(0.03125, 0.0));
			return lerp(a, b, f);
		#endif
		}
		float4 lut3d (sampler3D lut, float3 c)
		{
			return tex3D(lut, c * 0.96875 + 0.015625);
		}
	ENDCG
	SubShader
	{
		ZTest Always
		Cull Off
		ZWrite Off
		Pass
		{
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile QUALITY_STANDARD QUALITY_MOBILE
			float4 frag (v2f i) : SV_Target
			{
				float4 c = tex2D(_MainTex, i.uv.xy);
				float3 g = toGamma(c.rgb);
				float4 r = lerp(lut3d(_RgbTex3d, g), lut3d(_LerpRgbTex3d, g), _lerpAmount);
				r.rgb = toLinear(r.rgb);
				return lerp(c, r, tex2D(_MaskTex, i.uv.zw).r);
			}
			ENDCG
		}
		Pass
		{
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma multi_compile QUALITY_STANDARD QUALITY_MOBILE
			float4 frag (v2f i) : SV_Target
			{
				float4 c = tex2D(_MainTex, i.uv.xy);
				c = saturate(c);
				float3 g = toGamma(c.rgb);
				float4 r = lerp(lut3d(_RgbTex3d, g), lut3d(_LerpRgbTex3d, g), _lerpAmount);
				r.rgb = toLinear(r.rgb);
				return lerp(c, r, tex2D(_MaskTex, i.uv.zw).r);
			}
			ENDCG
		}
	}
	Fallback Off
}
