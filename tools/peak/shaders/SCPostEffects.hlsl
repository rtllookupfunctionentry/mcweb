// Shared code for the "Hidden/SC Post Effects/*" full-screen passes (the SC
// Post Effects asset's URP renderer features), translated from the game's
// D3D11 programs.
//
// Vertex stage: every pass of every SC Post Effects shader compiled to the
// same program in all variants (with and without _USE_DRAW_PROCEDURAL): the
// full-screen triangle from SV_VertexID, uv = triangle uv * _BlitScaleBias.xy
// + _BlitScaleBias.zw. That is core's Blit.hlsl `Vert`, used as is. (The
// _USE_DRAW_PROCEDURAL keyword is declared by the shaders but changes nothing.)
//
// Textures are sampled with URP's SAMPLE_TEXTURE2D (the D3D11 code's
// sample_b with _GlobalMipBias.x is exactly that macro). The camera depth is
// read with SampleSceneDepth (clamp + _RTHandleScale, sampler_PointClamp, as
// the asm does).
#ifndef SC_POST_EFFECTS_INCLUDED
#define SC_POST_EFFECTS_INCLUDED

#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
#include "Packages/com.unity.render-pipelines.core/Runtime/Utilities/Blit.hlsl"
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"

// ---------------------------------------------------------------------------
// Depth

// Linear 0..1 depth of a raw depth value (1 / (_ZBufferParams.x * z + _ZBufferParams.y)).
float SCPE_Linear01Depth(float rawDepth)
{
    return Linear01Depth(rawDepth, _ZBufferParams);
}

// Sky test used by the world-space effects: linear depth beyond 0.99 = skybox.
bool SCPE_IsSky(float rawDepth)
{
    return Linear01Depth(rawDepth, _ZBufferParams) > 0.99;
}

// The distance SC Post Effects compares with _FadeParams (start/end), as the
// D3D11 code computes it from a 0..1 linear depth: perspective
// linear01 * far - near, blended by unity_OrthoParams.w with an orthographic
// form. (The orthographic form is the asm's math on that value; the "1 -" is
// the reversed-Z flip, so it is only applied where depth is reversed.)
float SCPE_FadeDistance(float linear01)
{
    float persp = linear01 * _ProjectionParams.z - _ProjectionParams.y;
#if UNITY_REVERSED_Z
    float orthoIn = 1.0 - persp;
#else
    float orthoIn = persp;
#endif
    float ortho = _ProjectionParams.z - (_ZBufferParams.z * orthoIn + _ZBufferParams.w) * _ProjectionParams.w;
    return lerp(persp, ortho, unity_OrthoParams.w);
}

// Fade factor over a _FadeParams range (x = start, y = end):
// saturate((end - distance) / (end - start)). Each shader applies the
// params' z (invert) / w (enabled) the way its own asm does.
float SCPE_FadeRange(float distance, float4 fadeParams)
{
    return saturate((fadeParams.y - distance) / (fadeParams.y - fadeParams.x));
}

// Eye depth of a raw depth value: orthographic camera = linear raw depth,
// perspective = LinearEyeDepth (URP's own helpers handle the depth direction).
float SCPE_EyeDepth(float rawDepth)
{
    return (unity_OrthoParams.w != 0.0) ? LinearDepthToEyeDepth(rawDepth) : LinearEyeDepth(rawDepth, _ZBufferParams);
}

// World position of a screen uv + raw depth through unity_CameraInvProjection
// (a GL-style projection, so NDC z = depth * 2 - 1 with depth made
// non-reversed) and unity_CameraToWorld, as the asm does it.
float3 SCPE_WorldPosition(float2 uv, float rawDepth)
{
#if UNITY_REVERSED_Z
    float depth = 1.0 - rawDepth;
#else
    float depth = rawDepth;
#endif
    float4 positionCS = float4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    float4 positionVS = mul(unity_CameraInvProjection, positionCS);
    positionVS.w = max(positionVS.w, 0.0);
    positionVS.xyz = positionVS.xyz * float3(1.0, 1.0, -1.0) / positionVS.w;
    return mul(unity_CameraToWorld, float4(positionVS.xyz, 1.0)).xyz;
}

// ---------------------------------------------------------------------------
// Scene normals (shaders that use them define SCPE_NORMALS before including
// this file). With _DeferredRendering set they come from _GBuffer2; otherwise
// from URP's _CameraNormalsTexture, or with _RECONSTRUCT_NORMAL from the
// DepthNormals effect's _CameraDepthNormalsTexture. _GBuffer2 and
// _CameraDepthNormalsTexture use sampler_LinearClamp, the normals texture
// URP's SampleSceneNormals (clamped uv, sampler_PointClamp), as in the asm.
#if defined(SCPE_NORMALS)
TEXTURE2D(_GBuffer2);
int _DeferredRendering;
#if defined(_RECONSTRUCT_NORMAL)
TEXTURE2D(_CameraDepthNormalsTexture);
#else
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareNormalsTexture.hlsl"
#endif

float3 SCPE_SampleNormals(float2 uv)
{
    float3 normals;
    if (_DeferredRendering != 0)
    {
        normals = SAMPLE_TEXTURE2D(_GBuffer2, sampler_LinearClamp, uv).xyz;
    }
    else
    {
#if defined(_RECONSTRUCT_NORMAL)
        normals = SAMPLE_TEXTURE2D(_CameraDepthNormalsTexture, sampler_LinearClamp, uv).xyz;
#else
        normals = SampleSceneNormals(uv);
#endif
    }
    return normals;
}
#endif

// ---------------------------------------------------------------------------
// Colour

// Linear-space luminance (0.212673, 0.715152, 0.072175).
float SCPE_Luminance(float3 c)
{
    return dot(c, float3(0.212673, 0.715152, 0.072175));
}

// Linear -> sRGB as the asm does it (12.92321 below 0.0031308).
float3 SCPE_LinearToSRGB(float3 c)
{
    float3 hi = exp2(log2(abs(c)) * 0.416667) * 1.055 - 0.055;
    float3 lo = c * 12.92321;
    return (c <= 0.0031308) ? lo : hi;
}

// sRGB -> linear as the asm does it (1 / 12.92 below 0.04045).
float3 SCPE_SRGBToLinear(float3 c)
{
    float3 hi = exp2(log2(abs((c + 0.055) * 0.947867)) * 2.4);
    float3 lo = c * 0.077399;
    return (c <= 0.04045) ? lo : hi;
}

// Overlay of a over b, per channel: a < 0.5 ? 2ab : 1 - 2(1 - a)(1 - b).
float3 SCPE_Overlay(float3 a, float3 b)
{
    float3 lo = 2.0 * a * b;
    float3 hi = 1.0 - 2.0 * (1.0 - b) * (1.0 - a);
    return (a < 0.5) ? lo : hi;
}

// Hue (0..1) to a fully saturated RGB colour.
float3 SCPE_HueToRGB(float hue)
{
    return saturate(abs(frac(hue + float3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0);
}

// ---------------------------------------------------------------------------
// Blurs shared by several effects

// 7-tap blur along `o` (_BlurOffsets.xy): weights 0.4 centre, 0.15 at +-1,
// 0.1 at +-2, 0.05 at +6 and 0.055 at -6 (as compiled).
float4 SCPE_GaussianBlur(TEXTURE2D_PARAM(tex, samplerTex), float2 uv, float2 o)
{
    float4 color = SAMPLE_TEXTURE2D(tex, samplerTex, uv + o) * 0.15;
    color += SAMPLE_TEXTURE2D(tex, samplerTex, uv) * 0.4;
    color += SAMPLE_TEXTURE2D(tex, samplerTex, uv - o) * 0.15;
    color += SAMPLE_TEXTURE2D(tex, samplerTex, uv + o * 2.0) * 0.1;
    color += SAMPLE_TEXTURE2D(tex, samplerTex, uv - o * 2.0) * 0.1;
    color += SAMPLE_TEXTURE2D(tex, samplerTex, uv + o * 6.0) * 0.05;
    color += SAMPLE_TEXTURE2D(tex, samplerTex, uv - o * 6.0) * 0.055;
    return color;
}

// Average of 4 taps at +-o.x horizontally and +-o.y vertically.
float4 SCPE_BoxBlur4(TEXTURE2D_PARAM(tex, samplerTex), float2 uv, float2 o)
{
    float4 color = SAMPLE_TEXTURE2D(tex, samplerTex, uv + float2(-o.x, 0.0));
    color += SAMPLE_TEXTURE2D(tex, samplerTex, uv + float2(o.x, 0.0));
    color += SAMPLE_TEXTURE2D(tex, samplerTex, uv + float2(0.0, o.y));
    color += SAMPLE_TEXTURE2D(tex, samplerTex, uv + float2(0.0, -o.y));
    return color * 0.25;
}

// ---------------------------------------------------------------------------
// 3D simplex noise (Ashima / webgl-noise), as compiled.

float3 SCPE_Mod289(float3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
float4 SCPE_Mod289(float4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
float4 SCPE_Permute(float4 x) { return SCPE_Mod289((x * 34.0 + 1.0) * x); }
float4 SCPE_TaylorInvSqrt(float4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float SCPE_SimplexNoise(float3 v)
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

    i = SCPE_Mod289(i);
    float4 p = SCPE_Permute(SCPE_Permute(SCPE_Permute(
        i.z + float4(0.0, i1.z, i2.z, 1.0))
        + i.y + float4(0.0, i1.y, i2.y, 1.0))
        + i.x + float4(0.0, i1.x, i2.x, 1.0));

    float4 j = p - 49.0 * floor(p * (1.0 / 49.0));
    float4 x_ = floor(j * (1.0 / 7.0));
    float4 y_ = floor(j - 7.0 * x_);

    float4 x = x_ * (2.0 / 7.0) - (13.0 / 14.0);
    float4 y = y_ * (2.0 / 7.0) - (13.0 / 14.0);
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

    float4 norm = SCPE_TaylorInvSqrt(float4(dot(g0, g0), dot(g1, g1), dot(g2, g2), dot(g3, g3)));
    g0 *= norm.x;
    g1 *= norm.y;
    g2 *= norm.z;
    g3 *= norm.w;

    float4 m = max(0.6 - float4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
    m = m * m;
    m = m * m;
    return 42.0 * dot(m, float4(dot(x0, g0), dot(x1, g1), dot(x2, g2), dot(x3, g3)));
}

#endif
