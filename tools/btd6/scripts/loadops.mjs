// The order sim_model.bytes is written in lives only in the game's code:
// GameModelLoader.Load (IL2CPP, generated) calls one reader per section.
// This reads that call list straight from the player's GameAssembly.dll:
// direct calls to GameModelLoader methods, and calls to its generic methods
// (CreateArraySet<T>, Create_Records<T>, LinkArray<T>…), whose T is in the
// MethodInfo slot loaded into rdx just before the call.
export function loaderOps(il) {
	const { pe, md } = il;
	const img = md.images[il.image];
	let loader = null;
	for (let t = img.typeStart; t < img.typeStart + img.typeCount; t++) {
		const d = md.typeDef(t);
		if (d.name === "GameModelLoader" && !d.ns) { loader = d; break; }
	}
	if (!loader) throw new Error("no GameModelLoader in Assembly-CSharp");
	const byPtr = new Map();
	let load = null;
	for (let k = loader.methodStart; k < loader.methodStart + loader.methodCount; k++) {
		const p = il.methodPointer(k);
		const name = md.method(k).name;
		if (name === "Load") load = p;
		if (p && !byPtr.has(p)) byPtr.set(p, name);
	}
	if (!load) throw new Error("no GameModelLoader.Load");
	const end = il.functionEnd(load);
	const b = pe.b, from = pe.off(load), to = from + Number(end - load);
	const ops = [];
	for (let p = from; p < to - 5; p++) {
		if (b[p] !== 0xe8) continue;
		const target = pe.va(p) + 5n + BigInt(b.readInt32LE(p + 1));
		const name = byPtr.get(target);
		if (name) { ops.push({ op: name }); continue; }
		// mov rdx, [rip+disp32] (48 8B 15) a few bytes before the call
		for (const back of [10, 7, 13]) {
			const q = p - back;
			if (q < from || b[q] !== 0x48 || b[q + 1] !== 0x8b || b[q + 2] !== 0x15) continue;
			const s = il.slot(pe.va(q) + 7n + BigInt(b.readInt32LE(q + 3)));
			if (s && s.owner === "GameModelLoader") { ops.push({ op: s.method, args: s.args }); break; }
		}
	}
	return ops;
}
