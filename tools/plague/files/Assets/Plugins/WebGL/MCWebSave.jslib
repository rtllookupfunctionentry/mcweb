// MCWebSaves (MCWebSteam.cs) calls these. The game's files
// (Application.persistentDataPath, in Unity's IndexedDB folder) live in
// memory until stored: with IDBFS.queuePersist when Unity says which folder
// is its own (batched with any store already running), otherwise with
// FS.syncfs, one at a time.
mergeInto(LibraryManager.library, {
	$MCWebSaveSync: function () {
		var mount = Module.__unityIdbfsMount;
		if (mount && typeof IDBFS !== "undefined" && IDBFS.queuePersist) {
			IDBFS.queuePersist(mount.mount);
			return;
		}
		if (MCWebSaveSync.busy) {
			MCWebSaveSync.again = true;
			return;
		}
		MCWebSaveSync.busy = true;
		FS.syncfs(false, function (err) {
			MCWebSaveSync.busy = false;
			if (err) console.error("MC-Web: storing the game's files failed", err);
			if (MCWebSaveSync.again) {
				MCWebSaveSync.again = false;
				MCWebSaveSync();
			}
		});
	},
	MCWebSave_Store__deps: ["$MCWebSaveSync"],
	MCWebSave_Store: function () {
		MCWebSaveSync();
	},
	MCWebSave_StoreEvery__deps: ["$MCWebSaveSync"],
	MCWebSave_StoreEvery: function (ms) {
		setInterval(MCWebSaveSync, ms);
	},
	// The game page (this frame's parent) reports achievements to the site.
	MCWebSave_Achievement: function (name) {
		var id = UTF8ToString(name);
		try {
			var report = window.parent && window.parent.mcwebAchievement;
			if (report) report("plague", id);
		} catch (e) {}
	},
});
