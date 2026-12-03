// Hats, visors and skins (the free ones in the pack: values.cosmetics) and how
// a crewmate wears them (CosmeticsLayer, HatParent, VisorLayer, SkinLayer).
// Front to back: the visor, the hat's front layer, the visor again if it's
// one that sits behind hats, the skin, the body, the hat's back layer. A hat
// marked InFront is all front layer; one with a back image puts it behind and
// its main image in front; any other is drawn behind the body. A hat that
// blocks visors hides the visor.
// In the world the hat sits where the body's frame puts its node 0 (a
// NoBounce hat: node 1, with the head) and the visor on node 1, and the skin
// plays its own clip in step with the body's (none on a ghost); on a
// PoolablePlayer in a UI prefab they go on its Cosmetics nodes as it stands.
// (The layer order, the hat rules and NoBounce are read from the prefabs' and
// data's fields; how the game uses them is a guess.)
import { frameAt, frameIndex } from "./world.js";

export const NO_LOOK = { hat: "hat_NoHat", visor: "visor_EmptyVisor", skin: "skin_None" };
const KINDS = { hat: "hats", visor: "visors", skin: "skins" };
const SPACING = 1e-7, UI_SPACING = 0.001; // CosmeticsLayer.zIndexSpacing (Player, PoolablePlayer)
const LAYER = { back: 1, skin: -1, visorUnder: -2, front: -3, visor: -4 };
const IDLE_NODE = [-0.04, 0.575, -0.04, 0.575]; // PoolablePlayer's HatSlot

const cache = new WeakMap();
export class Cosmetics {
	static of(A) {
		let c = cache.get(A);
		if (!c) cache.set(A, (c = new Cosmetics(A.manifest.values?.cosmetics)));
		return c;
	}

	constructor(c = {}) {
		this.lists = {};
		this.byId = {};
		for (const [kind, key] of Object.entries(KINDS)) {
			this.lists[kind] = c[key] || [];
			this.byId[kind] = new Map(this.lists[kind].map((item) => [item.id, item]));
		}
	}

	item(kind, id) { return this.byId[kind].get(id) || null; }

	// A look with only what the pack has (anything else: none).
	clean(look) {
		const out = {};
		for (const kind of Object.keys(KINDS)) out[kind] = this.byId[kind].has(look?.[kind]) ? look[kind] : NO_LOOK[kind];
		return out;
	}

	// What a look draws, facing right or (flip) left: the items, and each
	// layer's sprite key or null. Facing left everything is mirrored; an
	// item's left image (words on it, say) is drawn mirrored in its place.
	layers(look, flip) {
		const hat = this.item("hat", look?.hat), visor = this.item("visor", look?.visor), skin = this.item("skin", look?.skin);
		const out = { hat, visor, skin, back: null, front: null, face: null, faceLayer: visor?.behindHats ? LAYER.visorUnder : LAYER.visor };
		const pick = (right, left) => (flip && left) || right || null;
		if (hat?.main) {
			const main = pick(hat.main, hat.leftMain), back = pick(hat.back, hat.leftBack);
			if (hat.inFront) out.front = main;
			else if (back) { out.back = back; out.front = main; }
			else out.back = main;
		}
		if (visor?.idle && !hat?.blocksVisors) out.face = pick(visor.idle, visor.left);
		return out;
	}
}

// Draws what a crewmate wears over its body in the world. anim / key / t:
// the body's clip as drawn (key: idle, walk, ghost, enterVent, exitVent);
// x, y, z, flip, scale, seen, tint: as the body's; colors: { body, back }
// for items that take the player's colour.
export function wear(gfx, A, look, { anim, key, t, x, y, z, flip, scale, colors, seen, tint }) {
	const L = Cosmetics.of(A).layers(look, flip);
	const node = anim?.nodes?.[frameIndex(anim, t)] || IDLE_NODE;
	const put = (sprite, nx, ny, dz, match) => {
		const s = sprite && A.sprite(sprite);
		if (!s) return;
		gfx.sprite(s, { x: x + scale * (flip ? -nx : nx), y: y + scale * ny, z: z + dz * SPACING, flip, scale, seen, tint, ...(match ? colors : null) });
	};
	const [hx, hy] = L.hat?.noBounce ? [node[2], node[3]] : [node[0], node[1]];
	put(L.back, hx, hy, LAYER.back, L.hat?.match);
	put(L.front, hx, hy, LAYER.front, L.hat?.match);
	put(L.face, node[2], node[3], L.faceLayer, L.visor?.match);
	if (L.skin && key !== "ghost") {
		const clip = L.skin.anims?.[key] && A.manifest.anims[L.skin.anims[key]];
		const frame = clip ? frameAt(clip, t) : key === "idle" ? L.skin.idle : null;
		if (frame) put(frame, 0, 0, LAYER.skin, L.skin.match);
	}
}

// Puts a look on a PoolablePlayer in a UI scene (base: its path, "" for the
// scene's root), facing right or (flip) left as its body does; alpha: how
// solid (a fading line-up); ghost: no skin, the hat and visor where the
// ghost's frame has its head; eject: the skin's ejected frame
// (SkinViewData.EjectFrame, while it spins out of the ship).
export function dress(scene, base, look, colors, { flip = false, alpha = 1, ghost = false, eject = false } = {}) {
	const at = (p) => (base ? base + "/" + p : p);
	if (!scene.has(at("Cosmetics"))) return;
	const { A } = scene.ctx, L = Cosmetics.of(A).layers(look, flip);
	const node = ghost ? A.manifest.anims.ghost?.nodes?.[0] : null;
	scene.show(at("Cosmetics"), true);
	if (scene.has(at("Cosmetics/PetSlot"))) scene.show(at("Cosmetics/PetSlot"), false);
	// Facing left: mirrored about the player's middle.
	const place = (n, pos) => {
		const m = n.m, [x, y] = pos || [m[4], m[5]];
		n.local = flip ? [-m[0], m[1], -m[2], m[3], -x, y] : pos ? [m[0], m[1], m[2], m[3], x, y] : undefined;
	};
	const set = (path, sprite, dz, match, pos) => {
		if (!scene.has(at(path))) return;
		const n = scene.get(at(path));
		n.sprite = sprite || null;
		n.dz = n.z + dz * UI_SPACING;
		n.body = match ? colors.body : undefined;
		n.back = match ? colors.back : undefined;
		n.color = alpha < 1 ? [1, 1, 1, alpha] : undefined;
		// (The hat's layers sit in HatSlot, which is the one placed.)
		if (!path.startsWith("Cosmetics/HatSlot/")) place(n, pos);
	};
	if (scene.has(at("Cosmetics/HatSlot"))) place(scene.get(at("Cosmetics/HatSlot")), node && (L.hat?.noBounce ? node.slice(2) : node));
	set("Cosmetics/HatSlot/Back", L.back, LAYER.back, L.hat?.match);
	set("Cosmetics/HatSlot/Front", L.front, LAYER.front, L.hat?.match);
	set("Cosmetics/Visor", L.face, L.faceLayer, L.visor?.match, node?.slice(2));
	set("Cosmetics/Skin", ghost ? null : eject ? L.skin?.eject || L.skin?.idle : L.skin?.idle, LAYER.skin, L.skin?.match);
}
