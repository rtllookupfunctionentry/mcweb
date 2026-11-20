#ifndef PEAK_LIGHTING_INCLUDED
#define PEAK_LIGHTING_INCLUDED

// PEAK's shared Shader Graph lighting (translated from the game's D3D11 programs).
//
// Include after URP's Core.hlsl (in a pass, or once in HLSLINCLUDE: keyword defines come from the #pragmas either way). It includes URP's Lighting.hlsl
// (shadows, additional lights) and DeclareDepthTexture.hlsl (rim / interactable / depth fade) itself.
// Usable from any pass (ShadowCaster/DepthOnly use PeakAlphaClip).
//
// Keywords it reacts to (declare them in the pass):
//   _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE, _SHADOWS_SOFT,
//   _ADDITIONAL_LIGHTS, _ADDITIONAL_LIGHT_SHADOWS (the original only lit additional lights in Forward+;
//   the web build is plain Forward, so the same per-light math runs over GetAdditionalLight()).
//
// Globals declared here (plain uniforms, set by the game's scripts):
//   light volume (LightVolume.cs): _LightMap (3D), _GridOffset, _RaySpacing, _GridRes, _AmbienceStrength, _AmbienceMin
//   fog/sky/wind (DayNightManager, FogSphere, WindSettings, ...): see the "Fog" section; define PEAK_NO_FOG
//   before including to leave that section (its uniforms and textures) out.
//
// API (all float; positions/normals in world space, normals normalized):
//   float  PeakAlphaClip(alpha, cutoff)              URP AlphaClip(): clips, honours _AlphaToMaskAvailable
//   float  PeakSmooth01(t)                           t*t*(3-2t) (smoothstep(0,1,t) for a saturated t)
//   float3 PeakHue(rgb, offset)                      Shader Graph Hue node (Normalized)
//   float2 PeakPlanarUV(posWS, nWS, scale)           PEAK's "triplanar" UV: xy, zy if |n.x|>=|n.z|, xz if |n.y|>=0.7
//   float3 PeakViewDirWS(posWS)                      Shader Graph View Direction (normalized, ortho aware)
//   float3 PeakLightVolumeUVW(p)                     _LightMap uvw for a world position (for SAMPLE_TEXTURE3D_LOD in a vertex stage)
//   float4 PeakSampleLightVolumeRaw(p)               _LightMap(p) * _AmbienceStrength        (p = posWS + nWS*2 usually)
//   float4 PeakSampleLightVolume(p)                  lerp(_AmbienceMin, 1, raw)  (rgba)
//   float  PeakLightVolumeCavity(a)                  1 - smoothstep(0,1,saturate(a*2.5))   (dark-corner hue shift mask)
//   PeakMainLight PeakGetMainLight(posWS)            .direction (normalized), .hue (colour / max channel),
//                                                    .intensity (max channel), .color (= hue*intensity),
//                                                    .atten (shadow * distance attenuation)
//   PeakMainLight PeakGetMainLightNoShadow()         same, without shadow sampling (.atten = unity_LightData.z)
//   float  PeakWrapDiffuse(NdotL, atten)             PEAK's toon-ish wrapped diffuse (0.01..1)
//   float  PeakSpecularD(nWS, L, V, smoothness)      GGX D term, roughness = (1-s)^2 clamped to [0.001,1]
//   float3 PeakMainLightSpecular(D, metallic, specPower, addSpec, noShadowSpec, diffuse, light)
//                                                    (saturate(lerp((1-m)/2,1,D)) + pow(D,p)*add) * hue^2 * intensity * diffuse
//                                                    + pow(D,p) * noShadowSpec
//   float3 PeakAdditionalLights(posWS, nWS, smoothness)   sum of additional lights (0 without _ADDITIONAL_LIGHTS)
//   float  PeakSceneEyeDepth(screenUV)               Scene Depth node, Eye mode
//   float  PeakRim(positionCS.xy, posWS, L, smoothness)   screen-space "light behind the edge" rim factor (0..1)
//   float  PeakRimShade(atten, NdotL)                atten*NdotL*0.8+0.2 (what the rim colour is multiplied by)
//   float3 PeakInteractableGlow(positionCS.xy, posWS, nWS) orange outline+stripes emission (multiply by _Interactable)
//   PeakFogResult PeakFog(posWS, nWS, V, lvSurface, sunGlow)   see the Fog section (also PeakFogSphere)

#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"

// ---------------------------------------------------------------------------------------------
// Light volume (LightVolume.cs SetShaderVars / LoadLightMapData)
TEXTURE3D(_LightMap); SAMPLER(sampler_LightMap);
float3 _GridOffset;
float _RaySpacing;
float3 _GridRes;
float _AmbienceStrength;
float _AmbienceMin;

float3 PeakLightVolumeUVW(float3 p)
{
    return ((p - _GridOffset) / _RaySpacing + 0.5) / _GridRes;
}

float4 PeakSampleLightVolumeRaw(float3 p)
{
    return SAMPLE_TEXTURE3D(_LightMap, sampler_LightMap, PeakLightVolumeUVW(p)) * _AmbienceStrength;
}

float4 PeakSampleLightVolume(float3 p)
{
    return PeakSampleLightVolumeRaw(p) * (1.0 - _AmbienceMin) + _AmbienceMin;
}

float PeakLightVolumeCavity(float a)
{
    return 1.0 - smoothstep(0.0, 1.0, saturate(a * 2.5));
}

// ---------------------------------------------------------------------------------------------
// Small Shader Graph nodes

// URP AlphaClip (alpha clipping is always on in PEAK's graphs).
float PeakAlphaClip(float alpha, float cutoff)
{
    bool a2c = _AlphaToMaskAvailable != 0.0;
    bool zeroCutoff = cutoff <= 0.0;
    float dAlpha = abs(ddx(alpha)) + abs(ddy(alpha));
    float a2cAlpha = zeroCutoff ? 1.0 : saturate((alpha - cutoff - 0.5 * dAlpha) / max(dAlpha, 0.0001) + 1.0);
    clip((a2c && !zeroCutoff) ? (a2cAlpha - 0.0001) : (alpha - cutoff));
    return a2c ? a2cAlpha : alpha;
}

float PeakSmooth01(float t) // smoothstep(0, 1, t) for an already saturated t
{
    return t * t * (3.0 - 2.0 * t);
}

// Hue node, Normalized mode.
float3 PeakHue(float3 c, float offset)
{
    float4 K = float4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
    float4 P = lerp(float4(c.bg, K.wz), float4(c.gb, K.xy), step(c.b, c.g));
    float4 Q = lerp(float4(P.xyw, c.r), float4(c.r, P.yzx), step(P.x, c.r));
    float D = Q.x - min(Q.w, Q.y);
    float E = 1e-10;
    float3 hsv = float3(abs(Q.z + (Q.w - Q.y) / (6.0 * D + E)), D / (Q.x + E), Q.x);
    float hue = hsv.x + offset;
    float4 K2 = float4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
    float3 P2 = abs(frac(hue + K2.xyz) * 6.0 - K2.www);
    return hsv.z * lerp(K2.xxx, saturate(P2 - K2.xxx), hsv.y);
}

float2 PeakPlanarUV(float3 positionWS, float3 normalWS, float scale)
{
    float3 p = positionWS * scale;
    float2 uv = p.xy;
    uv = lerp(uv, p.zy, abs(normalWS.x) >= abs(normalWS.z) ? 1.0 : 0.0);
    uv = lerp(uv, p.xz, abs(normalWS.y) >= 0.7 ? 1.0 : 0.0);
    return uv;
}

float3 PeakViewDirWS(float3 positionWS)
{
    return GetWorldSpaceNormalizeViewDir(positionWS);
}

float PeakSceneEyeDepth(float2 screenUV)
{
    return LinearEyeDepth(SampleSceneDepth(screenUV), _ZBufferParams);
}

// ---------------------------------------------------------------------------------------------
// Main light

struct PeakMainLight
{
    float3 direction;
    float3 hue;
    float intensity;
    float3 color;
    float atten;
};

PeakMainLight PeakGetMainLight(float3 positionWS)
{
    PeakMainLight o;
    Light l = GetMainLight(TransformWorldToShadowCoord(positionWS));
    o.direction = SafeNormalize(_MainLightPosition.xyz);
    o.intensity = max(max(_MainLightColor.g, _MainLightColor.r), _MainLightColor.b) + 1e-10;
    o.hue = _MainLightColor.rgb / o.intensity;
    o.color = o.hue * o.intensity;
    o.atten = l.shadowAttenuation * l.distanceAttenuation;
    return o;
}

PeakMainLight PeakGetMainLightNoShadow()
{
    PeakMainLight o;
    Light l = GetMainLight();
    o.direction = SafeNormalize(_MainLightPosition.xyz);
    o.intensity = max(max(_MainLightColor.g, _MainLightColor.r), _MainLightColor.b) + 1e-10;
    o.hue = _MainLightColor.rgb / o.intensity;
    o.color = o.hue * o.intensity;
    o.atten = l.distanceAttenuation;
    return o;
}

float PeakWrapDiffuse(float NdotL, float atten)
{
    float d = min(clamp(atten, 0.01, 1.0), smoothstep(0.0, 1.0, saturate(NdotL + NdotL)));
    d = (d + smoothstep(0.45, 0.55, d)) * 0.5;
    return max(d, 0.01);
}

float PeakSpecularD(float3 normalWS, float3 lightDir, float3 viewDir, float smoothness)
{
    float3 H = SafeNormalize(lightDir + viewDir);
    float NdotH = saturate(dot(normalWS, H));
    float r = 1.0 - smoothness;
    float a = clamp(r * r, 0.001, 1.0);
    float d = NdotH * NdotH * (a - 1.0) + 1.0;
    return a / (d * d * PI);
}

float3 PeakMainLightSpecular(float D, float metallic, float specularPower, float addSpecular, float noShadowSpec,
                             float diffuse, PeakMainLight light)
{
    float k = (1.0 - metallic) * 0.5;
    float specPow = pow(D, specularPower);
    float s = saturate(D * (1.0 - k) + k) + specPow * addSpecular;
    return s * light.hue * light.hue * light.intensity * diffuse + specPow * noShadowSpec;
}

// ---------------------------------------------------------------------------------------------
// Additional lights (Forward+ loop in the original)

float3 PeakAdditionalLights(float3 positionWS, float3 normalWS, float smoothness)
{
    float3 sum = 0;
#if defined(_ADDITIONAL_LIGHTS)
    float3 V = SafeNormalize(_WorldSpaceCameraPos.xyz - positionWS);
    float edge = smoothness * 2.995 - 2.0;
    float invRange = 1.0 / (1.05 - edge);
    uint count = (uint)GetAdditionalLightsCount();
    half4 shadowMask = half4(1, 1, 1, 1);
    [loop] for (uint li = 0u; li < 8u; li++) // URP's per-object light limit is 8
    {
        if (li >= count) break;
        Light l = GetAdditionalLight(li, positionWS, shadowMask);
        float dist = l.distanceAttenuation;
        float atten = (pow(dist, 0.15) + pow(dist, 0.25)) * 0.5 * l.shadowAttenuation;
        float NdotL = dot(l.direction, normalWS);
        float facing = smoothstep(0.1, 0.2, NdotL);
        float3 R = l.direction - 2.0 * NdotL * normalWS;
        float spec = min(smoothstep(edge, 1.0, dot(R, -V)), 1.0) * invRange + 0.01;
        sum += facing * (atten * l.color) * spec;
    }
#endif
    return sum;
}

// ---------------------------------------------------------------------------------------------
// Rim: offsets the screen position towards the light (in view space, 0.07 / max(distance, 20))
// and compares scene depths; where the neighbour is much farther the edge is lit.

float PeakRim(float2 positionCSxy, float3 positionWS, float3 lightDir, float smoothness)
{
    float dist = max(length(_WorldSpaceCameraPos.xyz - positionWS), 20.0);
    float3 lightVS = SafeNormalize(TransformWorldToViewDir(lightDir, false));
    float2 screenUV = GetNormalizedScreenSpaceUV(positionCSxy);
    float2 offsetUV = screenUV + lightVS.xy * 0.07 / dist;
    float depthDiff = PeakSceneEyeDepth(offsetUV) - PeakSceneEyeDepth(screenUV);
    float rim = smoothstep(1.0 - smoothness, 1.0, depthDiff);
    return saturate((smoothness * 0.7 + 0.3) * rim);
}

float PeakRimShade(float atten, float NdotL)
{
    return atten * NdotL * 0.8 + 0.2;
}

// ---------------------------------------------------------------------------------------------
// Interactable highlight (_INTERACTABLE_ON): depth-edge outline plus moving diagonal stripes.

float3 PeakInteractableGlow(float2 positionCSxy, float3 positionWS, float3 normalWS)
{
    float2 uv = GetNormalizedScreenSpaceUV(positionCSxy);
    float c = PeakSceneEyeDepth(uv);
    float d1 = PeakSceneEyeDepth(uv + float2(-0.002, -0.002));
    float d2 = PeakSceneEyeDepth(uv + float2(-0.002, 0.002));
    float d3 = PeakSceneEyeDepth(uv + float2(0.002, -0.002));
    float d4 = PeakSceneEyeDepth(uv + float2(0.002, 0.002));
    float diff = max(max(abs(c - d1), abs(c - d2)), max(abs(c - d3), abs(c - d4)));
    float outline = smoothstep(0.2, 0.4, diff);

    float2 p = PeakPlanarUV(positionWS, normalWS, 1.0) - 0.5;
    p = float2(dot(p, float2(0.707107, 0.707107)), dot(p, float2(-0.707107, 0.707107))) + 0.5; // Rotate 45 deg
    p = p * float2(6.0, 1.0) + float2(_TimeParameters.x, 0.0);
    float2 d = abs(frac(p) * 2.0 - 1.0) - float2(0.5, 1.0); // Rectangle node
    d = 1.0 - d / max(abs(ddx(d)) + abs(ddy(d)), 0.00001);
    float stripes = saturate(min(d.x, d.y));

    float glow = max(outline, stripes * 0.015 + 0.005);
    return glow * float3(11.17937, 2.975952, 0.0);
}

// ---------------------------------------------------------------------------------------------
// Fog (PEAK's fog sub graph: distance fog, wind/weather fog, height "gloom" fog with the deep fog colour,
// fog cut-out zones, safe zones, the X-band past |x| > 100). Globals come from DayNightManager, FogConfig,
// WindSettings/WindZone, FogSphere, FogCutout, Gloom/SafeZone scripts.
//
//   PeakFogResult PeakFog(posWS, nWS, V, lvSurface, sunGlow)
//     V = PeakViewDirWS(posWS); lvSurface = PeakSampleLightVolume(posWS + nWS*2) (rgba);
//     sunGlow = true adds pow(dot(-L, V*(1,.5,1)), 11) * main light to the fog base colour (some graphs have it).
//     .color = fog colour, .amount = 0..1. Apply as lerp(color, fog.color, fog.amount).
//   float PeakFogSphere(posWS)   FogSphere (FogEnabled/_FogSphereSize/FogCenter): 1 outside the effect
//   float PeakWindNoise(V)       _WindTexture sampled on the rotated view sphere
//   float PeakFogNoise(V)        FogTexture double sample
//   float3 PeakSkyGradient(dir)  SkyBottom/Mid/TopColor gradient by -normalize(dir).y

float RimFresnelIntensity; // DayNightManager ShaderParams.RimFresnel

#ifndef PEAK_NO_FOG
TEXTURE2D(FogTexture); SAMPLER(samplerFogTexture);
TEXTURE2D(_WindTexture); SAMPLER(sampler_WindTexture);
float _FogSphereSize;
float3 FogCenter;
float FogEnabled;
float FogCutoutMin;
float FogCutoutMax;
float3 FogCutoutPosition;
float FogCutoutAmount;
float MAXFOG;
float EXTRAFOG;
float USEFOG;
float WindFogDensity;
float3 WindRotationAxis;
float WindRotationAngle;
float WindSphereScale;
float2 WindSpeed;
float WindFogTextureDensity;
float _WeatherBlend;
float BandFogAmount;
float GloomVisibiltyOffset;
float HeightFogHeight;
float GloomSoften;
float HeightFogAmount;
float3 SafeZonePosition;
float GloomSafeZoneAmount;
float4 SkyBottomColor;
float4 SkyMidColor;
float4 SkyTopColor;
float WindSkyBrightnessValue;
float WindTextureInfluence;
float4 WindTint;
float WindMixInfluence;
float4 DeepFogColor;
float InSpace;

float3 PeakSkyGradient(float3 dir)
{
    float y = dir.y * rsqrt(dot(dir, dir));
    float3 c = lerp(SkyBottomColor.rgb, SkyMidColor.rgb, saturate((-y - 0.5) * 0.105263 + 1.0));
    return lerp(c, SkyTopColor.rgb, saturate(-y));
}

// Rotate About Axis node (degrees)
float3 PeakRotateAboutAxis(float3 v, float3 axis, float degrees)
{
    float r = degrees * 0.017453292;
    float s = sin(r);
    float c = cos(r);
    float omc = 1.0 - c;
    axis = normalize(axis);
    float3x3 m = {
        omc * axis.x * axis.x + c,          omc * axis.x * axis.y - axis.z * s, omc * axis.z * axis.x + axis.y * s,
        omc * axis.x * axis.y + axis.z * s, omc * axis.y * axis.y + c,          omc * axis.y * axis.z - axis.x * s,
        omc * axis.z * axis.x - axis.y * s, omc * axis.y * axis.z + axis.x * s, omc * axis.z * axis.z + c };
    return mul(m, v);
}

float PeakWindNoise(float3 V)
{
    float3 r = PeakRotateAboutAxis(V, WindRotationAxis, WindRotationAngle);
    float2 uv = float2(atan2(r.x, r.z) * 0.636620, r.y) * WindSphereScale + _TimeParameters.x * WindSpeed;
    float w = SAMPLE_TEXTURE2D_LOD(_WindTexture, sampler_WindTexture, uv, 0).r;
    return lerp(w, 0.5, smoothstep(0.7, 1.0, abs(r.y)));
}

float PeakFogNoise(float3 V)
{
    float t = _TimeParameters.x * 0.01;
    float2 uvA = float2(atan2(V.x, V.z) * 0.318310, V.y * 0.5) + t + _WorldSpaceCameraPos.xy * 0.001;
    float a = SAMPLE_TEXTURE2D(FogTexture, samplerFogTexture, uvA).r;
    float2 uvB = (V.xz / (abs(V.y) + 1.0) + t) * 3.0 + a;
    return saturate(SAMPLE_TEXTURE2D(FogTexture, samplerFogTexture, uvB).r);
}

struct PeakFogResult
{
    float3 color;
    float amount;
};

PeakFogResult PeakFog(float3 positionWS, float3 normalWS, float3 V, float4 lvSurface, bool sunGlow)
{
    PeakFogResult o;
    float3 camPos = _WorldSpaceCameraPos.xyz;
    float dist = length(positionWS - camPos);
    float lightIntensity = max(max(_MainLightColor.g, _MainLightColor.r), _MainLightColor.b) + 1e-10;
    float3 lightHue = _MainLightColor.rgb / lightIntensity;

    // height ("gloom") fog
    float fogNoise = PeakFogNoise(V);
    float h = positionWS.y - HeightFogHeight;
    float camH = camPos.y - HeightFogHeight;
    float vis = pow(fogNoise * 2.0 + dist, 0.2) - GloomVisibiltyOffset * 0.1;
    float vis1 = PeakSmooth01(saturate((vis - 0.75) * 0.8));
    float vis2 = PeakSmooth01(saturate((vis - 1.5) * 2.0));
    float g = lerp(PeakSmooth01(saturate(h + fogNoise)), PeakSmooth01(saturate((h + 25.0) * 0.028571)),
                   min(PeakSmooth01(saturate((camH - 10.0) * 0.014286)), 1.0));
    g = lerp(g, PeakSmooth01(saturate((h + fogNoise + 10.0) * 0.05)), GloomSoften);
    g = (1.0 - g) * vis1;
    float far = 1.0 - PeakSmooth01(saturate((fogNoise * 99.0 + h) * 0.001001));
    g = lerp(g * 0.96, far, PeakSmooth01(saturate((dist - 500.0) * 0.000667)));
    float height = lerp(vis1, g, PeakSmooth01(saturate(camH + 0.5))) * HeightFogAmount;
    float safeCam = PeakSmooth01(saturate((length(SafeZonePosition - camPos) - 10.0) * 0.05));
    float safePos = min(PeakSmooth01(saturate(fogNoise + length(SafeZonePosition - positionWS) - 7.0)), 1.0);
    float safe = 1.0 + GloomSafeZoneAmount * (lerp(safePos, 1.0, safeCam) * 0.8 - 0.8);
    float deepLerp = (1.0 + GloomSoften * (height * safe - 1.0)) * HeightFogAmount;

    // colour
    float wind = PeakWindNoise(V);
    float band = PeakSmooth01(saturate((abs(positionWS.x) - 100.0) * 0.018182));
    float3 Vsq = V * float3(1.0, 0.5, 1.0);
    float3 skySq = PeakSkyGradient(Vsq);
    float3 fogBase = skySq;
    if (sunGlow)
        fogBase += pow(saturate(dot(-_MainLightPosition.xyz, Vsq)), 11.0) * lightHue * lightIntensity;
    fogBase = (lvSurface.rgb - lvSurface.a) * (1.0 - min(dist * 0.005, 1.0)) + fogBase;
    fogBase = lerp(fogBase, skySq, band);
    float3 windColor = WindTint.rgb
        * lerp(1.0, (SkyMidColor.r + SkyMidColor.g + SkyMidColor.b) * 0.333333, WindSkyBrightnessValue)
        * lerp(1.0, wind, WindTextureInfluence);
    float3 fogColor = lerp(fogBase, windColor * lerp(1.0, PeakSkyGradient(V), WindMixInfluence), _WeatherBlend);
    float3 deep = lerp(lightHue * 0.1 + DeepFogColor.rgb, DeepFogColor.rgb, fogNoise * vis2);
    deep = saturate(lightHue * 0.1 + deep) * (1.0 - InSpace);
    o.color = lerp(fogColor, deep, deepLerp);

    // amount
    float lvCam = PeakSampleLightVolume(camPos + normalWS * 2.0).a;
    float windFog = saturate(dist / lerp(250.0, wind * WindFogTextureDensity + WindFogDensity, smoothstep(0.15, 0.3, lvCam)));
    float u = 1.0 - PeakSmooth01(saturate(dist / MAXFOG));
    float u2 = u * u;
    float distFog = max(lerp(1.0 - u2, 1.0 - u2 * u2, EXTRAFOG), 0.0);
    distFog = max(band, distFog) * USEFOG;
    float cut = lerp(1.0 - FogCutoutAmount, 1.0, smoothstep(FogCutoutMin, FogCutoutMax, length(FogCutoutPosition - positionWS)));
    float amount = lerp(distFog * cut, windFog, _WeatherBlend);
    amount += PeakSmooth01(saturate((camPos.y - positionWS.y - 10.0) * 0.02)) * BandFogAmount;
    o.amount = saturate(height * safe + amount);
    return o;
}

float PeakFogSphere(float3 positionWS)
{
    float near = PeakSmooth01(saturate((length(positionWS - _WorldSpaceCameraPos.xyz) - 5.0) * 0.125));
    float inside = PeakSmooth01(saturate((_FogSphereSize - length(positionWS - FogCenter) + 5.0) * 0.1)) - 1.0;
    float camIn = _FogSphereSize - length(_WorldSpaceCameraPos.xyz - FogCenter);
    float a = PeakSmooth01(saturate((camIn - 70.0) * -0.025));
    float b = PeakSmooth01(saturate((camIn + 12.0) * 0.083333));
    float r = (1.0 + a * inside) * b - 1.0;
    return FogEnabled * (r * near) + 1.0;
}
#endif // PEAK_NO_FOG

#endif // PEAK_LIGHTING_INCLUDED
