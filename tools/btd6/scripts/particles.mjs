// A ParticleSystem (and its ParticleSystemRenderer) -> the compact form the
// play scripts' particles.js simulates. Only the modules the game's effects
// use that a top-down camera shows are kept; a module that is off is left out.
//   curve: a number (constant), [min, max] (two constants), { k: [t, v, in, out, ...], s }
//          (a curve x scalar), or { k, m, s } (between two curves)
//   colour: { c: [r, g, b, a] }, { c, c2 } (between two), { g } (a gradient, over the
//           particle's life / the system's duration), { g, g2 } (between two), { g, rnd: 1 }
//   gradient: { c: [t, r, g, b, ...], a: [t, a, ...] }
const R = (x) => Math.round(x * 1e4) / 1e4;
const keys = (c) => c.m_Curve.flatMap((k) => [R(k.time), R(k.value), finite(k.inSlope), finite(k.outSlope)]);

function curve(mm, scale = 1) {
	if (!mm) return 0;
	switch (mm.minMaxState) {
		case 0: return R(mm.scalar * scale);
		case 3: return [R(mm.minScalar * scale), R(mm.scalar * scale)];
		case 1: return mm.maxCurve.m_Curve.length ? { k: keys(mm.maxCurve), s: R(mm.scalar * scale) } : R(mm.scalar * scale);
		case 2: return { k: keys(mm.maxCurve), m: keys(mm.minCurve), s: R(mm.scalar * scale) };
		default: return R(mm.scalar * scale);
	}
}
// (stepped keys carry infinite slopes)
const finite = (x) => (Number.isFinite(x) ? R(x) : x > 0 ? 1e9 : -1e9);

function gradient(g) {
	const c = [], a = [];
	for (let i = 0; i < g.m_NumColorKeys; i++) { const k = g["key" + i]; c.push(R(g["ctime" + i] / 65535), R(k.r), R(k.g), R(k.b)); }
	for (let i = 0; i < g.m_NumAlphaKeys; i++) a.push(R(g["atime" + i] / 65535), R(g["key" + i].a));
	return g.m_Mode === 1 ? { c, a, step: 1 } : { c, a };
}
const rgba = (c) => [R(c.r), R(c.g), R(c.b), R(c.a)];
function colour(mm) {
	switch (mm.minMaxState) {
		case 0: return { c: rgba(mm.maxColor) };
		case 2: return { c: rgba(mm.minColor), c2: rgba(mm.maxColor) };
		case 1: return { g: gradient(mm.maxGradient) };
		case 3: return { g: gradient(mm.minGradient), g2: gradient(mm.maxGradient) };
		case 4: return { g: gradient(mm.maxGradient), rnd: 1 };
		default: return { c: [1, 1, 1, 1] };
	}
}
const v3 = (v) => [R(v.x), R(v.y), R(v.z)];
const DEG = Math.PI / 180;

export function particleSystem(d) {
	const im = d.InitialModule, o = {
		dur: R(d.lengthInSec), loop: d.looping ? 1 : 0, prewarm: d.prewarm ? 1 : 0, speed: R(d.simulationSpeed || 1),
		delay: curve(d.startDelay), world: d.moveWithTransform === 1 ? 1 : 0, scaling: d.scalingMode,
		life: curve(im.startLifetime), v: curve(im.startSpeed), size: curve(im.startSize), color: colour(im.startColor),
		rot: curve(im.startRotation), flipRot: R(im.randomizeRotationDirection || 0), grav: curve(im.gravityModifier), max: im.maxNumParticles,
	};
	if (!d.playOnAwake) o.wake = 0; // waits for a script's Play()
	if (im.size3D) { o.sizeY = curve(im.startSizeY); o.sizeZ = curve(im.startSizeZ); }
	const em = d.EmissionModule;
	if (em.enabled) {
		o.rate = curve(em.rateOverTime);
		const dist = curve(em.rateOverDistance);
		if (dist) o.rateDist = dist;
		const bursts = (em.m_Bursts || []).slice(0, em.m_BurstCount ?? 99).map((b) => [R(b.time), curve(b.countCurve), b.cycleCount, R(b.repeatInterval), R(b.probability ?? 1)]);
		if (bursts.length) o.bursts = bursts;
	} else o.rate = 0;
	const sh = d.ShapeModule;
	if (sh.enabled) {
		o.shape = {
			type: sh.type, r: R(sh.radius?.value ?? 0), rt: R(sh.radiusThickness ?? 1), angle: R(sh.angle * DEG), arc: R((sh.arc?.value ?? 360) * DEG), len: R(sh.length),
			pos: v3(sh.m_Position), rot: v3(sh.m_Rotation).map((x) => R(x * DEG)), scl: v3(sh.m_Scale), rndDir: R(sh.randomDirectionAmount || 0), sphDir: R(sh.sphericalDirectionAmount || 0),
			rndPos: R(sh.randomPositionAmount || 0), box: sh.boxThickness ? v3(sh.boxThickness) : undefined, donut: R(sh.donutRadius || 0),
		};
	}
	const sz = d.SizeModule;
	if (sz.enabled) { o.sol = curve(sz.curve); if (sz.separateAxes) { o.solY = curve(sz.y); o.solZ = curve(sz.z); } }
	const rm = d.RotationModule;
	if (rm.enabled) o.rol = curve(rm.curve);
	const cm = d.ColorModule;
	if (cm.enabled) o.col = colour(cm.gradient);
	const uv = d.UVModule;
	if (uv.enabled && uv.mode === 0) o.uv = { tx: uv.tilesX, ty: uv.tilesY, frame: curve(uv.frameOverTime), start: curve(uv.startFrame), cycles: R(uv.cycles || 1), row: uv.animationType === 1 ? (uv.rowMode === 1 ? -1 : uv.rowIndex) : null, time: uv.timeMode, fps: R(uv.fps || 30) };
	const vm = d.VelocityModule;
	if (vm.enabled) o.vol = { x: curve(vm.x), y: curve(vm.y), z: curve(vm.z), world: vm.inWorldSpace ? 1 : 0, radial: curve(vm.radial), orbit: [curve(vm.orbitalX), curve(vm.orbitalY), curve(vm.orbitalZ)], mod: curve(vm.speedModifier) };
	const lv = d.ClampVelocityModule;
	if (lv.enabled) o.lim = { mag: curve(lv.magnitude), damp: R(lv.dampen), drag: curve(lv.drag) };
	const fm = d.ForceModule;
	if (fm.enabled) o.force = { x: curve(fm.x), y: curve(fm.y), z: curve(fm.z), world: fm.inWorldSpace ? 1 : 0 };
	// noise: a smooth field that pushes the particles about (strength, x/y/z apart
	// or together; the field's scale; how fast it scrolls; damping: strength / frequency)
	const nm = d.NoiseModule;
	if (nm?.enabled) o.noise = { s: curve(nm.strength), sy: nm.separateAxes ? curve(nm.strengthY) : undefined, sz: nm.separateAxes ? curve(nm.strengthZ) : undefined, f: R(nm.frequency), scroll: curve(nm.scrollSpeed), damp: nm.damping ? 1 : 0, pos: nm.positionAmount ? curve(nm.positionAmount) : 1 };
	// trails behind the particles (the Particles mode): each kept for life x
	// the particle's lifetime, a point each minDist; width (w) and colour (colT)
	// along the trail, colour (col) over the particle's life
	const tm = d.TrailModule;
	if (tm?.enabled && tm.mode === 0) {
		o.trail = { ratio: R(tm.ratio), life: curve(tm.lifetime), minDist: R(tm.minVertexDistance), die: tm.dieWithParticles ? 1 : 0, sizeW: tm.sizeAffectsWidth ? 1 : 0, sizeL: tm.sizeAffectsLifetime ? 1 : 0, inherit: tm.inheritParticleColor ? 1 : 0, col: colour(tm.colorOverLifetime), w: curve(tm.widthOverTrail), colT: colour(tm.colorOverTrail), texMode: tm.textureMode };
	}
	return o;
}

// ParticleSystemRenderer: how its particles draw. mode 0 billboard, 1
// stretched, 2 horizontal, 3 vertical, 4 mesh (drawn as billboards here)
// a TrailRenderer: how long its points last (time), how far apart (minDist),
// its width (keys over its length, x w) and colour (a gradient over its
// length), the texture's mode (0 stretched, 1 tiled; scale) and whether it
// starts emitting
export function trailRenderer(d, material) {
	const p = d.m_Parameters;
	return {
		on: d.m_Enabled ? 1 : 0, mat: material, time: R(d.m_Time), minDist: R(d.m_MinVertexDistance), w: R(p.widthMultiplier), wk: keys(p.widthCurve), g: gradient(p.colorGradient),
		texMode: p.textureMode, texScale: R(p.textureScale?.x ?? 1), align: p.alignment, layer: d.m_SortingLayer, order: d.m_SortingOrder, emit: d.m_Emitting ? 1 : 0,
	};
}
// (tmat: the material of its particles' trails)
export function particleRenderer(d, material, mesh, tmat = null) {
	return {
		on: d.m_Enabled ? 1 : 0, mat: material, tmat, mode: d.m_RenderMode, mesh, layer: d.m_SortingLayer, order: d.m_SortingOrder,
		len: R(d.m_LengthScale), vel: R(d.m_VelocityScale), maxSize: R(d.m_MaxParticleSize), align: d.m_RenderAlignment, pivot: v3(d.m_Pivot), flip: v3(d.m_Flip || { x: 0, y: 0, z: 0 }), sort: d.m_SortMode,
	};
}
