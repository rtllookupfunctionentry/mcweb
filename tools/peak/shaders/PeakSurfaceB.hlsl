// PeakSurfaceB.hlsl: building blocks shared by the W/Peak_* "standard surface" family
// (W/Peak_Clip, _Dither, _Glass, _GroundTransition, _Guidebook, _Rope, _Transparent,
// WavingFabric, ...) and a few GD/Peak shaders. Every function is translated from the
// game's D3D11 programs (the Shader Graph nodes PEAK's graphs are made of); the shader
// that includes this file declares its own UnityPerMaterial cbuffer and textures and
// composes these blocks in the order its own asm does.
//
// Include after Core.hlsl, Lighting.hlsl (and DeclareDepthTexture.hlsl when
// _INTERACTABLE_ON is used).

#ifndef PEAK_SURFACE_B_INCLUDED
#define PEAK_SURFACE_B_INCLUDED

// ---------------------------------------------------------------------------
// PEAK's baked light volume (set by LightVolume.SetShaderVars / LoadLightMapData).
// Globals, not per material.
TEXTURE3D(_LightMap); SAMPLER(sampler_LightMap);
// Layout in the D3D11 $Globals: _GridOffset, _RaySpacing, _GridRes, then the sample
// multiplier, then _AmbienceMin. The multiplier is read as _AmbienceStrength (the
// name the other PEAK includes use; LightVolume sets _Brightness and
// _AmbienceStrength, both default 1).
float3 _GridOffset;
float  _RaySpacing;
float3 _GridRes;
float  _AmbienceStrength;
float  _AmbienceMin;

float4 PeakB_SampleLightVolumeRaw(float3 p)
{
    float3 uvw = ((p - _GridOffset) / _RaySpacing + 0.5) / _GridRes;
    return SAMPLE_TEXTURE3D(_LightMap, sampler_LightMap, uvw);
}

// Ambient light from the volume: lerp(_AmbienceMin, 1, sample * _AmbienceStrength).
// rgb = light, a = the volume's alpha (sky visibility). The sample point is pushed
// 2 units along the normal.
float4 PeakB_LightVolume(float3 positionWS, float3 normalWS)
{
    float4 v = PeakB_SampleLightVolumeRaw(normalWS * 2.0 + positionWS) * _AmbienceStrength;
    return v * (1.0 - _AmbienceMin) + _AmbienceMin;
}

// Light volume alpha -> "in the dark" factor used to shift hues: 1 - smoothstep(0, 0.4, a)
float PeakB_DarkFactor(float lightVolumeA)
{
    float t = saturate(lightVolumeA * 2.5);
    return 1.0 - t * t * (3.0 - 2.0 * t);
}

// ---------------------------------------------------------------------------
// Small math helpers (written out because GLSL's smoothstep is undefined when
// edge0 >= edge1, and materials can have Remap = (x, x) or reversed ranges).
float PeakB_Smoothstep(float a, float b, float x)
{
    float t = saturate((x - a) * (1.0 / (b - a)));
    return t * t * (3.0 - 2.0 * t);
}

float PeakB_Smooth01(float t) // t*t*(3-2t) on an already saturated t
{
    return t * t * (3.0 - 2.0 * t);
}

// Shader Graph Hue node (Normalized): RGB -> HSV, hue += offset, HSV -> RGB
float3 PeakB_Hue(float3 c, float offset)
{
    float4 K = float4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
    float4 P = lerp(float4(c.bg, K.wz), float4(c.gb, K.xy), step(c.b, c.g));
    float4 Q = lerp(float4(P.xyw, c.r), float4(c.r, P.yzx), step(P.x, c.r));
    float D = Q.x - min(Q.w, Q.y);
    float E = 1e-10;
    float3 hsv = float3(abs(Q.z + (Q.w - Q.y) / (6.0 * D + E)), D / (Q.x + E), Q.x);
    float hue = hsv.x + offset;
    float4 K2 = float4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
    float3 P2 = abs(frac(hue.xxx + K2.xyz) * 6.0 - K2.www);
    return hsv.z * lerp(K2.xxx, saturate(P2 - K2.xxx), hsv.y);
}

// URP's AlphaClip() math (URP only defines AlphaClip with _ALPHATEST_ON; PEAK's graphs always
// clip): sharpened when alpha-to-mask is available. Same as PeakAlphaClip in PeakLighting.hlsl.
void PeakB_AlphaClip(float alpha, float cutoff)
{
    bool a2c = _AlphaToMaskAvailable != 0.0;
    bool zeroCutoff = cutoff <= 0.0;
    float dAlpha = abs(ddx(alpha)) + abs(ddy(alpha));
    float a2cAlpha = zeroCutoff ? 1.0 : saturate((alpha - cutoff - 0.5 * dAlpha) / max(dAlpha, 0.0001) + 1.0);
    clip((a2c && !zeroCutoff) ? (a2cAlpha - 0.0001) : (alpha - cutoff));
}

// Shader Graph alpha clip; discards and returns the alpha the Unlit target writes
// (raw alpha with alpha-to-mask, else 1).
float PeakB_AlphaClipOpaque(float alpha, float threshold)
{
    PeakB_AlphaClip(alpha, threshold);
    return (_AlphaToMaskAvailable != 0.0) ? alpha : 1.0;
}

// The DepthNormals pass of these graphs clips without the alpha-to-mask path.
void PeakB_ClipPlain(float alpha, float threshold)
{
    clip(alpha - threshold);
}

// ---------------------------------------------------------------------------
// Shader Graph screen position (Default mode, NDC) the way URP 17's graph code builds it.
float2 PeakB_NDC(float4 positionCS)
{
    float2 pixel;
#if UNITY_UV_STARTS_AT_TOP
    pixel = float2(positionCS.x, (_ProjectionParams.x < 0.0) ? (_ScaledScreenParams.y - positionCS.y) : positionCS.y);
#else
    pixel = float2(positionCS.x, (_ProjectionParams.x > 0.0) ? (_ScaledScreenParams.y - positionCS.y) : positionCS.y);
#endif
    float2 ndc = pixel / _ScaledScreenParams.xy;
    ndc.y = 1.0 - ndc.y;
    return ndc;
}

// Sign-keeping fractional part (the asm's ge/frc/movc pattern = HLSL fmod(x, 1))
float PeakB_FracSigned(float x)
{
    return (x >= -x) ? frac(abs(x)) : -frac(abs(x));
}

// Shader Graph Dither node as PEAK compiled it: 4x4 Bayer, thresholds (1..16)/16.
static const float PeakB_Bayer[16] = { 1, 9, 3, 11, 13, 5, 15, 7, 4, 12, 2, 10, 16, 8, 14, 6 };
float PeakB_DitherThreshold(float2 pixel)
{
    float2 p = pixel * 0.25;
    uint x = (uint)(PeakB_FracSigned(p.x) * 4.0);
    uint y = (uint)(PeakB_FracSigned(p.y) * 4.0);
    uint i = min(x + y * 4u, 15u);
    return 0.0625 * PeakB_Bayer[i];
}

// 8x8 Bayer dither used by GD/Face Cards (thresholds (1..64)/64, pixel from the screen UV with
// _ScaleBiasRt and the _ProjectionParams.x flip, as the original computes it).
static const float PeakB_Bayer8[64] = {
     1, 49, 13, 61,  4, 52, 16, 64,
    33, 17, 45, 29, 36, 20, 48, 32,
     9, 57,  5, 53, 12, 60,  8, 56,
    41, 25, 37, 21, 44, 28, 40, 24,
     3, 51, 15, 63,  2, 50, 14, 62,
    35, 19, 47, 31, 34, 18, 46, 30,
    11, 59,  7, 55, 10, 58,  6, 54,
    43, 27, 39, 23, 42, 26, 38, 22 };
// Screen pixel the way the GD graphs (Face Cards, CharacterBadges) compute it.
float2 PeakB_ScreenPixel(float4 positionCS)
{
    float2 uv = positionCS.xy / _ScaledScreenParams.xy;
    float y = uv.y * _ScaleBiasRt.x + _ScaleBiasRt.y;
    float2 pixel = float2(uv.x, 1.0 - y) * _ScaledScreenParams.xy;
    if (_ProjectionParams.x < 0.0) pixel.y = _ScaledScreenParams.y - pixel.y;
    return pixel;
}
float PeakB_Dither8Threshold(float4 positionCS)
{
    float2 p = PeakB_ScreenPixel(positionCS) * 0.125;
    uint x = (uint)(PeakB_FracSigned(p.x) * 8.0);
    uint yy = (uint)(PeakB_FracSigned(p.y) * 8.0);
    uint i = min(x + yy * 8u, 63u);
    return 0.015625 * PeakB_Bayer8[i];
}

// ---------------------------------------------------------------------------
// Texture-layer UVs. "Triplanar" in these graphs is a cheap planar pick by the normal:
// xy (scaled 0.1), zy when |n.x| >= |n.z|, xz when |n.y| >= 0.7.
float2 PeakB_PlanarUV(float3 positionWS, float3 n, float scale)
{
    float3 p = positionWS * scale;
    float2 uv = p.xy;
    uv = lerp(uv, p.zy, (abs(n.x) >= abs(n.z)) ? 1.0 : 0.0);
    uv = lerp(uv, p.xz, (abs(n.y) >= 0.7) ? 1.0 : 0.0);
    return uv;
}

// 1 - saturate(fresnel^5), fresnel = 1 - dot(n, v): the "View Dir Blend" UV offset factor
float PeakB_ViewBlend(float3 n, float3 viewDirWS)
{
    float f = 1.0 - dot(n, viewDirWS);
    float f2 = f * f;
    return 1.0 - saturate(f2 * f2 * f);
}

// One texture layer mask: pick UV (mesh / planar / top-down xz), scale, scroll, read .r,
// optional flip, remap with smoothstep, times the layer colour's alpha.
float PeakB_LayerMask(TEXTURE2D_PARAM(tex, samp), float2 uvMesh, float2 uvPlanar, float2 uvTop,
                      float triplanarOn, float topDownOn, float uvScale, float2 moveAmount,
                      float flip, float2 remap, float colorAlpha)
{
    float2 uv = (triplanarOn != 0.0) ? uvPlanar : uvMesh;
    uv = (topDownOn != 0.0) ? uvTop : uv;
    uv = uv * uvScale + _TimeParameters.x * moveAmount;
    float s = SAMPLE_TEXTURE2D(tex, samp, uv).r;
    s = (flip != 0.0) ? 1.0 - s : s;
    return PeakB_Smoothstep(remap.x, remap.y, s) * colorAlpha;
}

// ---------------------------------------------------------------------------
// PEAK's main light (from the graph): toon-stepped N.L, GGX-like highlight on a
// colour-normalised light colour, URP shadows.
//   roughness  = clamp((1 - smoothness)^2, 0.001, 1)
//   returns    lit colour (without ambient); outDp = pow(D, specularPower) for callers
//   outAtten   = shadow * distance attenuation before the clamp (some graphs reuse it)
float3 PeakB_MainLightEx(float3 positionWS, float3 n, float3 viewDirWS, float roughness,
                         float metallic, float specularPower, float addSpecular, float noShadowSpec,
                         out float outDp, out float outAtten)
{
    float3 lp = _MainLightPosition.xyz;
    float invLen = rsqrt(max(dot(lp, lp), 0.0));
    float3 L = lp * invLen;
    float3 H = normalize(lp * invLen + viewDirWS);
    float3 N = normalize(n);
    float NdotH = saturate(dot(N, H));
    float NdotL2 = saturate(2.0 * dot(N, L));

    float d = (roughness - 1.0) * (NdotH * NdotH) + 1.0;
    float D = roughness / (d * d * PI);
    float k = (1.0 - metallic) * 0.5;
    float spec = saturate(D * (1.0 - k) + k);
    float Dp = pow(D, specularPower);
    spec = Dp * addSpecular + spec;

    float3 c = _MainLightColor.rgb;
    float mx = max(max(c.y, c.x), c.z) + 1e-7;
    float3 cn = c / mx;
    float3 lightCol = cn * cn * spec * mx;

    Light mainLight = GetMainLight(TransformWorldToShadowCoord(positionWS));
    outAtten = mainLight.shadowAttenuation * mainLight.distanceAttenuation;
    float atten = clamp(outAtten, 0.01, 1.0);
    float x = min(PeakB_Smooth01(NdotL2), atten);
    float t = saturate((x - 0.45) * 9.999998);
    x = x + PeakB_Smooth01(t);
    x = max(x * 0.5, 0.01);

    outDp = Dp;
    return x * lightCol + Dp * noShadowSpec;
}

float3 PeakB_MainLight(float3 positionWS, float3 n, float3 viewDirWS, float roughness,
                       float metallic, float specularPower, float addSpecular, float noShadowSpec,
                       out float outDp)
{
    float atten;
    return PeakB_MainLightEx(positionWS, n, viewDirWS, roughness, metallic, specularPower,
                             addSpecular, noShadowSpec, outDp, atten);
}

// PEAK's per-light math for point/spot lights (the graph loops the Forward+ lights; the web
// build is plain Forward, so this walks URP's per-object light list instead).
// useShadow: the Forward+ loops of some graphs (Guidebook) leave the per-light shadow out.
float3 PeakB_AdditionalLightsEx(float3 positionWS, float3 n, float smoothness, bool useShadow)
{
    float3 sum = 0;
#if defined(_ADDITIONAL_LIGHTS)
    float3 N = normalize(n);
    float3 V = normalize(_WorldSpaceCameraPos.xyz - positionWS);
    float k = smoothness * 2.995 - 2.0;
    float inv1 = 1.0 / (1.0 - k);
    float inv105 = 1.0 / (1.05 - k);
    int count = GetAdditionalLightsCount();
    for (int i = 0; i < 8; i++)
    {
        if (i >= count) break;
        Light light = GetAdditionalLight((uint)i, positionWS);
        float a = light.distanceAttenuation;
        float att = (pow(a, 0.15) + pow(a, 0.25)) * 0.5 * (useShadow ? light.shadowAttenuation : 1.0);
        float3 col = att * light.color;
        float NdotL = dot(light.direction, N);
        float diff = PeakB_Smooth01(saturate((NdotL - 0.1) * 10.0));
        float3 R = light.direction - N * (2.0 * NdotL);
        float s = PeakB_Smooth01(saturate((dot(R, -V) - k) * inv1));
        s = min(s, 1.0) * inv105 + 0.01;
        sum += diff * col * s;
    }
#endif
    return sum;
}

float3 PeakB_AdditionalLights(float3 positionWS, float3 n, float smoothness)
{
    return PeakB_AdditionalLightsEx(positionWS, n, smoothness, true);
}

// ---------------------------------------------------------------------------
#if defined(_INTERACTABLE_ON)
// Interactable highlight: depth-edge outline + moving diagonal stripes (graph nodes:
// Scene Depth x5, Rectangle, Time). Returns the glow amount before * _Interactable.
// stripeUV: the UV the stripes run along (planar UV in most graphs, uv0 in Rope).
float PeakB_InteractableGlowUV(float4 positionCS, float2 stripeUV)
{
    float2 uv = GetNormalizedScreenSpaceUV(positionCS);
    float c  = LinearEyeDepth(SampleSceneDepth(uv), _ZBufferParams);
    float d0 = LinearEyeDepth(SampleSceneDepth(uv + float2(-0.002, -0.002)), _ZBufferParams);
    float d1 = LinearEyeDepth(SampleSceneDepth(uv + float2(-0.002,  0.002)), _ZBufferParams);
    float d2 = LinearEyeDepth(SampleSceneDepth(uv + float2( 0.002, -0.002)), _ZBufferParams);
    float d3 = LinearEyeDepth(SampleSceneDepth(uv + float2( 0.002,  0.002)), _ZBufferParams);
    float e = max(max(abs(c - d3), abs(c - d2)), max(abs(c - d1), abs(c - d0)));
    float edge = PeakB_Smooth01(saturate((e - 0.2) * 5.0));

    float2 p = stripeUV - 0.5;
    p = float2(dot(p, float2(0.707107, 0.707107)), dot(p, float2(-0.707107, 0.707107))) + 0.5;
    p = p * float2(6.0, 1.0) + float2(_TimeParameters.x, 0.0);
    p = frac(p) * 2.0 - 1.0;
    float2 r = abs(p) - float2(0.5, 1.0);
    r = 1.0 - r / max(abs(ddx(r)) + abs(ddy(r)), 1e-5);
    float stripes = saturate(min(r.y, r.x)) * 0.015 + 0.005;
    return max(edge, stripes);
}
float PeakB_InteractableGlow(float4 positionCS, float3 positionWS, float3 n)
{
    return PeakB_InteractableGlowUV(positionCS, PeakB_PlanarUV(positionWS, n, 1.0));
}
static const float3 PeakB_InteractableColor = float3(11.17937, 2.975952, 0.0);
#endif

// ---------------------------------------------------------------------------
// PEAK sky fog subgraph (used by the transparent W/Peak_* graphs, which the
// post-process fog does not reach). Globals set by DayNightManager, FogConfig,
// AmbienceManager, FogCutoutHandler, FogSafeZoneManager, LavaRising, FogSphere.
float4 SkyBottomColor;
float4 SkyMidColor;
float4 SkyTopColor;
float  WindSkyBrightnessValue;
float3 WindRotationAxis;
float  WindRotationAngle;
float  WindSphereScale;
float2 WindSpeed;
float  WindTextureInfluence;
float4 WindTint;
float  WindMixInfluence;
float  _WeatherBlend;
float4 DeepFogColor;
float  GloomVisibiltyOffset;
float  InSpace;
float  HeightFogAmount;
float  HeightFogHeight;
float  GloomSoften;
float3 SafeZonePosition;
float  GloomSafeZoneAmount;
float  FogCutoutMin;
float  FogCutoutMax;
float3 FogCutoutPosition;
float  FogCutoutAmount;
float  MAXFOG;
float  EXTRAFOG;
float  USEFOG;
float  WindFogDensity;
float  WindFogTextureDensity;
float  BandFogAmount;
float  _FogSphereSize;
float3 FogCenter;
float  FogEnabled;
#ifndef PEAKB_HAS_WIND_TEXTURE // the grass graphs declare it themselves (material property)
TEXTURE2D(_WindTexture); SAMPLER(sampler_WindTexture);
#endif
TEXTURE2D(FogTexture);   SAMPLER(samplerFogTexture);

// Shader Graph "Rotate About Axis" (degrees)
float3 PeakB_RotateAboutAxisDeg(float3 v, float3 axis, float degrees)
{
    float r = degrees * 0.017453;
    float sn = sin(r);
    float c = cos(r);
    float omc = 1.0 - c;
    axis = normalize(axis);
    float3x3 m = float3x3(
        omc * axis.x * axis.x + c,           omc * axis.x * axis.y - axis.z * sn, omc * axis.z * axis.x + axis.y * sn,
        omc * axis.x * axis.y + axis.z * sn, omc * axis.y * axis.y + c,           omc * axis.y * axis.z - axis.x * sn,
        omc * axis.z * axis.x - axis.y * sn, omc * axis.y * axis.z + axis.x * sn, omc * axis.z * axis.z + c);
    return mul(m, v);
}

// Sky gradient for a (not necessarily normalised) direction
float3 PeakB_SkyGradient(float3 dir)
{
    float y = dir.y * rsqrt(max(dot(dir, dir), 1e-20));
    float3 c = lerp(SkyBottomColor.rgb, SkyMidColor.rgb, saturate((-y - 0.5) * 0.105263 + 1.0));
    return lerp(c, SkyTopColor.rgb, saturate(-y));
}

struct PeakBFog
{
    float3 color;     // fog colour
    float  amount;    // 0..1: lerp(lit, color, amount)
    float  dist;      // distance to the camera
};

// positionWS; N = normalised normal; V = GetWorldSpaceNormalizeViewDir;
// amb = PeakB_LightVolume(positionWS, N); sunGlow adds the main light's colour around
// the sun direction (pow 11) to the fog colour; distStart = where the distance fog starts.
PeakBFog PeakB_Fog(float3 positionWS, float3 N, float3 V, float4 amb, bool sunGlow, float distStart)
{
    PeakBFog o;
    float3 camPos = _WorldSpaceCameraPos.xyz;
    float dist = length(positionWS - camPos);
    o.dist = dist;

    // wind sky: texture on a sphere around the (rotated) view direction
    float skyBright = lerp(1.0, (SkyMidColor.r + SkyMidColor.g + SkyMidColor.b) * 0.333333, WindSkyBrightnessValue);
    float3 R = PeakB_RotateAboutAxisDeg(V, WindRotationAxis, WindRotationAngle);
    float2 windUV = float2(atan2(R.x, R.z) * WindSphereScale * 0.636620, R.y * WindSphereScale) + _TimeParameters.x * WindSpeed;
    float wind = SAMPLE_TEXTURE2D_LOD(_WindTexture, sampler_WindTexture, windUV, 0).r;
    wind = lerp(wind, 0.5, PeakB_Smooth01(saturate((abs(R.y) - 0.7) * 3.333333)));
    float windFogDist = wind * WindFogTextureDensity + WindFogDensity - 250.0;
    float3 windColor = WindTint.rgb * (lerp(1.0, wind, WindTextureInfluence) * skyBright);

    float edgeX = PeakB_Smooth01(saturate((abs(positionWS.x) - 100.0) * 0.018182));
    float camBelow = PeakB_Smooth01(saturate((camPos.y - positionWS.y - 10.0) * 0.02));

    // ambient + sky behind
    float3 Vsq = V * float3(1.0, 0.5, 1.0);
    float3 skySquash = PeakB_SkyGradient(Vsq);
    float3 fogBase = (amb.rgb - amb.a) * (1.0 - min(dist * 0.005, 1.0)) + skySquash;
    if (sunGlow)
    {
        float3 lp = _MainLightPosition.xyz;
        float3 L = lp * rsqrt(max(dot(lp, lp), 0.0));
        fogBase += _MainLightColor.rgb * pow(saturate(dot(-L, Vsq)), 11.0);
    }
    fogBase = lerp(fogBase, skySquash, edgeX);
    float3 skyView = PeakB_SkyGradient(V);
    fogBase = lerp(fogBase, windColor * lerp(1.0, skyView, WindMixInfluence), _WeatherBlend);

    // gloom noise
    float az = atan2(V.x, V.z);
    float2 uvA = float2(az * 0.318310, V.y * 0.5) + _TimeParameters.x * 0.01 + camPos.xy * 0.001;
    float n0 = SAMPLE_TEXTURE2D(FogTexture, samplerFogTexture, uvA).r;
    float2 uvB = V.xz / (abs(V.y) + 1.0) + _TimeParameters.x * 0.01;
    float fogNoise = saturate(SAMPLE_TEXTURE2D(FogTexture, samplerFogTexture, uvB * 3.0 + n0).r);
    float gp = pow(fogNoise * 2.0 + dist, 0.2) - GloomVisibiltyOffset * 0.1;
    float gNear = PeakB_Smooth01(saturate((gp - 1.5) * 2.0)) * fogNoise;
    float gFar = PeakB_Smooth01(saturate((gp - 0.75) * 0.8));

    float mx = max(max(_MainLightColor.g, _MainLightColor.r), _MainLightColor.b) + 1e-7;
    float3 lightTint = _MainLightColor.rgb / mx;
    float3 gloomColor = lerp(lightTint * 0.1 + DeepFogColor.rgb, DeepFogColor.rgb, gNear);
    gloomColor = saturate(lightTint * 0.1 + gloomColor);
    gloomColor = gloomColor - InSpace * gloomColor;

    // height fog (gloom)
    float camH = camPos.y - HeightFogHeight;
    float camHigh = min(PeakB_Smooth01(saturate((camH - 10.0) * 0.014286)), 1.0);
    float camAbove = PeakB_Smooth01(saturate(camH + 0.5));
    float h = positionWS.y - HeightFogHeight;
    float s1 = PeakB_Smooth01(saturate(fogNoise + h));
    float s10 = PeakB_Smooth01(saturate((fogNoise + h + 10.0) * 0.05));
    float s99 = PeakB_Smooth01(saturate((fogNoise * 99.0 + h) * 0.001001));
    float s25 = PeakB_Smooth01(saturate((h + 25.0) * 0.028571));
    float hm = lerp(s1, s25, camHigh);
    hm = lerp(hm, s10, GloomSoften);
    hm = (1.0 - hm) * gFar;
    float w = 1.0 - s99 - hm * 0.96;
    float far500 = PeakB_Smooth01(saturate((dist - 500.0) * 0.000667));
    hm = far500 * w + hm * 0.96;
    hm = lerp(gFar, hm, camAbove);
    float gloomAmount = hm * HeightFogAmount;

    // safe zone
    float camSafe = PeakB_Smooth01(saturate((length(SafeZonePosition - camPos) - 10.0) * 0.05));
    float posSafe = min(PeakB_Smooth01(saturate(fogNoise + length(SafeZonePosition - positionWS) - 7.0)), 1.0);
    float safe = camSafe * (1.0 - posSafe) + posSafe;
    safe = GloomSafeZoneAmount * (safe * 0.8 - 0.8) + 1.0;

    float gloomMix = (GloomSoften * (gloomAmount * safe - 1.0) + 1.0) * HeightFogAmount;
    o.color = lerp(fogBase, gloomColor, gloomMix);

    // amount
    float camLV = PeakB_SampleLightVolumeRaw(camPos + N * 2.0).a * _AmbienceStrength;
    camLV = camLV * (1.0 - _AmbienceMin) + _AmbienceMin;
    float camLVf = PeakB_Smooth01(saturate((camLV - 0.15) * 6.666667));
    float windFog = saturate(dist / (camLVf * windFogDist + 250.0));
    float a = 1.0 - PeakB_Smooth01(saturate((dist - distStart) * (1.0 / MAXFOG)));
    float b = 1.0 - a * a;
    float c4 = 1.0 - (a * a) * (a * a);
    float distFog = max(lerp(b, c4, EXTRAFOG), 0.0);
    distFog = max(edgeX, distFog) * USEFOG;
    float cut = PeakB_Smooth01(saturate((length(FogCutoutPosition - positionWS) - FogCutoutMin) * (1.0 / (FogCutoutMax - FogCutoutMin))));
    cut = lerp(1.0, cut, FogCutoutAmount);
    float f = lerp(distFog * cut, windFog, _WeatherBlend);
    f = camBelow * BandFogAmount + f;
    o.amount = saturate(gloomAmount * safe + f);
    return o;
}

// Alpha factor of PEAK's fog sphere (FogCenter / _FogSphereSize / FogEnabled) with the
// 5..13 m near fade the graphs multiply in.
float PeakB_FogSphereAlpha(float3 positionWS)
{
    float3 camPos = _WorldSpaceCameraPos.xyz;
    float nearFade = PeakB_Smooth01(saturate((length(camPos - positionWS) - 5.0) * 0.125));
    float p = PeakB_Smooth01(saturate((_FogSphereSize - length(positionWS - FogCenter) + 5.0) * 0.1)) - 1.0;
    float camD = _FogSphereSize - length(camPos - FogCenter);
    float camFar = PeakB_Smooth01(saturate((camD - 70.0) * -0.025));
    float camIn = PeakB_Smooth01(saturate((camD + 12.0) * 0.083333));
    float v = (camFar * p + 1.0) * camIn - 1.0;
    return FogEnabled * (nearFade * v) + 1.0;
}

// ---------------------------------------------------------------------------
// Shadow caster position (URP's ApplyShadowBias / ApplyShadowClamping, as the graph's pass)
float3 _LightDirection;
float3 _LightPosition;

float4 PeakB_ShadowPositionCS(float3 positionWS, float3 normalWS)
{
#if defined(_CASTING_PUNCTUAL_LIGHT_SHADOW)
    float3 lightDirectionWS = normalize(_LightPosition - positionWS);
#else
    float3 lightDirectionWS = _LightDirection;
#endif
    float4 positionCS = TransformWorldToHClip(ApplyShadowBias(positionWS, normalWS, lightDirectionWS));
    return ApplyShadowClamping(positionCS);
}

#endif // PEAK_SURFACE_B_INCLUDED
