// Shared code for PEAK's environment / FX shaders (fog, clouds, storm, lava,
// screen effects ...), translated from the game's D3D11 programs.
//
// Include after Core.hlsl and after the shader's UnityPerMaterial cbuffer:
//   #include "Assets/MCWeb/Shaders/PeakEnvD.hlsl"
// It can be used together with PeakLighting.hlsl (W/Peak_Standard's lighting
// and PEAK's fog sub graph): include PeakLighting.hlsl FIRST, then this file
// leaves out what PeakLighting already declares (PeakSceneEyeDepth,
// HeightFogAmount).
//
// What is here:
//   - scene depth helpers (Shader Graph's Scene Depth / Screen Position as the
//     D3D11 code uses them, through URP's DeclareDepthTexture.hlsl)
//   - PEAK globals shared by several of these shaders (plain uniforms)
//   - the default Shader Graph ShadowCaster / DepthOnly / DepthNormalsOnly
//     passes (no vertex offset, no alpha clip): every graph without its own
//     vertex or alpha work compiles these to the same code.

#ifndef PEAK_ENV_D_INCLUDED
#define PEAK_ENV_D_INCLUDED

#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Shadows.hlsl"
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"

// ---------------------------------------------------------------------------
// PEAK globals (set by the game's scripts with Shader.SetGlobal*)

#if !defined(PEAK_LIGHTING_INCLUDED) || defined(PEAK_NO_FOG)
float HeightFogAmount;      // FogConfig / height fog fade, GD/FogSurface "UseHeightFogFade"
#endif

// ---------------------------------------------------------------------------
// Depth helpers

// Shader Graph Screen Position (Default): pixel / scaled screen size, flipped
// like URP does for the render target.
float2 PeakScreenUV(float4 positionCS)
{
    return GetNormalizedScreenSpaceUV(positionCS);
}

// Raw device depth of the opaque scene at this pixel.
float PeakSceneRawDepth(float2 screenUV)
{
    return SampleSceneDepth(screenUV);
}

// Scene Depth (Eye) as the graphs compile it: 1 / (zbuf.z * raw + zbuf.w).
// (PeakLighting.hlsl has the same function.)
#ifndef PEAK_LIGHTING_INCLUDED
float PeakSceneEyeDepth(float2 screenUV)
{
    return LinearEyeDepth(SampleSceneDepth(screenUV), _ZBufferParams);
}
#endif

// The fragment's own eye depth from its window-space depth (SV_Position.z).
float PeakFragmentEyeDepth(float4 positionCS)
{
    return LinearEyeDepth(positionCS.z, _ZBufferParams);
}

// Smoothstep written out as the D3D11 code has it, so reversed edges
// (e0 > e1, which the graphs use for "fade out") behave the same on GL,
// where smoothstep() with e0 >= e1 is undefined.
float PeakSmoothstepEdges(float e0, float e1, float x)
{
    float t = saturate((x - e0) / (e1 - e0));
    return t * t * (3.0 - 2.0 * t);
}

// Shader Graph Smoothstep with a (min, max) remap vector.
float PeakSmoothstep(float2 range, float x)
{
    return PeakSmoothstepEdges(range.x, range.y, x);
}

// ---------------------------------------------------------------------------
// Default Shader Graph depth / shadow passes

float3 _LightDirection;
float3 _LightPosition;

struct PeakEnvDAttributes
{
    float4 positionOS : POSITION;
    float3 normalOS   : NORMAL;
    UNITY_VERTEX_INPUT_INSTANCE_ID
};

struct PeakEnvDVaryings
{
    float4 positionCS : SV_POSITION;
    float3 normalWS   : TEXCOORD0;
    UNITY_VERTEX_INPUT_INSTANCE_ID
    UNITY_VERTEX_OUTPUT_STEREO
};

// Clip position of a shadow caster vertex (URP's ApplyShadowBias + clamping,
// as Shader Graph's Varyings.hlsl does it).
float4 PeakShadowPositionCS(float3 positionWS, float3 normalWS)
{
#if _CASTING_PUNCTUAL_LIGHT_SHADOW
    float3 lightDirectionWS = normalize(_LightPosition - positionWS);
#else
    float3 lightDirectionWS = _LightDirection;
#endif
    float4 positionCS = TransformWorldToHClip(ApplyShadowBias(positionWS, normalWS, lightDirectionWS));
    return ApplyShadowClamping(positionCS);
}

PeakEnvDVaryings PeakEnvDShadowVert(PeakEnvDAttributes input)
{
    PeakEnvDVaryings output = (PeakEnvDVaryings)0;
    UNITY_SETUP_INSTANCE_ID(input);
    UNITY_TRANSFER_INSTANCE_ID(input, output);
    UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
    float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
    float3 normalWS = TransformObjectToWorldNormal(input.normalOS);
    output.positionCS = PeakShadowPositionCS(positionWS, normalWS);
    output.normalWS = normalWS;
    return output;
}

PeakEnvDVaryings PeakEnvDDepthVert(PeakEnvDAttributes input)
{
    PeakEnvDVaryings output = (PeakEnvDVaryings)0;
    UNITY_SETUP_INSTANCE_ID(input);
    UNITY_TRANSFER_INSTANCE_ID(input, output);
    UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
    output.positionCS = TransformObjectToHClip(input.positionOS.xyz);
    output.normalWS = TransformObjectToWorldNormal(input.normalOS);
    return output;
}

// ---------------------------------------------------------------------------
// Plain Shader Graph Forward vertex stage (no vertex offset): world position,
// world normal, uv0 and eye depth (-view z) for the fragment graph.

struct PeakEnvDForwardAttributes
{
    float4 positionOS : POSITION;
    float3 normalOS   : NORMAL;
    float4 uv0        : TEXCOORD0;
    UNITY_VERTEX_INPUT_INSTANCE_ID
};

struct PeakEnvDForwardVaryings
{
    float4 positionCS : SV_POSITION;
    float3 positionWS : TEXCOORD0;
    float3 normalWS   : TEXCOORD1;
    float4 uv0        : TEXCOORD2;
    float  eyeDepth   : TEXCOORD3;
    UNITY_VERTEX_INPUT_INSTANCE_ID
    UNITY_VERTEX_OUTPUT_STEREO
};

PeakEnvDForwardVaryings PeakEnvDForwardVert(PeakEnvDForwardAttributes input)
{
    PeakEnvDForwardVaryings output = (PeakEnvDForwardVaryings)0;
    UNITY_SETUP_INSTANCE_ID(input);
    UNITY_TRANSFER_INSTANCE_ID(input, output);
    UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
    float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
    output.positionCS = TransformWorldToHClip(positionWS);
    output.positionWS = positionWS;
    output.normalWS = TransformObjectToWorldNormal(input.normalOS);
    output.uv0 = input.uv0;
    output.eyeDepth = -TransformWorldToView(positionWS).z;
    return output;
}

half4 PeakEnvDNullFrag(PeakEnvDVaryings input) : SV_Target
{
    return 0;
}

half4 PeakEnvDDepthNormalsFrag(PeakEnvDVaryings input) : SV_Target
{
    UNITY_SETUP_INSTANCE_ID(input);
    return half4(NormalizeNormalPerPixel(input.normalWS), 0.0);
}

#endif // PEAK_ENV_D_INCLUDED
