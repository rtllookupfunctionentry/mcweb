import assert from 'node:assert/strict';
import test from 'node:test';
import { mountSaves } from '../web/games/angrybirds/runtime/saves.js';

const dataDir = '/data/data/com.rovio.angrybirdsgo';
const filesDir = dataDir + '/files';
const cacheDir = dataDir + '/cache';
const profile = dataDir + '/save_guest.dat';
const backup = dataDir + '/save_guest_backup.dat';

function fixture(records = new Map()) {
	const roots = [], files = new Map();
	return {
		roots, files,
		emu: { vfsRoot: (path) => roots.push(path), vfsPut: (path, bytes) => files.set(path, bytes) },
		store: {
			loadAll: async () => records,
			put(path, bytes) { if (bytes === null) records.delete(path); else records.set(path, bytes); },
		},
	};
}

test('Go restores root-level progress alongside existing files/ saves', async () => {
	const bytes = new Uint8Array([1, 2, 3]), registry = new Uint8Array([4]);
	const records = new Map([['fusion.registry', registry]]);
	const first = fixture(records);
	await mountSaves(first.emu, first.store, { dataDir, filesDir, cacheDir });
	assert.deepEqual(first.roots, [dataDir]);
	first.emu.onFileSaved(profile + '.tmp', bytes);
	first.emu.onFileSaved(cacheDir + '/asset', bytes);
	first.emu.onFileSaved(profile, bytes);
	first.emu.onFileSaved(backup, bytes);
	assert.deepEqual([...records.keys()], ['fusion.registry', profile, backup]);

	const second = fixture(records);
	await mountSaves(second.emu, second.store, { dataDir, filesDir, cacheDir });
	assert.deepEqual(second.files, new Map([[filesDir + '/fusion.registry', registry], [profile, bytes], [backup, bytes]]));
	second.emu.onFileSaved(backup, null);
	assert.equal(records.has(backup), false);
});

test('other Angry Birds games keep their existing relative save keys', async () => {
	const dir = '/data/data/com.rovio.angrybirds/files';
	const bytes = new Uint8Array([1]);
	const records = new Map([['settings.lua', bytes], [profile, bytes]]);
	const { emu, store, roots, files } = fixture(records);
	await mountSaves(emu, store, { filesDir: dir });
	assert.deepEqual(roots, [dir]);
	assert.deepEqual(files, new Map([[dir + '/settings.lua', bytes]]));
	emu.onFileSaved(dir + '/progress.lua', bytes);
	assert.equal(records.get('progress.lua'), bytes);
});
