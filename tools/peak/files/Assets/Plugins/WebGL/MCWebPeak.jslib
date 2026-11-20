// MCWebPlatform (Assets/MCWeb/Managers) calls these.
mergeInto(LibraryManager.library, {
	// The play page sets window.mcwebPlayerName to the MC-Web account name.
	MCWebPlayerName: function () {
		var name = "";
		try { name = String(window.mcwebPlayerName || ""); } catch (e) {}
		var size = lengthBytesUTF8(name) + 1;
		var out = _malloc(size);
		stringToUTF8(name, out, size);
		return out;
	},
	// PlayerPrefs and the game's files live in memory until stored in the
	// browser (IndexedDB): store them now, one store at a time.
	MCWebSaveNow: function () {
		var mount = Module.__unityIdbfsMount;
		if (mount && typeof IDBFS !== "undefined" && IDBFS.queuePersist) {
			IDBFS.queuePersist(mount.mount);
			return;
		}
		if (_MCWebSaveNow.busy) { _MCWebSaveNow.again = true; return; }
		_MCWebSaveNow.busy = true;
		FS.syncfs(false, function (err) {
			_MCWebSaveNow.busy = false;
			if (err) console.error("MC-Web: storing the game's files failed", err);
			if (_MCWebSaveNow.again) { _MCWebSaveNow.again = false; _MCWebSaveNow(); }
		});
	},
});
