// The game's shaders in GLSL, ported from their compiled D3D11 code (dumped
// with tools/btd6/shader-dump.mjs). PASSES maps a shader name to its passes:
// each says which fragment program it uses and which material values feed
// it; a pass with no entry isn't drawn by URP's forward renderer (depth,
// motion vector passes) or isn't ported yet. The game renders in gamma
// space (PlayerSettings m_ActiveColorSpace 0), like WebGL, and
// _GlobalMipBias is 0 on PC, so samples need no bias.
//
// Vertex programs come static (u_model) and skinned (bones from a float
// texture: 4 texels per matrix, u_boneBase = first matrix of the renderer).
const VS_HEAD = `
uniform mat4 u_vp, u_model;
uniform vec4 u_st;
uniform highp sampler2D u_bones;
uniform int u_boneBase;
in vec3 a_pos; in vec3 a_normal; in vec4 a_color; in vec2 a_uv0;
in uvec4 a_bones; in vec4 a_weights;
out vec2 v_uv; out vec4 v_color; out vec3 v_wpos;
mat4 bone(uint i) {
	int k = (u_boneBase + int(i)) * 4, w = textureSize(u_bones, 0).x;
	return mat4(texelFetch(u_bones, ivec2(k % w, k / w), 0), texelFetch(u_bones, ivec2((k + 1) % w, (k + 1) / w), 0),
		texelFetch(u_bones, ivec2((k + 2) % w, (k + 2) / w), 0), texelFetch(u_bones, ivec2((k + 3) % w, (k + 3) / w), 0));
}
mat4 skin() { return bone(a_bones.x) * a_weights.x + bone(a_bones.y) * a_weights.y + bone(a_bones.z) * a_weights.z + bone(a_bones.w) * a_weights.w; }`;

// outline passes (3DMoabOutline, SimpleUnlitOutline's "Outline" pass): the
// vertex moves out along its view-space normal, in clip space:
//   n = normalize(transpose(inverse(V * M)) * normal)
//   clip.xy += n.xy * (P[0][0], P[1][1]) * u_outline (* vertex alpha)
// u_nmat is that normal matrix for static meshes; skinned ones use
// mat3(V) * mat3(skin), as Unity's skinning moves normals by the bone
// matrices themselves.
const VS_OUTLINE = `
uniform mat3 u_nmat, u_view3; uniform vec2 u_proj; uniform float u_outline, u_vertexAlpha;`;

const VS = {
	static: `${VS_HEAD}
void main() { v_uv = a_uv0 * u_st.xy + u_st.zw; v_color = a_color; vec4 w = u_model * vec4(a_pos, 1.0); v_wpos = w.xyz; gl_Position = u_vp * w; }`,
	skin: `${VS_HEAD}
void main() { v_uv = a_uv0 * u_st.xy + u_st.zw; v_color = a_color; vec4 w = skin() * vec4(a_pos, 1.0); v_wpos = w.xyz; gl_Position = u_vp * w; }`,
	outlineStatic: `${VS_HEAD}${VS_OUTLINE}
void main() {
	vec3 n = normalize(u_nmat * a_normal);
	vec4 p = u_vp * u_model * vec4(a_pos, 1.0);
	p.xy += n.xy * u_proj * (u_outline * mix(1.0, a_color.a, u_vertexAlpha));
	v_uv = a_uv0; v_color = a_color; gl_Position = p;
}`,
	outlineSkin: `${VS_HEAD}${VS_OUTLINE}
void main() {
	mat4 m = skin();
	vec3 n = normalize(u_view3 * (mat3(m) * a_normal));
	vec4 p = u_vp * m * vec4(a_pos, 1.0);
	p.xy += n.xy * u_proj * (u_outline * mix(1.0, a_color.a, u_vertexAlpha));
	v_uv = a_uv0; v_color = a_color; gl_Position = p;
}`,
	// particle quads, already in world space (particles.js), with their colour
	particle: `
uniform mat4 u_vp;
in vec3 a_pos; in vec4 a_color; in vec2 a_uv0;
out vec2 v_uv; out vec4 v_color;
void main() { v_uv = a_uv0; v_color = a_color; gl_Position = u_vp * vec4(a_pos, 1.0); }`,
	// a SpriteRenderer inside a graph: one quad (u_quad corners in sprite
	// units, u_uvr its atlas rect) placed by the node's matrix, x/y flipped
	// by u_flip (Sprites/Default: pos.xy * _Flip)
	spriteQuad: `
uniform mat4 u_vp, u_model; uniform vec4 u_quad, u_uvr; uniform vec2 u_flip;
out vec2 v_uv; out vec4 v_color;
void main() {
	vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1);
	v_uv = mix(u_uvr.xy, u_uvr.zw, c); v_color = vec4(1.0);
	gl_Position = u_vp * u_model * vec4(mix(u_quad.xy, u_quad.zw, c) * u_flip, 0.0, 1.0);
}`,
};

const FS_HEAD = `in vec2 v_uv; in vec4 v_color; out vec4 o;`;
const FS = {
	// texture x colour (UnlitWithDiffuse: x _Color; 3DMoab, 3DMoabOverlay,
	// BTD6/Lit: the texture as is)
	tex: `${FS_HEAD} uniform sampler2D u_tex; uniform vec4 u_color;
void main() { o = texture(u_tex, v_uv) * u_color; }`,
	// premultiplied texture (BTD6/Shadow, SimpleUnlitOutline's main pass)
	texPremul: `${FS_HEAD} uniform sampler2D u_tex;
void main() { vec4 c = texture(u_tex, v_uv); o = vec4(c.rgb * c.a, c.a); }`,
	// URP/Unlit: _BaseMap x _BaseColor; alpha only when _Surface is
	// Transparent (1)
	urpUnlit: `${FS_HEAD} uniform sampler2D u_tex; uniform vec4 u_color; uniform float u_transparent;
void main() { vec4 c = texture(u_tex, v_uv) * u_color; o = vec4(c.rgb, u_transparent == 1.0 ? c.a : 1.0); }`,
	// Gradient_3Color on uv0.y; at y == _Middle both halves add, as the
	// game's code does
	gradient3: `${FS_HEAD} uniform vec4 u_top, u_mid, u_bot; uniform float u_middle;
void main() {
	float y = v_uv.y;
	vec4 hi = mix(u_mid, u_top, (y - u_middle) / (1.0 - u_middle)), lo = mix(u_bot, u_mid, y / u_middle);
	o = hi * (y >= u_middle ? 1.0 : 0.0) + lo * (u_middle >= y ? 1.0 : 0.0);
}`,
	// the main menu's sea and shore waves (Shader Graphs/WaterPanning,
	// ShoreFoam), approximated (not ported from their code yet): the water
	// texture panned over time picks between the medium and dark water
	// colours; the foam texture scrolls up the shore in the wave colour
	sea: `${FS_HEAD} uniform sampler2D u_tex; uniform float u_time; uniform vec4 u_c1, u_c2; uniform vec2 u_pan;
void main() { float n = texture(u_tex, v_uv + u_pan * u_time * 0.1).r; o = vec4(mix(u_c2.rgb, u_c1.rgb, n), 1.0); }`,
	foam: `${FS_HEAD} uniform sampler2D u_tex; uniform float u_time; uniform vec4 u_c1; uniform vec2 u_pan;
void main() { vec4 t = texture(u_tex, v_uv + vec2(0.0, u_time * u_pan.x)); o = vec4(u_c1.rgb, t.r * u_c1.a); }`,
	// a particle: texture x its colour x the material's tint
	particle: `${FS_HEAD} uniform sampler2D u_tex; uniform vec4 u_color;
void main() { o = texture(u_tex, v_uv) * v_color * u_color; }`,
	// a Molotov flame particle (Shader Graphs/Molotov, approximated): the flame
	// shape's grey, stirred by the scrolling movement mask and faded with the
	// particle's alpha, cut at the outer clip and banded dark / light / inner
	flame: `${FS_HEAD} uniform sampler2D u_tex, u_tex2; uniform vec4 u_c1, u_c2, u_c3, u_clip; uniform vec2 u_pan; uniform float u_time;
void main() {
	vec4 s = texture(u_tex, v_uv);
	float n = max(s.r, 0.0) * s.a * (0.65 + 0.35 * texture(u_tex2, v_uv * u_pan + vec2(0.0, -u_time * 0.8)).r) * v_color.a;
	if (n < u_clip.x) discard;
	vec3 c = n > u_clip.z ? u_c1.rgb : n > u_clip.y ? u_c2.rgb : u_c3.rgb;
	o = vec4(c, 1.0);
}`,
	// a Dartling beam (Shader Graphs/BeamLight, BeamLightMesh; approximated):
	// across the quad (u) a glow pow(1 - |2u - 1|, _BeamPower) from _Color1 at
	// its edge to _Color2 in, a white centre; along it (v) the texture (or a
	// pulse) scrolling at _Speed (u_c3: power, centre width, has texture)
	beam: `${FS_HEAD} uniform sampler2D u_tex; uniform vec4 u_c1, u_c2, u_c3; uniform vec2 u_pan; uniform float u_time;
void main() {
	float d = abs(v_uv.x * 2.0 - 1.0), g = pow(max(1.0 - d, 0.0), u_c3.x);
	float s = u_c3.z > 0.5 ? texture(u_tex, v_uv + u_pan * u_time).r : 0.5 + 0.5 * sin(v_uv.y * 80.0 + u_time * 25.0);
	float core = smoothstep(u_c3.y, 0.0, d);
	vec3 c = mix(u_c1.rgb, u_c2.rgb, smoothstep(0.0, 0.5, g)) * (0.8 + 0.4 * s) + core;
	o = vec4(min(c, vec3(1.0)), clamp(g * 2.0 + core, 0.0, 1.0));
}`,
	// a fireball's core (Shader Graphs/FireballCore; approximated): _FlameColor
	// facing the camera, a _FresInner ring, _FresOuter at the rim (the face
	// normal, from the world position's derivatives; ^_FresPow), lit up and
	// down by the _Pulse texture scrolling up it (u_c3: inner, outer
	// intensity, _FresPow, pulse)
	fireball: `${FS_HEAD} in vec3 v_wpos; uniform sampler2D u_tex; uniform vec4 u_c1, u_c2, u_c3, u_color; uniform float u_time;
void main() {
	vec3 n = normalize(cross(dFdx(v_wpos), dFdy(v_wpos)));
	float f = pow(clamp(1.0 - abs(n.y), 0.0, 1.0), u_c3.z);
	float p = texture(u_tex, v_uv + vec2(0.0, -u_time * 0.6)).r;
	vec3 c = mix(u_color.rgb, u_c1.rgb * u_c3.x, smoothstep(0.0, 0.55, f));
	c = mix(c, u_c2.rgb * u_c3.y, smoothstep(0.55, 1.0, f)) * (0.75 + 0.5 * p * u_c3.w);
	o = vec4(min(c, vec3(1.0)), 1.0);
}`,
	// a glow: the colour, its alpha x the texture's red moving at u_pan a second
	// (WindBoost forcefields, the Ray of Doom's lightning, Bloonarius's fog;
	// approximated)
	glow: `${FS_HEAD} uniform sampler2D u_tex; uniform vec4 u_color; uniform float u_time; uniform vec2 u_pan;
void main() { o = vec4(u_color.rgb, u_color.a * texture(u_tex, v_uv + u_pan * u_time).r); }`,
	// outline colour, alpha 1
	outline: `${FS_HEAD} uniform vec4 u_color;
void main() { o = vec4(u_color.rgb, 1.0); }`,
	// 3DMoabStencil writes stencil only (colour mask 0)
	none: `${FS_HEAD}
void main() { o = vec4(0.0); }`,
	// UnlitScrolling: the texture moved by _Scroll x _Rate a second
	scroll: `${FS_HEAD} uniform sampler2D u_tex; uniform vec4 u_color; uniform float u_time; uniform vec2 u_pan;
void main() { o = texture(u_tex, v_uv + u_pan * u_time) * u_color; }`,
	// Shader Graphs/FakeLit (Geared): h = _HighLight at world xz x _WorldScale +
	// (_WorldXOffset, _WorldZOffset); l = |h|^_Pow x _Mul x _Color;
	// out = main + h x (l x main - main), alpha 1 (u_c1: offsets, scale, _Mul;
	// u_c2: _Color, _Pow)
	fakeLit: `${FS_HEAD} in vec3 v_wpos; uniform sampler2D u_tex, u_tex2; uniform vec4 u_c1, u_c2;
void main() {
	vec3 h = texture(u_tex2, v_wpos.xz * u_c1.z + u_c1.xy).rgb, m = texture(u_tex, v_uv).rgb;
	vec3 l = pow(abs(h), vec3(u_c2.w)) * u_c1.w * u_c2.rgb;
	o = vec4(m + h * (l * m - m), 1.0);
}`,
	// MoonDistort: the moon (_MaskTex at uv x _MoonTIlingXY + _MoonOffsetXY,
	// moved by _DistortTex scrolling at _DistortSpeed x _DistortionIntensity)
	// added on, as its height there x the mask, x _MoonColor x _MoonIntensity
	// (u_c1: distort tiling, offset; u_c2: moon tiling, offset; u_pan: speed,
	// intensity; u_color: moon colour x intensity)
	moon: `${FS_HEAD} uniform sampler2D u_tex, u_tex2, u_tex3; uniform float u_time; uniform vec4 u_color, u_c1, u_c2; uniform vec2 u_pan;
void main() {
	float d = texture(u_tex2, v_uv * u_c1.xy + u_c1.zw + vec2(0.0, u_pan.x * u_time)).r;
	vec2 q = v_uv * u_c2.xy + u_c2.zw + d * u_pan.y;
	float a = q.y * texture(u_tex3, q).r;
	o = texture(u_tex, v_uv) + clamp(a, 0.0, 1.0) * a * u_color;
}`,
	// the water shader graphs, approximated (not ported from their code):
	// waterfalls (Waterfall, WaterfallSulfur) are the noise flowing down
	// over the bottom-to-top colours with froth where it is high; ripples
	// and splashes (WaterRipples, WaterSplash) the noise drifting, in the
	// ripple colour, faded out to the mesh's edges
	flow: `${FS_HEAD} uniform sampler2D u_tex; uniform float u_time; uniform vec4 u_c1, u_c2; uniform vec2 u_pan;
void main() {
	float n = texture(u_tex, v_uv + vec2(0.0, u_time * u_pan.x)).r;
	vec3 c = mix(u_c2.rgb, u_c1.rgb, clamp(v_uv.y, 0.0, 1.0));
	o = vec4(mix(c, vec3(0.92, 1.0, 0.98), smoothstep(0.55, 0.85, n) * 0.6), 1.0);
}`,
	ripple: `${FS_HEAD} uniform sampler2D u_tex; uniform float u_time; uniform vec4 u_c1;
void main() {
	float n = texture(u_tex, v_uv * 2.0 + vec2(u_time * 0.05, u_time * 0.03)).r;
	vec2 e = sin(3.14159 * clamp(v_uv, 0.0, 1.0));
	o = vec4(u_c1.rgb, smoothstep(0.45, 0.8, n) * e.x * e.y * 0.55);
}`,
	// a soft beam (GodRay): the noise drifting, in the colour, faded to the edges
	soft: `${FS_HEAD} uniform sampler2D u_tex; uniform float u_time; uniform vec4 u_color; uniform vec2 u_pan;
void main() {
	vec2 e = sin(3.14159 * clamp(v_uv, 0.0, 1.0));
	o = vec4(u_color.rgb, texture(u_tex, v_uv + u_pan * u_time).r * e.x * e.y * u_color.a);
}`,
	// Sprites/Default: texture x vertex colour x _Color x _RendererColor,
	// premultiplied
	sprite: `${FS_HEAD} uniform sampler2D u_tex; uniform vec4 u_color;
void main() { vec4 c = texture(u_tex, v_uv) * v_color * u_color; o = vec4(c.rgb * c.a, c.a); }`,
};

// material values -> what a pass's program reads. tex: the texture
// property; st: use its tiling/offset (only shaders whose code applies
// _MainTex_ST / _BaseMap_ST do)
const W = [1, 1, 1, 1];
const col = (m, k, d = W) => m.c?.[k] ?? d;
const flt = (m, k, d) => m.f?.[k] ?? d;
const texOnly = (m) => ({ fs: "tex", tex: "_MainTex", color: W });
const texCol = (m) => ({ fs: "tex", tex: "_MainTex", color: col(m, "_Color") });
// the first of these a material has
const pick = (m, ks, d = W) => { for (const k of ks) if (m.c?.[k]) return m.c[k]; return d; };
// (the main texture of a shader not ported: one of these, x its colour; null: not drawn)
const guess = (m) => {
	const k = ["_MainTex", "_MainTexture", "_BaseMap", "_BaseTex", "_Diffuse"].find((x) => m.tex?.[x]);
	return k ? { fs: "tex", tex: k, color: pick(m, ["_Color", "_BaseColor"]) } : null;
};
const none = () => null;
const glow = (tex, c, a, pan) => (m) => ({ fs: "glow", tex, st: true, color: [...pick(m, c).slice(0, 3), a(m)], pan: pan(m) });
const beam = (m) => {
	const t = !!m.tex?._MainTex;
	return { fs: "beam", tex: t ? "_MainTex" : null, st: true, c1: col(m, "_Color1"), c2: col(m, "_Color2"), c3: [Math.max(1, flt(m, "_BeamPower", 4) * 0.25), 0.3, t ? 1 : 0, 0], pan: [0, -col(m, "_Speed", [0, 6])[1] * 0.25] };
};
const fireball = (m) => ({ fs: "fireball", tex: "_Pulse", st: true, c1: col(m, "_FresInner"), c2: col(m, "_FresOuter"), color: col(m, "_FlameColor"), c3: [Math.min(1.3, flt(m, "_InnerIntensity", 1)), 1.2, flt(m, "_FresPow", 2) * 0.5, Math.min(1, flt(m, "_Pulse_Intensity", 1) * 0.5)] });
export const PASSES = {
	"NinjaKiwi/BTD6/UnlitWithDiffuse": [(m) => ({ fs: "tex", tex: "_MainTex", color: col(m, "_Color") })],
	"NinjaKiwi/BTD6/3DMoab": [texOnly],
	"NinjaKiwi/BTD6/3DMoabOverlay": [texOnly],
	"NinjaKiwi/BTD6/Lit": [(m) => ({ fs: "tex", tex: "_MainTex", st: true, color: W })],
	"NinjaKiwi/BTD6/3DMoabStencil": [() => ({ fs: "none" })],
	"NinjaKiwi/BTD6/3DMoabOutline": [(m) => ({ fs: "outline", outline: flt(m, "_OutlineThickness", 1), vertexAlpha: 0, color: col(m, "_OutlineColor", [0, 0, 0, 1]) })],
	"NinjaKiwi/BTD6/Shadow": [(m) => ({ fs: "texPremul", tex: "_MainTex" })],
	// main pass, then the "Outline" pass the Tower Outlines renderer feature
	// draws: 0.7 x _OutlineColor.a x vertex alpha wide
	"NinjaKiwi/SimpleUnlitOutline": [
		(m) => ({ fs: "texPremul", tex: "_MainTex" }),
		(m) => { const c = col(m, "_OutlineColor", [0, 0, 0, 1]); return { fs: "outline", outline: 0.7 * c[3], vertexAlpha: 1, color: c }; },
	],
	"NinjaKiwi/BTD6/Gradient_3Color": [(m) => ({ fs: "gradient3", top: col(m, "_ColorTop"), mid: col(m, "_ColorMid"), bot: col(m, "_ColorBot"), middle: flt(m, "_Middle", 0.5) })],
	"Universal Render Pipeline/Unlit": [(m) => ({ fs: "urpUnlit", tex: "_BaseMap", st: true, color: col(m, "_BaseColor"), transparent: flt(m, "_Surface", 0) })],
	"Sprites/Default": [(m) => ({ fs: "sprite", color: col(m, "_Color") })],
	"Shader Graphs/WaterPanning": [(m) => ({ fs: "sea", tex: "_Water_Texture", c1: col(m, "_Dark_Water_Colour"), c2: col(m, "_Medium_Water_Colour"), pan: col(m, "_Water_Speed", [0.4, -0.4, 0, 0]).slice(0, 2) })],
	"Shader Graphs/ShoreFoam": [(m) => ({ fs: "foam", tex: Object.keys(m.tex || {})[0], c1: col(m, "_Wave_Colour"), pan: [flt(m, "_Wave_Scroll_Speed", 0.16), 0] })],
	// UnlitWithDiffuseScrolling: the texture as is, offset by _ScrollX/_ScrollY (which a script moves)
	"NinjaKiwi/BTD6/UnlitWithDiffuseScrolling": [(m) => ({ fs: "scroll", tex: "_MainTex", color: W, pan: [0, 0] })],
	"NinjaKiwi/BTD6/UnlitScrolling": [(m) => { const r = flt(m, "_Rate", 0), d = col(m, "_Scroll", [0, 0, 0, 0]); return { fs: "scroll", tex: "_MainTex", color: W, pan: [d[0] * r, d[1] * r] }; }],
	"Shader Graphs/FakeLit": [(m) => ({ fs: "fakeLit", tex: "_MainTex", tex2: "_HighLight", c1: [flt(m, "_WorldXOffset", 0), flt(m, "_WorldZOffset", 0), flt(m, "_WorldScale", 0), flt(m, "_Mul", 1)], c2: [...col(m, "_Color").slice(0, 3), flt(m, "_Pow", 1)] })],
	// not ported yet, drawn as their texture x colour (lighting, distortion,
	// lerps and wiggles left out)
	"NinjaKiwi/BTD6/UnlitWithDiffuseTransparent": [texCol],
	"Shader Graphs/UnlitWithDiffuseLerp": [texCol],
	"NinjaKiwi/BTD6/MoonDistort": [(m) => {
		const t = col(m, "_DistortTiling", [1, 1, 0, 0]), o = col(m, "_DistortOffset", [0, 0, 0, 0]), mt = col(m, "_MoonTIlingXY", [1, 1, 0, 0]), mo = col(m, "_MoonOffsetXY", [0, 0, 0, 0]), k = flt(m, "_MoonIntensity", 0);
		return { fs: "moon", tex: "_MainTex", tex2: "_DistortTex", tex3: "_MaskTex", c1: [t[0], t[1], o[0], o[1]], c2: [mt[0], mt[1], mo[0], mo[1]], pan: [flt(m, "_DistortSpeed", 0), flt(m, "_DistortionIntensity", 0)], color: col(m, "_MoonColor", [0, 0, 0, 0]).map((x) => x * k) };
	}],
	"Unlit/Texture": [texCol],
	"Unlit/Transparent": [texCol],
	"Unlit/ColorSwap": [texCol],
	"unlit/Flag": [texCol],
	"Shader Graphs/Dissolve": [texCol],
	"Shader Graphs/WPOShadow": [texOnly],
	"Shader Graphs/Swirl": [(m) => ({ fs: "tex", tex: "_Swirl_Texture", color: W })],
	"Shader Graphs/ScrollingTransparentCutOut": [(m) => ({ fs: "tex", tex: "_Diffuse", color: [1, 1, 1, flt(m, "_Alpha", 1)] })],
	"NinjaKiwi/BTD6/LitMonkey": [texOnly],
	"NinjaKiwi/BTD6/LitTransparentScroll": [(m) => { const r = flt(m, "_Scroll", 0); return { fs: "scroll", tex: "_MainTex", st: true, color: col(m, "_Color"), pan: [flt(m, "_ScrollX", 0) * r, flt(m, "_ScrollY", 0) * r] }; }],
	"BTD6/CartoonAddictive": [texOnly],
	"Unlit/DroneLight": [(m) => ({ fs: "tex", tex: "_BaseTex", color: col(m, "_ColorTint") })],
	"Shader Graphs/ParticleGlow": [(m) => ({ fs: "tex", tex: "_MainTex", color: col(m, "_Tint") })],
	"Shader Graphs/Aurora": [(m) => ({ fs: "tex", tex: "_Mask", color: [...col(m, "_Color").slice(0, 3), flt(m, "_Alpha", 0.2)] })],
	"Universal Render Pipeline/Particles/Unlit": [(m) => ({ fs: "urpUnlit", tex: "_BaseMap", st: true, color: col(m, "_BaseColor"), transparent: flt(m, "_Surface", 0) })],
	"Universal Render Pipeline/2D/Sprite-Unlit-Default": [texCol],
	"Mobile/Particles/Alpha Blended": [texOnly],
	// (URP/Lit, Standard with no texture: grey placeholders)
	"Universal Render Pipeline/Lit": [(m) => (m.tex?._BaseMap ? { fs: "urpUnlit", tex: "_BaseMap", st: true, color: col(m, "_BaseColor"), transparent: flt(m, "_Surface", 0) } : null)],
	"Standard": [(m) => (m.tex?._MainTex ? texCol(m) : null)],
	"Shader Graphs/Ethereal": [guess],
	"Shader Graphs/PhayzeCamoDownURP": [guess],
	"Shader Graphs/Molotov": [guess],
	"Shader Graphs/Waterfall": [(m) => ({ fs: "flow", tex: "_Water_Noise_Texture", c1: pick(m, ["_Waterfall_Top_Colour", "_TopLight", "_Base_Colour_Light", "_Foam_Colour_Light"]), c2: pick(m, ["_Waterfall_Bottom_Colour", "_BotDark", "_Base_Colour_Dark", "_Foam_Colour_Dark"]), pan: [-0.35, 0] })],
	"Shader Graphs/WaterfallSulfur": [(m) => ({ fs: "flow", tex: "_Water_Noise_Texture", c1: pick(m, ["_Waterfall_Top_Colour"]), c2: pick(m, ["_Waterfall_Bottom_Colour"]), pan: [-0.35, 0] })],
	"Shader Graphs/WaterRipples": [(m) => ({ fs: "ripple", tex: "_Noise_Texture", c1: pick(m, ["_RippleColor", "_Ripple_Colour"]) })],
	"Shader Graphs/WaterSplash": [(m) => ({ fs: "ripple", tex: "_Noise_Texture", c1: [...pick(m, ["_Ripple_Colour", "_RippleColor"]).slice(0, 3), 1] })],
	"NinjaKiwi/BTD6/Pool": [(m) => { const p = col(m, "_NoiseScroll", [0.1, 0.1, 0, 0]); return { fs: "sea", tex: "_NoiseTex", c1: col(m, "_DepthLight"), c2: col(m, "_DepthDark"), pan: [p[0] * 3, p[1] * 3] }; }],
	"Shader Graphs/Cloud1": [(m) => { const p = col(m, "_Speed", [0.02, 0.02, 0, 0]); return { fs: "sea", tex: "_Cloud_Noise", c1: col(m, "_Color1"), c2: col(m, "_Color0"), pan: [p[0] * 10, p[1] * 10] }; }],
	"NinjaKiwi/BTD6/GodRay": [(m) => ({ fs: "soft", tex: "_Noise", color: [...pick(m, ["_RayColor", "_BeamColor"]).slice(0, 3), 0.35], pan: col(m, "_Speed", [0.02, 0, 0, 0]).slice(0, 2) })],
	// effects whose look is all in their code (lightning strips, noise fog,
	// TextMeshPro text, the fog of war mask, an invisible colour): not drawn
	"Lightning": [none],
	"DartlingLightning": [glow("_Lightning01", ["_Color0"], () => 1, (m) => col(m, "_LightningSpd", [0, -1]).slice(0, 2))],
	"NinjaKiwi/BTD6/Cloud02": [glow("_CloudNoise", ["_Color0"], () => 0.45, () => [0.02, 0.01])],
	"Shader Graphs/WindBoost": [glow("_Texture2D", ["_LightningColour", "_LightningColor"], (m) => flt(m, "_Opacity", 1), (m) => [flt(m, "_Speed", 0) * 0.1, flt(m, "_Speed1", 0) * 0.1])],
	"Shader Graphs/FireballCore": [fireball], "Shader Graphs/BeamLight": [beam], "Shader Graphs/BeamLightMesh": [beam],
	"Shader Graphs/MonkeyBoostDiscoFloor": [(m) => ({ fs: "tex", tex: Object.keys(m.tex || {})[0], color: W })], "Shader Graphs/ScrollingCutOut": [none],
	"TextMeshPro/Distance Field": [none], "TextMeshPro/Mobile/Distance Field": [none],
	"NinjaKiwi/BTD6/FogOfWarInfluence": [none], "Unlit/Color": [none],
};

// every (vertex, fragment) pair a pass can need, built on first use
export class Programs {
	constructor(G) { this.G = G; this.cache = new Map(); }
	get(vs, fs) {
		const k = `${vs}|${fs}`;
		let p = this.cache.get(k);
		if (!p) { p = this.G.program(VS[vs], FS[fs], k); this.cache.set(k, p); }
		return p;
	}
}
