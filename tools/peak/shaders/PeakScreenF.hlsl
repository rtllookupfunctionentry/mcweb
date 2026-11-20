#ifndef PEAK_SCREEN_F_INCLUDED
#define PEAK_SCREEN_F_INCLUDED

// Shared code for PEAK's screen-effect shaders (NickPost_*, BlindPost, FallPost, LavaPost,
// RainPost, DarkFade, Screenspace, Screen_Scanline and the "Shader Graphs/..." full-screen
// graphs), translated from the game's D3D11 programs.
//
// Include after URP's Core.hlsl (and after the UnityPerMaterial CBUFFER, it doesn't need it).
//
// Mesh part (Shader Graph Unlit/Lit vertex stage, what every Forward/Depth pass of the
// quad shaders does):
//   PSFAttributes / PSFVaryings, PSFVert, PSFShadowVert (ShadowCaster: URP shadow bias +
//   clamping, honours _CASTING_PUNCTUAL_LIGHT_SHADOW), PSFScreenUV(positionCS),
//   PSFSceneWorldPos(screenUV) = world position of the opaque depth at that pixel.
//
// Full-screen part: define PSF_FULLSCREEN before including. Shader Graph's Fullscreen target
// (URP FullScreenPassRendererFeature): PSFFullscreenVertDrawProcedural (pass 0),
// PSFFullscreenVertBlit (pass 1), PSFBlitSource(uv) (URP Sample Buffer node, BlitSource),
// PSFSceneEyeDepthSG(uv) (Scene Depth node, Eye mode, ortho aware).

#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Shadows.hlsl"
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareOpaqueTexture.hlsl"

// ---------------------------------------------------------------------------------------------
// Mesh passes

// Set by URP's shadow caster pass.
float3 _LightDirection;
float3 _LightPosition;

struct PSFAttributes
{
    float4 positionOS : POSITION;
    float3 normalOS : NORMAL;
    float4 tangentOS : TANGENT;
    float4 uv0 : TEXCOORD0;
    UNITY_VERTEX_INPUT_INSTANCE_ID
};

struct PSFVaryings
{
    float4 positionCS : SV_POSITION;
    float3 positionWS : TEXCOORD0;
    float3 normalWS : TEXCOORD1;
    float4 tangentWS : TEXCOORD2;
    float4 uv0 : TEXCOORD3;
    UNITY_VERTEX_INPUT_INSTANCE_ID
    UNITY_VERTEX_OUTPUT_STEREO
};

PSFVaryings PSFBuildVaryings(PSFAttributes input)
{
    PSFVaryings output = (PSFVaryings)0;
    UNITY_SETUP_INSTANCE_ID(input);
    UNITY_TRANSFER_INSTANCE_ID(input, output);
    UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
    output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
    output.normalWS = TransformObjectToWorldNormal(input.normalOS);
    output.tangentWS = float4(TransformObjectToWorldDir(input.tangentOS.xyz),
                              input.tangentOS.w * GetOddNegativeScale());
    output.uv0 = input.uv0;
    return output;
}

PSFVaryings PSFVert(PSFAttributes input)
{
    PSFVaryings output = PSFBuildVaryings(input);
    output.positionCS = TransformWorldToHClip(output.positionWS);
    return output;
}

PSFVaryings PSFShadowVert(PSFAttributes input)
{
    PSFVaryings output = PSFBuildVaryings(input);
#if defined(_CASTING_PUNCTUAL_LIGHT_SHADOW)
    float3 lightDirectionWS = normalize(_LightPosition - output.positionWS);
#else
    float3 lightDirectionWS = _LightDirection;
#endif
    float4 positionCS = TransformWorldToHClip(ApplyShadowBias(output.positionWS, output.normalWS, lightDirectionWS));
    output.positionCS = ApplyShadowClamping(positionCS);
    return output;
}

// Shader Graph Screen Position (Default) for the pixel being drawn.
float2 PSFScreenUV(float4 positionCS)
{
    return GetNormalizedScreenSpaceUV(positionCS);
}

// World position of the scene depth under screenUV. The D3D11 code rebuilds it from the raw
// depth with unity_CameraInvProjection / unity_CameraToWorld; URP's ComputeWorldSpacePosition
// is the same reconstruction with the GL depth range handled.
float3 PSFSceneWorldPos(float2 screenUV)
{
    float depth = SampleSceneDepth(screenUV);
#if !UNITY_REVERSED_Z
    depth = lerp(UNITY_NEAR_CLIP_VALUE, 1.0, depth);
#endif
    return ComputeWorldSpacePosition(screenUV, depth, UNITY_MATRIX_I_VP);
}

// PEAK's planar "triplanar" UV (the graphs feed a world POSITION in as the normal):
// xy, zy where |n.x| >= |n.z|, xz where |n.y| >= 0.7.
float2 PSFPlanarUV(float3 p, float3 n)
{
    float2 uv = (abs(n.x) >= abs(n.z)) ? p.zy : p.xy;
    return (abs(n.y) >= 0.7) ? p.xz : uv;
}

// ---------------------------------------------------------------------------------------------
// Full-screen (Shader Graph Fullscreen target)
#ifdef PSF_FULLSCREEN

#include "Packages/com.unity.render-pipelines.core/Runtime/Utilities/Blit.hlsl"

float _FlipY;

struct PSFFullscreenAttributes
{
    uint vertexID : SV_VertexID;
    UNITY_VERTEX_INPUT_INSTANCE_ID
};

struct PSFFullscreenVaryings
{
    float4 positionCS : SV_POSITION;
    float4 texCoord0 : TEXCOORD0; // xy = screen UV
    float4 texCoord1 : TEXCOORD1; // xyz = world view direction (not normalized)
    UNITY_VERTEX_OUTPUT_STEREO
};

void PSFBuildFullscreenVaryings(PSFFullscreenAttributes input, inout PSFFullscreenVaryings output)
{
    UNITY_SETUP_INSTANCE_ID(input);
    UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);

    output.texCoord0 = output.positionCS * 0.5 + 0.5;
#if UNITY_UV_STARTS_AT_TOP
    if (_FlipY < 0.5)
        output.texCoord0.y = 1.0 - output.texCoord0.y;
#endif
    float3 p = ComputeWorldSpacePosition(output.positionCS, UNITY_MATRIX_I_VP);
    output.texCoord1 = float4(GetWorldSpaceViewDir(p), 0.0);
}

PSFFullscreenVaryings PSFFullscreenVertDrawProcedural(PSFFullscreenAttributes input)
{
    PSFFullscreenVaryings output = (PSFFullscreenVaryings)0;
    output.positionCS = GetFullScreenTriangleVertexPosition(input.vertexID, UNITY_NEAR_CLIP_VALUE);
    PSFBuildFullscreenVaryings(input, output);
    return output;
}

PSFFullscreenVaryings PSFFullscreenVertBlit(PSFFullscreenAttributes input)
{
    PSFFullscreenVaryings output = (PSFFullscreenVaryings)0;
    float4 positionCS = GetQuadVertexPosition(input.vertexID);
    positionCS.xy = positionCS.xy * 2.0 - 1.0;
    output.positionCS = positionCS;
    PSFBuildFullscreenVaryings(input, output);
    return output;
}

// URP Sample Buffer node, BlitSource (the camera colour the feature copied).
float4 PSFBlitSource(float2 uv)
{
    return LOAD_TEXTURE2D_X_LOD(_BlitTexture, uint2(uv * _ScreenSize.xy), 0);
}

// Scene Depth node, Eye mode.
float PSFSceneEyeDepthSG(float2 uv)
{
    if (unity_OrthoParams.w == 1.0)
        return LinearEyeDepth(ComputeWorldSpacePosition(uv, SampleSceneDepth(uv), UNITY_MATRIX_I_VP), UNITY_MATRIX_V);
    return LinearEyeDepth(SampleSceneDepth(uv), _ZBufferParams);
}

// Camera forward in world space (-view matrix row 2).
float3 PSFCameraForwardWS()
{
    return -UNITY_MATRIX_V[2].xyz;
}

#endif // PSF_FULLSCREEN

#endif // PEAK_SCREEN_F_INCLUDED
