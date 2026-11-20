// Shared code for PEAK's particle / VFX Shader Graph shaders (translated from
// the game's D3D11 programs): the PEAK globals these graphs read (light
// volume, sky colours, wind sky, gloom / height fog, fog sphere), the PEAK
// sky-fog block that several graphs share, and the plain Shader Graph
// ShadowCaster / DepthOnly / DepthNormalsOnly passes of an Unlit graph.
#ifndef PEAK_PARTICLES_E_INCLUDED
#define PEAK_PARTICLES_E_INCLUDED

#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"

// ---------------------------------------------------------------------------
// PEAK globals (set by LightVolume and the game's weather / fog scripts)
// ---------------------------------------------------------------------------
float3 _GridOffset;
float  _RaySpacing;
float3 _GridRes;
float  _AmbienceStrength;
float  _AmbienceMin;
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
float  FogEnabled; // SetGlobalFloat (FogSphere.cs)

TEXTURE3D(_LightMap);     SAMPLER(sampler_LightMap);
TEXTURE2D(_WindTexture);  SAMPLER(sampler_WindTexture);
TEXTURE2D(FogTexture);    SAMPLER(samplerFogTexture);

// Shadow caster globals (URP sets these for the ShadowCaster pass).
float3 _LightDirection;
float3 _LightPosition;

// ---------------------------------------------------------------------------
// Small helpers (Shader Graph nodes as the compiler emitted them)
// ---------------------------------------------------------------------------

// smoothstep's polynomial on an already saturated value.
float PeakE_SS(float t) { return t * t * (3.0 - 2.0 * t); }

// Shader Graph "Rotate About Axis" (degrees).
float3 PeakE_RotateAboutAxisDeg(float3 v, float3 axis, float degrees)
{
    float r = degrees * 0.017453;
    float s = sin(r);
    float c = cos(r);
    float omc = 1.0 - c;
    axis = normalize(axis);
    float3x3 m = float3x3(
        omc * axis.x * axis.x + c,          omc * axis.x * axis.y - axis.z * s, omc * axis.z * axis.x + axis.y * s,
        omc * axis.x * axis.y + axis.z * s, omc * axis.y * axis.y + c,          omc * axis.y * axis.z - axis.x * s,
        omc * axis.z * axis.x - axis.y * s, omc * axis.y * axis.z + axis.x * s, omc * axis.z * axis.z + c);
    return mul(m, v);
}

// Shader Graph "Rotate" (radians) around (0.5, 0.5).
float2 PeakE_RotateUV(float2 uv, float radians)
{
    uv -= 0.5;
    float s = sin(radians);
    float c = cos(radians);
    return float2(uv.x * c + uv.y * s, -uv.x * s + uv.y * c) + 0.5;
}

// PEAK's sky gradient for a direction (SkyBottomColor -> SkyMidColor -> SkyTopColor).
// (D3D11 saturates the NaN of a zero direction to 0; the max() keeps GL away
// from NaN for the same case.)
float3 PeakE_SkyGradient(float3 dir)
{
    float y = dir.y * rsqrt(max(dot(dir, dir), 1e-20));
    float3 c = lerp(SkyBottomColor.rgb, SkyMidColor.rgb, saturate((-y - 0.5) * 0.105263 + 1.0));
    return lerp(c, SkyTopColor.rgb, saturate(-y));
}

// The baked light volume (_LightMap) at a world position.
float4 PeakE_SampleLightVolume(float3 positionWS)
{
    float3 uvw = ((positionWS - _GridOffset) / _RaySpacing + 0.5) / _GridRes;
    return SAMPLE_TEXTURE3D(_LightMap, sampler_LightMap, uvw);
}

// Main light colour divided by its largest channel.
float3 PeakE_MainLightTint()
{
    float m = max(max(_MainLightColor.g, _MainLightColor.r), _MainLightColor.b);
    return _MainLightColor.rgb / max(m, 1e-6); // the original divides by m (+0)
}

// Eye depths for soft-particle fades (Shader Graph Scene Depth "Eye" and the
// fragment's own eye depth).
float PeakE_SceneEyeDepth(float4 positionCS)
{
    float2 uv = GetNormalizedScreenSpaceUV(positionCS);
    return LinearEyeDepth(SampleSceneDepth(uv), _ZBufferParams);
}
float PeakE_FragEyeDepth(float4 positionCS)
{
    return LinearEyeDepth(positionCS.z, _ZBufferParams);
}

// Main light attenuation as the graphs read it: distance * shadow attenuation.
float PeakE_MainLightAtten(float3 positionWS)
{
    Light light = GetMainLight(TransformWorldToShadowCoord(positionWS));
    return light.distanceAttenuation * light.shadowAttenuation;
}

// ---------------------------------------------------------------------------
// PEAK sky fog (the block shared by the smoke / explosion graphs)
// positionWS, N = normalized world normal, viewDirWS = normalized
// GetWorldSpaceNormalizeViewDir, lvSample = PeakE_SampleLightVolume(positionWS + N * 2)
// (only the colour uses it), maxFogDistOffset = what the graph adds to the
// distance before dividing by MAXFOG (-50 in the smoke graphs).
// ---------------------------------------------------------------------------
struct PeakEFog
{
    float3 color;   // the fog colour
    float  amount;  // how much of it (0..1)
    float  dist;    // distance to the camera
};

PeakEFog PeakE_Fog(float3 positionWS, float3 N, float3 viewDirWS, float4 lvSample, float maxFogDistOffset)
{
    PeakEFog o;
    float3 camPos = _WorldSpaceCameraPos;
    float dist = length(positionWS - camPos);
    o.dist = dist;

    // Wind sky: a texture on a rotating sphere around the view direction.
    float skyBright = lerp(1.0, (SkyMidColor.r + SkyMidColor.g + SkyMidColor.b) * 0.333333, WindSkyBrightnessValue);
    float3 R = PeakE_RotateAboutAxisDeg(viewDirWS, WindRotationAxis, WindRotationAngle);
    float2 windUV = float2(atan2(R.x, R.z) * WindSphereScale * 0.636620, R.y * WindSphereScale) + _TimeParameters.x * WindSpeed;
    float wind = SAMPLE_TEXTURE2D_LOD(_WindTexture, sampler_WindTexture, windUV, 0).r;
    wind = lerp(wind, 0.5, PeakE_SS(saturate((abs(R.y) - 0.7) * 3.333333)));
    float windFogDist = wind * WindFogTextureDensity + WindFogDensity - 250.0;
    float3 windColor = WindTint.rgb * (lerp(1.0, wind, WindTextureInfluence) * skyBright);

    float edgeX = PeakE_SS(saturate((abs(positionWS.x) - 100.0) * 0.018182));
    float camBelow = PeakE_SS(saturate((camPos.y - positionWS.y - 10.0) * 0.02));

    // Ambient from the light volume, sky behind.
    float camLV = PeakE_SampleLightVolume(camPos + N * 2.0).a * _AmbienceStrength;
    float4 amb = lerp(_AmbienceMin, 1.0, lvSample * _AmbienceStrength);
    float3 skySquash = PeakE_SkyGradient(viewDirWS * float3(1.0, 0.5, 1.0));
    float3 fogBase = (amb.rgb - amb.a) * (1.0 - min(dist * 0.005, 1.0)) + skySquash;
    fogBase = lerp(fogBase, skySquash, edgeX);
    float3 skyView = PeakE_SkyGradient(viewDirWS);
    fogBase = lerp(fogBase, windColor * lerp(1.0, skyView, WindMixInfluence), _WeatherBlend);

    // Gloom noise.
    float az = atan2(viewDirWS.x, viewDirWS.z);
    float2 uvA = float2(az * 0.318310, viewDirWS.y * 0.5) + _TimeParameters.x * 0.01 + camPos.xy * 0.001;
    float n0 = SAMPLE_TEXTURE2D(FogTexture, samplerFogTexture, uvA).r;
    float2 uvB = viewDirWS.xz / (abs(viewDirWS.y) + 1.0) + _TimeParameters.x * 0.01;
    float fogNoise = saturate(SAMPLE_TEXTURE2D(FogTexture, samplerFogTexture, uvB * 3.0 + n0).r);
    float gp = pow(fogNoise * 2.0 + dist, 0.2) - GloomVisibiltyOffset * 0.1;
    float gNear = PeakE_SS(saturate((gp - 1.5) * 2.0)) * fogNoise;
    float gFar = PeakE_SS(saturate((gp - 0.75) * 0.8));

    float3 lightTint = PeakE_MainLightTint();
    float3 gloomColor = lerp(lightTint * 0.1 + DeepFogColor.rgb, DeepFogColor.rgb, gNear);
    gloomColor = saturate(lightTint * 0.1 + gloomColor);
    gloomColor = gloomColor - InSpace * gloomColor;

    // Height fog.
    float camH = camPos.y - HeightFogHeight;
    float camHigh = min(PeakE_SS(saturate((camH - 10.0) * 0.014286)), 1.0);
    float camAbove = PeakE_SS(saturate(camH + 0.5));
    float h = positionWS.y - HeightFogHeight;
    float s1 = PeakE_SS(saturate(fogNoise + h));
    float s10 = PeakE_SS(saturate((fogNoise + h + 10.0) * 0.05));
    float s99 = PeakE_SS(saturate((fogNoise * 99.0 + h) * 0.001001));
    float s25 = PeakE_SS(saturate((h + 25.0) * 0.028571));
    float hm = lerp(s1, s25, camHigh);
    hm = lerp(hm, s10, GloomSoften);
    hm = (1.0 - hm) * gFar;
    float w = 1.0 - s99 - hm * 0.96;
    float far500 = PeakE_SS(saturate((dist - 500.0) * 0.000667));
    hm = far500 * w + hm * 0.96;
    hm = lerp(gFar, hm, camAbove);
    float gloomAmount = hm * HeightFogAmount;

    // Safe zone.
    float camSafe = PeakE_SS(saturate((length(SafeZonePosition - camPos) - 10.0) * 0.05));
    float posSafe = min(PeakE_SS(saturate(fogNoise + length(SafeZonePosition - positionWS) - 7.0)), 1.0);
    float safe = camSafe * (1.0 - posSafe) + posSafe;
    safe = GloomSafeZoneAmount * (safe * 0.8 - 0.8) + 1.0;

    float gloomMix = (GloomSoften * (gloomAmount * safe - 1.0) + 1.0) * HeightFogAmount;
    o.color = lerp(fogBase, gloomColor, gloomMix);

    // Fog amount.
    float camLVf = PeakE_SS(saturate((lerp(_AmbienceMin, 1.0, camLV) - 0.15) * 6.666667));
    float windFog = saturate(dist / (camLVf * windFogDist + 250.0));
    float a = 1.0 - PeakE_SS(saturate((dist + maxFogDistOffset) * (1.0 / MAXFOG)));
    float b = 1.0 - a * a;
    float c = 1.0 - (a * a) * (a * a);
    float distFog = max(lerp(b, c, EXTRAFOG), 0.0);
    distFog = max(edgeX, distFog) * USEFOG;
    float cut = PeakE_SS(saturate((length(FogCutoutPosition - positionWS) - FogCutoutMin) * (1.0 / (FogCutoutMax - FogCutoutMin))));
    cut = lerp(1.0, cut, FogCutoutAmount);
    float f = lerp(distFog * cut, windFog, _WeatherBlend);
    f = camBelow * BandFogAmount + f;
    o.amount = saturate(gloomAmount * safe + f);
    return o;
}

// Alpha factor from PEAK's fog sphere (FogCenter / _FogSphereSize / FogEnabled).
float PeakE_FogSphereAlpha(float3 positionWS)
{
    float3 camPos = _WorldSpaceCameraPos;
    float nearFade = PeakE_SS(saturate((length(positionWS - camPos) - 5.0) * 0.125));
    float p = PeakE_SS(saturate((_FogSphereSize - length(positionWS - FogCenter) + 5.0) * 0.1)) - 1.0;
    float camD = _FogSphereSize - length(camPos - FogCenter);
    float camFar = PeakE_SS(saturate((camD - 70.0) * -0.025));
    float camIn = PeakE_SS(saturate((camD + 12.0) * 0.083333));
    float v = (camFar * p + 1.0) * camIn - 1.0;
    return (float)FogEnabled * (nearFade * v) + 1.0;
}

// ---------------------------------------------------------------------------
// The extra passes of an Unlit graph (no alpha clip): ShadowCaster,
// DepthOnly, DepthNormalsOnly. A graph that clips writes its own fragment
// functions on these varyings.
// ---------------------------------------------------------------------------
struct PeakEDepthAttributes
{
    float4 positionOS : POSITION;
    float3 normalOS   : NORMAL;
    float4 tangentOS  : TANGENT;
    float4 uv0        : TEXCOORD0;
    float4 color      : COLOR;
};

struct PeakEDepthVaryings
{
    float4 positionCS : SV_POSITION;
    float3 normalWS   : TEXCOORD0;
    float4 uv0        : TEXCOORD1;
    float3 positionWS : TEXCOORD2;
    float4 color      : COLOR;
};

float4 PeakE_ShadowBiasedHClip(float3 positionWS, float3 normalWS)
{
#if defined(_CASTING_PUNCTUAL_LIGHT_SHADOW)
    float3 lightDirectionWS = normalize(_LightPosition - positionWS);
#else
    float3 lightDirectionWS = _LightDirection;
#endif
    return TransformWorldToHClip(ApplyShadowBias(positionWS, normalWS, lightDirectionWS));
}

// Shader Graph's ShadowCaster vertex: z clamped to the near plane.
PeakEDepthVaryings PeakE_ShadowVert(PeakEDepthAttributes input)
{
    PeakEDepthVaryings o;
    float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
    float3 normalWS = TransformObjectToWorldNormal(input.normalOS);
    float4 positionCS = PeakE_ShadowBiasedHClip(positionWS, normalWS);
#if UNITY_REVERSED_Z
    positionCS.z = min(positionCS.z, UNITY_NEAR_CLIP_VALUE);
#else
    positionCS.z = max(positionCS.z, UNITY_NEAR_CLIP_VALUE);
#endif
    o.positionCS = positionCS;
    o.normalWS = normalWS;
    o.uv0 = float4(input.uv0.xyz, 0);
    o.positionWS = positionWS;
    o.color = input.color;
    return o;
}

// The newer ShadowCaster vertex some graphs were built with: z clamped to
// w * near plane, only for directional lights (_ShadowBias.z == 1).
PeakEDepthVaryings PeakE_ShadowVertW(PeakEDepthAttributes input)
{
    PeakEDepthVaryings o;
    float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
    float3 normalWS = TransformObjectToWorldNormal(input.normalOS);
    float4 positionCS = PeakE_ShadowBiasedHClip(positionWS, normalWS);
#if UNITY_REVERSED_Z
    float clamped = min(positionCS.z, positionCS.w * UNITY_NEAR_CLIP_VALUE);
#else
    float clamped = max(positionCS.z, positionCS.w * UNITY_NEAR_CLIP_VALUE);
#endif
    positionCS.z = (round(_ShadowBias.z) == 1.0) ? clamped : positionCS.z;
    o.positionCS = positionCS;
    o.normalWS = normalWS;
    o.uv0 = float4(input.uv0.xyz, 0);
    o.positionWS = positionWS;
    o.color = input.color;
    return o;
}

PeakEDepthVaryings PeakE_DepthVert(PeakEDepthAttributes input)
{
    PeakEDepthVaryings o;
    o.positionWS = TransformObjectToWorld(input.positionOS.xyz);
    o.positionCS = TransformWorldToHClip(o.positionWS);
    o.normalWS = TransformObjectToWorldNormal(input.normalOS);
    o.uv0 = float4(input.uv0.xyz, 0);
    o.color = input.color;
    return o;
}

half4 PeakE_ZeroFrag(PeakEDepthVaryings input) : SV_Target
{
    return 0;
}

half4 PeakE_DepthNormalsFrag(PeakEDepthVaryings input) : SV_Target
{
    return half4(normalize(input.normalWS), 0.0);
}

#endif // PEAK_PARTICLES_E_INCLUDED
