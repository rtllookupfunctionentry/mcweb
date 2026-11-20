# PEAK shaders for the web build

PEAK ships its shaders as D3D11 bytecode only. AssetRipper can't turn that
into source, so it exports placeholders, and with placeholders the game draws
nothing useful. Each shader the game uses is translated by hand from the
game's own compiled programs into a URP 17.3 shader that Unity compiles for
WebGL 2 (GLES3). This is a translation of the game's files, not a new design:
same name, same properties, same passes and render states, and the same math
as the D3D11 code.

## Inputs (per shader)

`C:\Users\matts\Downloads\Claude\.peak-home\shaders-dump\<Name>\`, where
`<Name>` is the placeholder's file name without `.shader`:

- `shader.txt`: the properties, every pass (name, LightMode tag, Blend/ZWrite/
  ZTest/Cull/ColorMask/Offset/Stencil), the keywords each stage was compiled
  with, the constant buffers with every field's byte offset (`@offset name
  type`), the textures (`name tN sM dimD`, dim 2 = 2D, 3 = 3D, 4 = cube,
  5 = 2D array) and the `.dxbc` variants written.
- `*.asm`: the D3D11 disassembly of those variants, named
  `<subshader>-<pass>-<passname>-<vs|ps>-<variant>.asm`. The variant with the
  fewest keywords comes first, so read that one; the variant with the most
  keywords shows what the keywords add.
- `placeholder.shader`: AssetRipper's placeholder. Its `Properties` block is the
  exact one to keep (attributes included).

How to read the asm: the resource names are stripped, so match by layout.
`dcl_constantbuffer CBn[k]` uses k*16 bytes; `cbN[i].x` is the field at byte
offset `i*16 + 0` (`.y` = +4, `.z` = +8, `.w` = +12). Find that offset in
`shader.txt`'s cbuffer lists. Buffers you'll see in the Forward pass: $Globals
(PEAK's own globals and URP's `_MainLightPosition`, `_MainLightColor`, ...),
UnityPerDraw (`unity_ObjectToWorld`, `unity_WorldToObject`, `unity_LODFade`,
`unity_WorldTransformParams`, `unity_SH*`, ...), UnityPerCamera
(`_WorldSpaceCameraPos`, `_ProjectionParams`, `unity_MatrixVP` ...), LightShadows
(`_MainLightWorldToShadow`, `_MainLightShadowParams`, ...), UnityPerMaterial (the
shader's own properties, 288 bytes for W/Peak_Standard). Textures `tN` and
samplers `sM` follow the `textures:` line. The input signature at the top of
each asm gives the vertex inputs (POSITION, NORMAL, TANGENT, TEXCOORD0..7,
COLOR) and the interpolators. Particle shaders read custom vertex streams
from TEXCOORDn: keep those semantics and component counts exactly.

PEAK-specific globals: `_LightMap` (a 3D RGBA texture, the baked light
volume) with `_GridRes`, `_GridOffset`, `_RaySpacing`, `_Brightness`,
`_AmbienceStrength`, `_AmbienceMin` are set by LightVolume (C# source in
`C:\Users\matts\Downloads\Claude\mcweb\tools\peak\files\Assets\MCWeb\LightVolume\LightVolume.cs`,
`SetShaderVars`). Other globals (wind, fog, day/night, interactable glow
...) are set by the game's scripts in
`C:\Users\matts\Downloads\Claude\.peak-home\export\ExportedProject\Assets\Scripts\Assembly-CSharp\`
(grep for `Shader.SetGlobal` and the property name). Declare globals as plain
uniforms outside any CBUFFER.

## Output

One file per shader: `C:\Users\matts\Downloads\Claude\mcweb\tools\peak\shaders\<Name>.shader`
(the placeholder's exact file name). Code shared by several shaders goes in
`C:\Users\matts\Downloads\Claude\mcweb\tools\peak\shaders\<Something>.hlsl` and is included as
`#include "Assets/MCWeb/Shaders/<Something>.hlsl"` (webpatch copies the
.hlsl files there). `PeakLighting.hlsl` holds PEAK's shared lighting (written
with W/Peak_Standard); reuse it rather than writing your own copy, and add
to it only in a way that keeps every existing caller working.

Rules:

1. `Shader "<exact original name>"`, the placeholder's `Properties` block
   verbatim, no `CustomEditor` line, `Fallback Off` (or the original's
   fallback if it is a real built-in shader).
2. SubShader tags as in shader.txt (`RenderPipeline`=`UniversalPipeline`,
   `RenderType`, `Queue`, `UniversalMaterialType`, `IgnoreProjector`,
   `PreviewType`, ...).
3. Passes: keep each pass in its original order with its original
   `Name`, `Tags { "LightMode" = "..." }` and render state. Leave out
   MotionVectors, XRMotionVectors, Meta and Universal2D passes. A pass the
   game draws by index (post effects through `Blit`/`DrawProcedural` with a
   pass number) must keep its index: keep every pass of those shaders.
4. HLSL only (`HLSLPROGRAM`), `#pragma target 3.5`, URP's includes
   (`Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl`,
   `Lighting.hlsl`, `Shadows.hlsl`, ..., `Packages/com.unity.render-pipelines.core/...`).
   Use URP library functions where the D3D11 code is clearly URP's own code
   (transforms, `GetMainLight(shadowCoord)` and shadow sampling, additional
   lights, fog, SH, depth/normals textures, `Blit.hlsl` for full-screen
   passes): the GL versions differ from the D3D11 ones, so don't copy the
   D3D11 shadow-compare or matrix code by hand. Everything else (the shader's
   own math: textures, hue shifts, triplanar, wind, dithering, PEAK's light
   volume lighting) is translated from the asm, constant by constant.
5. Keywords: keep `_MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE`,
   `_ADDITIONAL_LIGHTS` / `_ADDITIONAL_LIGHT_SHADOWS`, `_SHADOWS_SOFT`, fog
   and the shader's own material toggles (`shader_feature_local`) when the
   original has them. Leave out `_FORWARD_PLUS`, `DOTS_INSTANCING_ON`,
   `_DBUFFER_MRT*`, `LIGHTMAP_*`, `DYNAMICLIGHTMAP_ON`, `PROBE_VOLUMES_*`,
   `_LIGHT_LAYERS`, `_LIGHT_COOKIES`, `_CLUSTER_LIGHT_LOOP`, XR keywords. The
   web build renders with plain Forward, so where the original loops over
   Forward+ lights use `GetAdditionalLightsCount()` / `GetAdditionalLight(i,
   positionWS)` with the same per-light math. Keep
   `#pragma multi_compile_instancing` where the original had INSTANCING_ON.
6. `CBUFFER_START(UnityPerMaterial)` with every field of the original
   UnityPerMaterial, in the original order (SRP Batcher), and
   `TEXTURE2D(_X); SAMPLER(sampler_X);` (or TEXTURE3D, TEXTURECUBE) for each
   texture.
7. WebGL 2 limits: no compute, geometry or tessellation; no structured
   buffers, UAVs or `RWTexture`; no `SV_VertexID` tricks the D3D11 code
   doesn't also need (`Blit.hlsl`'s full-screen triangle is fine); no
   `ddx_fine`; loops must have a constant bound (`[unroll]` or a
   `for (int i = 0; i < N; i++)` with a constant N and a `break`).
8. Colour space is Linear (the game's setting). Shadow-map sampling, depth
   texture and screen UV conventions come from URP's functions, never from
   D3D11 constants (`UNITY_UV_STARTS_AT_TOP`, reversed Z: use
   `UNITY_REVERSED_Z` and URP helpers).
9. Keep it readable: name the values by what they are (the property names),
   short comments where the original does something non-obvious.

When a shader can't be translated faithfully (for example it needs compute
or a geometry shader), write the closest version that compiles, put a
comment at the top saying exactly what differs, and say so in your report.

## Checking

Unity compiles every pass for GLES3 with
`C:\Users\matts\Downloads\Claude\.peak-home\shadercheck` (method
`ShaderCheck.Run`, project files in `tools/peak/files-check`); the session
that runs the port runs it (one Unity at a time on this PC) and sends back the
errors. Don't start Unity yourself.

## Gotchas

- `TRANSFORM_TEX(uv, name)` appends `.xy` to its last term: wrap expressions in
  parentheses.
- Shader Graph's Unlit target in the original means the lighting is PEAK's
  own (in the graph), not URP's PBR: translate it, don't swap in
  `UniversalFragmentPBR`.
