#ifndef PEAK_CHARACTER_C_INCLUDED
#define PEAK_CHARACTER_C_INCLUDED

// Helpers shared by W/Vine, W/Character, GD/FoliageGD, GD/FoliageGD-Opaque, GD/Water-GD, AntiSphere and
// InfiniteStamSphere (translated from the game's D3D11 programs). Include after PeakLighting.hlsl.
//
// Globals declared here (plain uniforms, set by the game's scripts):
//   GlobalWind  StormVisual.cs (Shader.SetGlobalFloat("GlobalWind", windIntensity)); vine / foliage wind strength
//   PlayerPos   PlayerShaderParams.cs Shader.SetGlobalVector("PlayerPos"); foliage "player squish", water foam ring
//   _TimeOfDay  DayNightManager.cs; water sky reflection strength
//
// API:
//   float4 PeakCSampleLightVolumeLod(p)          PeakSampleLightVolume() with an explicit LOD 0 (usable in vertex programs)
//   float  PeakCHash(seed)                       frac(sin(dot(seed, (12.9898, 78.233))) * 43758.55)   (Random Range / object seed)
//   float  PeakCObjectRandom()                   PeakCHash(object position xy)
//   float2 PeakCObjectScaleXY() / float3 PeakCObjectScale()   lengths of the rows of the object matrix (as the original reads it)
//   float  PeakCSimpleNoise(uv, scale)           Shader Graph Simple Noise (LegacySine hash), 3 octaves
//   float  PeakCSimplex01(v)                     2D simplex noise (Ashima / Gustavson) remapped to 0..1
//   float3 PeakCNormalFromHeight(h, posWS, nWS, strength)   Shader Graph Normal From Height (world output)
//   float  PeakCBayer8(positionCSxy)             8x8 ordered dither threshold (the graphs' own table, 1/64 steps)
//   float  PeakCTriplanarASE(tex, samp, st, posWS, nWS, tiling)   Amplify "Triplanar Sample" (red channel)

#ifndef PEAK_GLOBAL_WIND_DECLARED
#define PEAK_GLOBAL_WIND_DECLARED
float GlobalWind;
#endif

#ifndef PEAK_PLAYER_POS_DECLARED
#define PEAK_PLAYER_POS_DECLARED
float3 PlayerPos;
#endif

#ifndef PEAK_TIME_OF_DAY_DECLARED
#define PEAK_TIME_OF_DAY_DECLARED
float _TimeOfDay; // DayNightManager.cs Shader.SetGlobalFloat("_TimeOfDay"), 0..1; water sky reflection
#endif

float4 PeakCSampleLightVolumeLod(float3 p)
{
    float4 raw = SAMPLE_TEXTURE3D_LOD(_LightMap, sampler_LightMap, PeakLightVolumeUVW(p), 0) * _AmbienceStrength;
    return raw * (1.0 - _AmbienceMin) + _AmbienceMin;
}

float PeakCHash(float2 seed)
{
    return frac(sin(dot(seed, float2(12.9898, 78.233))) * 43758.55);
}

float PeakCObjectRandom()
{
    return PeakCHash(float2(UNITY_MATRIX_M._m03, UNITY_MATRIX_M._m13));
}

float3 PeakCObjectScale()
{
    return float3(length(UNITY_MATRIX_M._m00_m01_m02), length(UNITY_MATRIX_M._m10_m11_m12), length(UNITY_MATRIX_M._m20_m21_m22));
}

float2 PeakCObjectScaleXY()
{
    return float2(length(UNITY_MATRIX_M._m00_m01_m02), length(UNITY_MATRIX_M._m10_m11_m12));
}

// Simple Noise node (LegacySine hash)
float PeakCNoiseHash(float2 c)
{
    return frac(sin(dot(c, float2(12.9898, 78.233))) * 43758.5453);
}

float PeakCValueNoise(float2 uv)
{
    float2 i = floor(uv);
    float2 f = frac(uv);
    f = f * f * (3.0 - 2.0 * f);
    float r0 = PeakCNoiseHash(i);
    float r1 = PeakCNoiseHash(i + float2(1.0, 0.0));
    float r2 = PeakCNoiseHash(i + float2(0.0, 1.0));
    float r3 = PeakCNoiseHash(i + float2(1.0, 1.0));
    float bottom = lerp(r0, r1, f.x);
    float top = lerp(r2, r3, f.x);
    return lerp(bottom, top, f.y);
}

float PeakCSimpleNoise(float2 uv, float scale)
{
    float n = 0.0;
    n += PeakCValueNoise(uv * scale) * 0.125;
    n += PeakCValueNoise(uv * (scale * 0.5)) * 0.25;
    n += PeakCValueNoise(uv * (scale * 0.25)) * 0.5;
    return n;
}

// 2D simplex noise as in the foliage graphs (mod 289 permutation, 1/41 gradients), * 0.5 + 0.5
float3 PeakCMod289(float3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
float2 PeakCMod289(float2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
float3 PeakCPermute(float3 x) { return PeakCMod289((x * 34.0 + 1.0) * x); }

float PeakCSimplex01(float2 v)
{
    const float4 C = float4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
    float2 i = floor(v + dot(v, C.yy));
    float2 x0 = v - i + dot(i, C.xx);
    float2 i1 = (x0.x > x0.y) ? float2(1.0, 0.0) : float2(0.0, 1.0);
    float4 x12 = x0.xyxy + C.xxzz;
    x12.xy -= i1;
    i = PeakCMod289(i);
    float3 p = PeakCPermute(PeakCPermute(i.y + float3(0.0, i1.y, 1.0)) + i.x + float3(0.0, i1.x, 1.0));
    float3 m = max(0.5 - float3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
    m = m * m;
    m = m * m;
    float3 x = 2.0 * frac(p * C.www) - 1.0;
    float3 h = abs(x) - 0.5;
    float3 ox = floor(x + 0.5);
    float3 a0 = x - ox;
    m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
    float3 g;
    g.x = a0.x * x0.x + h.x * x0.y;
    g.yz = a0.yz * x12.xz + h.yz * x12.yw;
    return dot(m, g) * 65.0 + 0.5; // 130 * dot * 0.5 + 0.5
}

// Normal From Height node, World output (the compiler's form: normalize(|d| N - sign(d) * strength * grad))
float3 PeakCNormalFromHeight(float height, float3 positionWS, float3 normalWS, float strength)
{
    float3 dpdx = ddx(positionWS);
    float3 dpdy = ddy(positionWS);
    float3 crossX = cross(normalWS, dpdx);
    float3 crossY = cross(dpdy, normalWS);
    float d = dot(dpdx, crossY);
    float3 grad = ddx(height) * crossY + ddy(height) * crossX;
    return normalize(abs(d) * normalWS - sign(d) * strength * grad);
}

// 8x8 ordered dither (index = y * 8 + x on the pixel grid)
static const float PEAK_C_BAYER8[64] = {
     1, 49, 13, 61,  4, 52, 16, 64,
    33, 17, 45, 29, 36, 20, 48, 32,
     9, 57,  5, 53, 12, 60,  8, 56,
    41, 25, 37, 21, 44, 28, 40, 24,
     3, 51, 15, 63,  2, 50, 14, 62,
    35, 19, 47, 31, 34, 18, 46, 30,
    11, 59,  7, 55, 10, 58,  6, 54,
    43, 27, 39, 23, 42, 26, 38, 22 };

float PeakCBayer8(float2 positionCSxy)
{
    float2 px = GetNormalizedScreenSpaceUV(positionCSxy) * _ScaledScreenParams.xy;
    uint2 c = (uint2)(frac(abs(px) * 0.125) * 8.0);
    uint idx = min(c.y * 8u + c.x, 63u);
    return PEAK_C_BAYER8[idx] * 0.015625;
}

// Amplify Shader Editor "Triplanar Sample" (world space, falloff 1), red channel; the sphere shaders use it.
// st = the texture's _ST; positionWS may already carry a scroll offset.
float PeakCTriplanarASE(TEXTURE2D_PARAM(tex, samp), float4 st, float3 positionWS, float3 normalWS, float tiling)
{
    float3 proj = abs(normalWS);
    proj /= (proj.x + proj.y + proj.z) + 0.00001;
    float3 nsign = sign(normalWS);
    float2 uvX = tiling * positionWS.zy * float2(nsign.x, 1.0);
    float2 uvY = tiling * positionWS.xz * float2(nsign.y, 1.0);
    float2 uvZ = tiling * positionWS.xy * float2(-nsign.z, 1.0);
    float x = SAMPLE_TEXTURE2D(tex, samp, uvX * st.xy + st.zw).r;
    float y = SAMPLE_TEXTURE2D(tex, samp, uvY * st.xy + st.zw).r;
    float z = SAMPLE_TEXTURE2D(tex, samp, uvZ * st.xy + st.zw).r;
    return x * proj.x + y * proj.y + z * proj.z;
}

#endif // PEAK_CHARACTER_C_INCLUDED
