// Hidden/SC Post Effects/Fog: translated from PEAK's D3D11 programs.
// Pass 4 ("Light Scattering Composite") compiled to exactly the same fragment
// program as pass 3 in the game, so both use FragComposite here.
Shader "Hidden/SC Post Effects/Fog" {
	Properties {
	}
	HLSLINCLUDE
	#include "Assets/MCWeb/Shaders/SCPostEffects.hlsl"

	TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
	float4 _MainTex_TexelSize;
	TEXTURE2D(_AutoExposureTex);
	TEXTURE2D(_BloomTex);
	TEXTURE2D(_NoiseTex);
	TEXTURE2D(_ColorGradient);
	TEXTURE2D(_SkyboxTex);
	float4 _Threshold;        // bloom prefilter: x = threshold, yzw = knee curve
	float _SampleScale;
	int4 _SceneFogMode;       // x = fog mode (1 linear, 2 exp, 3 exp2), y = 1: radial distance, z = colour source (1 gradient, 2 skybox), w = 1: height noise
	float4 _HeightParams;     // x = height, y = camera height above it, z = k (camera inside fog), w = density
	float4 _DistanceParams;   // x = start offset, z = 1: distance fog, w = 1: height fog
	float4 _SceneFogParams;   // Unity fog params: x = density / sqrt(ln 2), y = density / ln 2, z = -1 / (end - start), w = end / (end - start)
	float4 _DensityParams;    // x = distance density, y = noise strength
	float4 _NoiseParams;      // x = noise size, y = noise speed
	float4 _FogColor;
	float4 _SkyboxParams;     // x = skybox fog amount, y/z = skybox height fade start/end
	float4 _DirLightParams;   // xyz = light direction, w = exponent
	float4 _DirLightColor;    // rgb = colour, w = intensity
	float _FarClippingPlane;
	int _SCPEFogEnabled;

	// Four taps one texel left/right/up/down.
	float4 Downsample4Tap(float2 uv)
	{
		float2 t = _MainTex_TexelSize.xy;
		float4 color = SAMPLE_TEXTURE2D(_MainTex, sampler_LinearClamp, uv + float2(-t.x, 0.0));
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_LinearClamp, uv + float2(t.x, 0.0));
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_LinearClamp, uv + float2(0.0, t.y));
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_LinearClamp, uv + float2(0.0, -t.y));
		return color * 0.25;
	}

	float4 FragPrefilter(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 color = min(Downsample4Tap(uv), 65504.0);
		color *= SAMPLE_TEXTURE2D(_AutoExposureTex, sampler_LinearClamp, uv).r;

		// Quadratic threshold
		float brightness = max(color.r, max(color.g, color.b));
		float soft = min(max(brightness - _Threshold.y, 0.0), _Threshold.z);
		soft = soft * (soft * _Threshold.w);
		return color * (max(brightness - _Threshold.x, soft) / max(brightness, 0.0001));
	}

	float4 FragDownsample(Varyings input) : SV_Target
	{
		return Downsample4Tap(input.texcoord);
	}

	float4 FragUpsample(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 d = _MainTex_TexelSize.xyxy * float4(-1.0, -1.0, 1.0, 1.0) * (_SampleScale * 0.5);
		float4 color = SAMPLE_TEXTURE2D(_MainTex, sampler_LinearClamp, uv + d.xy);
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_LinearClamp, uv + d.zy);
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_LinearClamp, uv + d.xw);
		color += SAMPLE_TEXTURE2D(_MainTex, sampler_LinearClamp, uv + d.zw);
		return color * 0.25 + SAMPLE_TEXTURE2D(_BloomTex, sampler_LinearClamp, uv);
	}

	float4 FragComposite(Varyings input) : SV_Target
	{
		float2 uv = input.texcoord;
		float4 screenColor = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, uv);

		float fogFactor = 1.0;
		float3 fogColor = 0.0;
		if (_SCPEFogEnabled != 0)
		{
			float rawDepth = SampleSceneDepth(uv);
			float linearDepth = SCPE_Linear01Depth(rawDepth);
			float3 positionWS = SCPE_WorldPosition(uv, rawDepth);
			bool isSky = linearDepth > 0.99;

			float3 toCamera = _WorldSpaceCameraPos.xyz - positionWS;
			float cameraDistanceSq = dot(toCamera, toCamera);

			// Distance fog
			float distance01 = (_SceneFogMode.y == 1) ? sqrt(cameraDistanceSq) : linearDepth * _ProjectionParams.z;
			float distanceFog = (_DistanceParams.z == 1.0) ? (distance01 - _ProjectionParams.y) * _DensityParams.x : 0.0;
			float g = distanceFog + _DistanceParams.x;

			// Height fog (Lengyel's linear half-space fog, as Unity's GlobalFog)
			float heightFog = 0.0;
			if (_DistanceParams.w == 1.0)
			{
				float heightNoise = 1.0;
				if (_SceneFogMode.w == 1)
				{
					float time = _Time.y * _NoiseParams.y;
					float noiseA = SAMPLE_TEXTURE2D(_NoiseTex, sampler_LinearRepeat, positionWS.xz * _NoiseParams.x + float2(0.0, time)).r;
					float noiseB = SAMPLE_TEXTURE2D(_NoiseTex, sampler_LinearRepeat, positionWS.xz * _NoiseParams.x * 0.8 + float2(0.0, time * 0.2)).r;
					float strength = isSky ? 0.0 : _DensityParams.y;
					heightNoise = strength * (max(noiseB, noiseA) - 1.0) + 1.0;
				}
				float FdotP = positionWS.y - _HeightParams.x;
				float c1 = _HeightParams.z * (FdotP + _HeightParams.y);
				float c2 = min(FdotP * (1.0 - 2.0 * _HeightParams.z), 0.0);
				float halfSpace = -length(toCamera * _HeightParams.w) * (c1 - c2 * c2 / abs(toCamera.y + 0.00001));
				heightFog = heightNoise * halfSpace;
			}
			g = max(heightFog + g, 0.0);

			float fog = (_SceneFogMode.x == 1) ? g * _SceneFogParams.z + _SceneFogParams.w : 0.0;
			if (_SceneFogMode.x == 2) fog = exp2(-(g * _SceneFogParams.y));
			if (_SceneFogMode.x == 3) fog = exp2(-(g * _SceneFogParams.x) * (g * _SceneFogParams.x));
			fog = saturate(fog);
			if (isSky) fog = _SkyboxParams.x * (fog - 1.0) + 1.0;

			// Skybox height fade
			float3 viewDirWS = positionWS - _WorldSpaceCameraPos.xyz;
			float skyHeight = saturate(rsqrt(dot(viewDirWS, viewDirWS)) * viewDirWS.y);
			skyHeight = saturate((skyHeight - _SkyboxParams.y) * (1.0 / (_SkyboxParams.z - _SkyboxParams.y)));
			fogFactor = saturate(skyHeight * skyHeight * (3.0 - 2.0 * skyHeight) + fog);

			// Fog colour
			float3 color = _FogColor.rgb;
			if (_SceneFogMode.z == 1) color = SAMPLE_TEXTURE2D(_ColorGradient, sampler_LinearClamp, float2(distanceFog / _FarClippingPlane, 0.0)).rgb;
			if (_SceneFogMode.z == 2) color = SAMPLE_TEXTURE2D_LOD(_SkyboxTex, sampler_LinearClamp, uv, 0).rgb;

			// Directional light scattering
			if (_DirLightColor.w > 0.0)
			{
				float3 toCameraDir = toCamera * rsqrt(cameraDistanceSq);
				float sun = min(pow(saturate(dot(-toCameraDir, _DirLightParams.xyz)), _DirLightParams.w), 1.0);
				color = lerp(color, _DirLightColor.rgb * _DirLightColor.w, sun);
			}
			fogColor = color;
		}
		return float4(lerp(fogColor, screenColor.rgb, fogFactor), screenColor.a);
	}
	ENDHLSL

	SubShader {
		LOD 0
		Pass {
			Name "Fog: Light Scattering Prefilter"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragPrefilter
			ENDHLSL
		}
		Pass {
			Name "Fog: Light Scattering Downsample"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragDownsample
			ENDHLSL
		}
		Pass {
			Name "Fog: Light Scattering Upsample"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragUpsample
			ENDHLSL
		}
		Pass {
			Name "Fog: Composite"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragComposite
			#pragma multi_compile_vertex _ _USE_DRAW_PROCEDURAL
			ENDHLSL
		}
		Pass {
			Name "Fog: Light Scattering Composite"
			Blend One Zero, One Zero
			ZWrite Off
			ZTest Always
			Cull Off
			HLSLPROGRAM
			#pragma target 3.5
			#pragma vertex Vert
			#pragma fragment FragComposite
			ENDHLSL
		}
	}
	Fallback Off
}
