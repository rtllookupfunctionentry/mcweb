// Hidden/SC Post Effects/Tilt Shift: translated from PEAK's D3D11 programs.
Shader "Hidden/SC Post Effects/Tilt Shift" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float4 _Params; // x = area size, y = area falloff, z = blur amount, w = mode (debug: 0 = horizontal, else radial)
	float _Offset;
	float _Angle;   // degrees

	static const float2 kDisc12[12] = {
		float2(-0.326212, -0.405810),
		float2(-0.840144, -0.073580),
		float2(-0.695914, 0.457137),
		float2(-0.203345, 0.620716),
		float2(0.962340, -0.194983),
		float2(0.473434, -0.480026),
		float2(0.519456, 0.767022),
		float2(0.185461, -0.893124),
		float2(0.507431, 0.064425),
		float2(0.896420, 0.412458),
		float2(-0.321940, -0.932615),
		float2(-0.791559, -0.597710)
	};

	static const float2 kDisc28[28] = {
		float2(0.624630, 0.543370),
		float2(-0.134140, -0.944880),
		float2(0.387720, -0.434750),
		float2(0.121260, -0.192820),
		float2(-0.203880, 0.111330),
		float2(0.831140, -0.292180),
		float2(0.107590, -0.578390),
		float2(0.282850, 0.790360),
		float2(-0.366220, 0.395160),
		float2(0.755910, 0.219160),
		float2(-0.526100, 0.023860),
		float2(-0.882160, -0.244710),
		float2(-0.488880, -0.293300),
		float2(0.440140, -0.085580),
		float2(0.211790, 0.513730),
		float2(0.054830, 0.957010),
		float2(-0.590010, -0.705090),
		float2(-0.800650, 0.246310),
		float2(-0.194240, -0.184020),
		float2(-0.436670, 0.767510),
		float2(0.216660, 0.116020),
		float2(0.156960, -0.856000),
		float2(-0.758210, 0.583630),
		float2(0.992840, -0.029040),
		float2(-0.222340, -0.579070),
		float2(0.550520, -0.669840),
		float2(0.464310, 0.281150),
		float2(-0.072140, 0.605540)
	};

	// smoothstep(0, 1, saturate((x - _Params.x) / _Params.y)), as in the original
	float AreaFalloff(float x)
	{
		float t = saturate((x - _Params.x) * (1.0 / _Params.y));
		return min(t * t * (3.0 - 2.0 * t), 1.0);
	}

	float HorizontalMask(float2 uv)
	{
		float angle = _Angle * 0.017453;
		float2 dir = float2(sin(-angle), cos(angle));
		float band = saturate(dot(uv - 0.5, dir) + 0.5) * 2.0 - 1.0 - _Offset;
		return AreaFalloff(min(abs(band), 1.0));
	}

	float RadialMask(float2 uv)
	{
		return AreaFalloff(length(uv * 2.0 - 1.0));
	}

	float3 Blur12(float2 uv, float radius)
	{
		float3 color = 0.0;
		[unroll] for (int i = 0; i < 12; i++)
			color += SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, kDisc12[i] * radius + uv).rgb;
		return color * 0.083333;
	}

	float3 Blur28(float2 uv, float radius)
	{
		float3 color = 0.0;
		[unroll] for (int i = 0; i < 28; i++)
			color += SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, kDisc28[i] * radius + uv).rgb;
		return color * 0.035714;
	}

	float4 FragHorizontal(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float alpha = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv).a;
		float radius = HorizontalMask(uv) * _Params.z * 0.01;
		return float4(Blur12(uv, radius), alpha);
	}

	float4 FragHorizontalHQ(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float alpha = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv).a;
		float radius = HorizontalMask(uv) * _Params.z * 0.01;
		return float4(Blur28(uv, radius), alpha);
	}

	float4 FragRadial(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float alpha = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv).a;
		float radius = RadialMask(uv) * _Params.z * 0.005;
		return float4(Blur12(uv, radius), alpha);
	}

	float4 FragRadialHQ(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float alpha = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv).a;
		float radius = RadialMask(uv) * _Params.z * 0.01;
		return float4(Blur28(uv, radius), alpha);
	}

	float4 FragDebug(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float mask = (_Params.w == 0.0) ? HorizontalMask(uv) : RadialMask(uv);
		return float4(mask.xxx, 1.0);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Tilt Shift: Horizontal"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragHorizontal
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Tilt Shift: Horizontal (HQ)"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragHorizontalHQ
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Tilt Shift: Radial"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragRadial
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Tilt Shift: Radial (HQ)"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragRadialHQ
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Tilt Shift: Debug"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragDebug
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
	}
	Fallback Off
}
