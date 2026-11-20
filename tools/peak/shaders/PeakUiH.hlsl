// PeakUiH.hlsl: small pieces shared by the UI / UI-particle / misc shaders translated
// from PEAK's D3D11 programs (Scouts/UI*, UI Extensions/*, Zorro/UI/*, UI/Procedural UI Image,
// Flat, Kiosk, GhostHands, BigDumbSphere, DepartureBoard, ...).
// Include after URP's Core.hlsl. Each section has its own include guard, so the file can be
// included again later with another section macro defined.
//
// Sections (define the macro before including to get it):
//   PEAK_UIH_UI      uGUI globals (_ClipRect, _UIMaskSoftnessX/Y, _TextureSampleAdd) and the two
//                    rect-clip styles the shaders were built with:
//                      PeakUiStepClip(pos, rect)   old UnityGet2DClipping (step based)
//                      PeakUiMaskVS / PeakUiMaskPS uGUI 2022+ softness mask
//   (always)         PeakSimplex3D (Ashima/Keijiro 0.6/42 variant), PeakSimplex2D (Ashima 2D)
//   PEAK_UIH_SHADOW  PeakShadowPositionCS (URP ShadowCaster position); declares _LightDirection,
//                    _LightPosition. Needs Lighting.hlsl (or Shadows.hlsl) first.

#if defined(PEAK_UIH_UI) && !defined(PEAK_UIH_UI_INCLUDED)
#define PEAK_UIH_UI_INCLUDED
float4 _ClipRect;
float _UIMaskSoftnessX;
float _UIMaskSoftnessY;
float4 _TextureSampleAdd;

// UnityGet2DClipping: 1 inside the rect, 0 outside.
float PeakUiStepClip(float2 position, float4 clipRect)
{
    float2 inside = step(clipRect.xy, position.xy) * step(position.xy, clipRect.zw);
    return inside.x * inside.y;
}

// uGUI softness mask, vertex part (UI-Default 2022+):
//   xy = position*2 - rect.xy - rect.zw,  zw = 0.25 / (0.25*softness + |pixel size|)
float4 PeakUiMaskVS(float3 positionOS, float4 positionCS)
{
    float2 pixelSize = positionCS.w;
    pixelSize /= abs(mul((float2x2)UNITY_MATRIX_P, _ScreenParams.xy));
    float4 clampedRect = clamp(_ClipRect, -2e10, 2e10);
    return float4(positionOS.xy * 2.0 - clampedRect.xy - clampedRect.zw,
                  0.25 / (0.25 * float2(_UIMaskSoftnessX, _UIMaskSoftnessY) + abs(pixelSize.xy)));
}

// uGUI softness mask, fragment part: alpha multiplier.
float PeakUiMaskPS(float4 mask)
{
    float2 m = saturate((_ClipRect.zw - _ClipRect.xy - abs(mask.xy)) * mask.zw);
    return m.x * m.y;
}
#endif // PEAK_UIH_UI

#ifndef PEAK_UIH_NOISE_INCLUDED
#define PEAK_UIH_NOISE_INCLUDED
// ---------------------------------------------------------------------------------------------
// Simplex noise as compiled into the game's shaders (mod289 = x - floor(x/289)*289, permute
// = mod289((x*34+1)*x)).

float3 PeakMod289(float3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
float4 PeakMod289(float4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
float2 PeakMod289(float2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
float3 PeakPermute(float3 x) { return PeakMod289((x * 34.0 + 1.0) * x); }
float4 PeakPermute(float4 x) { return PeakMod289((x * 34.0 + 1.0) * x); }
float4 PeakTaylorInvSqrt(float4 r) { return 1.79284291400159 - r * 0.85373472095314; }

// 3D simplex (falloff 0.6, scale 42). Range about [-1, 1].
float PeakSimplex3D(float3 v)
{
    const float2 C = float2(1.0 / 6.0, 1.0 / 3.0);
    float3 i = floor(v + dot(v, C.yyy));
    float3 x0 = v - i + dot(i, C.xxx);
    float3 g = step(x0.yzx, x0.xyz);
    float3 l = 1.0 - g;
    float3 i1 = min(g.xyz, l.zxy);
    float3 i2 = max(g.xyz, l.zxy);
    float3 x1 = x0 - i1 + C.xxx;
    float3 x2 = x0 - i2 + C.yyy;
    float3 x3 = x0 - 0.5;
    i = PeakMod289(i);
    float4 p = PeakPermute(PeakPermute(PeakPermute(
                   i.z + float4(0.0, i1.z, i2.z, 1.0))
                 + i.y + float4(0.0, i1.y, i2.y, 1.0))
                 + i.x + float4(0.0, i1.x, i2.x, 1.0));
    float4 j = p - 49.0 * floor(p * (1.0 / 49.0));
    float4 x_ = floor(j * (1.0 / 7.0));
    float4 y_ = floor(j - 7.0 * x_);
    float4 x = (x_ * 2.0 + 0.5) / 7.0 - 1.0;
    float4 y = (y_ * 2.0 + 0.5) / 7.0 - 1.0;
    float4 h = 1.0 - abs(x) - abs(y);
    float4 b0 = float4(x.xy, y.xy);
    float4 b1 = float4(x.zw, y.zw);
    float4 s0 = floor(b0) * 2.0 + 1.0;
    float4 s1 = floor(b1) * 2.0 + 1.0;
    float4 sh = -step(h, 0.0);
    float4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
    float4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
    float3 g0 = float3(a0.xy, h.x);
    float3 g1 = float3(a0.zw, h.y);
    float3 g2 = float3(a1.xy, h.z);
    float3 g3 = float3(a1.zw, h.w);
    float4 norm = PeakTaylorInvSqrt(float4(dot(g0, g0), dot(g1, g1), dot(g2, g2), dot(g3, g3)));
    g0 *= norm.x;
    g1 *= norm.y;
    g2 *= norm.z;
    g3 *= norm.w;
    float4 m = max(0.6 - float4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
    m = m * m;
    m = m * m;
    float4 px = float4(dot(x0, g0), dot(x1, g1), dot(x2, g2), dot(x3, g3));
    return 42.0 * dot(m, px);
}

// 2D simplex (Ashima, falloff 0.5, scale 130). Range about [-1, 1].
float PeakSimplex2D(float2 v)
{
    const float4 C = float4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
    float2 i = floor(v + dot(v, C.yy));
    float2 x0 = v - i + dot(i, C.xx);
    float2 i1 = (x0.x > x0.y) ? float2(1.0, 0.0) : float2(0.0, 1.0);
    float4 x12 = x0.xyxy + C.xxzz;
    x12.xy -= i1;
    i = PeakMod289(i);
    float3 p = PeakPermute(PeakPermute(i.y + float3(0.0, i1.y, 1.0)) + i.x + float3(0.0, i1.x, 1.0));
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
    return 130.0 * dot(m, g);
}
#endif // PEAK_UIH_NOISE_INCLUDED

// ---------------------------------------------------------------------------------------------
// Shader Graph ShadowCaster position (URP GetShadowPositionHClip). Needs Shadows.hlsl
// (Lighting.hlsl includes it).
#if defined(PEAK_UIH_SHADOW) && !defined(PEAK_UIH_SHADOW_INCLUDED)
#define PEAK_UIH_SHADOW_INCLUDED
float3 _LightDirection;
float3 _LightPosition;

float4 PeakShadowPositionCS(float3 positionWS, float3 normalWS)
{
#if defined(_CASTING_PUNCTUAL_LIGHT_SHADOW)
    float3 lightDirectionWS = normalize(_LightPosition - positionWS);
#else
    float3 lightDirectionWS = _LightDirection;
#endif
    return ApplyShadowClamping(TransformWorldToHClip(ApplyShadowBias(positionWS, normalWS, lightDirectionWS)));
}
#endif // PEAK_UIH_SHADOW
