// MCWebSteam.cs calls these; they pass the game's Steam calls to the page's
// window.MCWebSFNet (sf-net.js). Without it (no page script) the game plays
// on one PC only: no lobby opens and nothing is sent.
mergeInto(LibraryManager.library, {
	// This player's id (a random 31-bit number for this visit), 0 without the page.
	MCWebSF_Start: function () { var n = window.MCWebSFNet; return n ? n.start() : 0; },
	// The site account's username: the in-game name. C# frees the string.
	MCWebSF_Name: function () {
		var n = window.MCWebSFNet;
		var text = n ? n.name() : "";
		var size = lengthBytesUTF8(text) + 1;
		var buffer = _malloc(size);
		stringToUTF8(text, buffer, size);
		return buffer;
	},
	MCWebSF_Call: function (op, arg) { var n = window.MCWebSFNet; if (n) n.call(UTF8ToString(op), UTF8ToString(arg)); },
	// The next event as UTF-8 text in the buffer: its length, 0 for none, or
	// minus the size needed when the buffer is too small (the event stays).
	MCWebSF_NextEvent: function (buffer, size) {
		var n = window.MCWebSFNet;
		var text = n ? n.peekEvent() : null;
		if (text == null) return 0;
		var need = lengthBytesUTF8(text);
		if (need + 1 > size) return -(need + 1);
		stringToUTF8(text, buffer, size);
		n.shiftEvent();
		return need;
	},
	MCWebSF_Send: function (to, reliable, channel, data, size) {
		var n = window.MCWebSFNet;
		return n && n.send(to >>> 0, !!reliable, channel, HEAPU8.subarray(data, data + size)) ? 1 : 0;
	},
	// The next packet into the buffer: its length, -1 for none, or minus the
	// size needed (below -1) when the buffer is too small. info = [from, channel].
	MCWebSF_Receive: function (buffer, size, info) {
		var n = window.MCWebSFNet;
		return n ? n.receiveInto(HEAPU8, buffer, size, HEAP32, info >> 2) : -1;
	},
	// 0: no link to that player, 1: a direct link, 2: through the relay or the host.
	MCWebSF_Linked: function (peer) { var n = window.MCWebSFNet; return n ? n.linked(peer >>> 0) : 0; },
});
