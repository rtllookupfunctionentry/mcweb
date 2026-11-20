// Assets/MCWeb/Net (MCWebNet, MCWebVoice) calls these; they pass the game's
// online play and voice chat to the page's window.MCWebPeakNet
// (play/peak-net.js). Without it (no page script) the game is single player.
mergeInto(LibraryManager.library, {
	// This player's id on the relay (a random 31-bit number for this visit), 0 without the page.
	MCWebPeakNet_Start: function () { var n = window.MCWebPeakNet; return n ? n.start() : 0; },
	// The site account's name. C# frees the string.
	MCWebPeakNet_Name: function () {
		var n = window.MCWebPeakNet;
		var text = n ? n.name() : "";
		var size = lengthBytesUTF8(text) + 1;
		var buffer = _malloc(size);
		stringToUTF8(text, buffer, size);
		return buffer;
	},
	MCWebPeakNet_Call: function (op, arg) { var n = window.MCWebPeakNet; if (n) n.call(UTF8ToString(op), UTF8ToString(arg)); },
	// The next event as UTF-8 text in the buffer: its length, 0 for none, or
	// minus the size needed when the buffer is too small (the event stays).
	MCWebPeakNet_NextEvent: function (buffer, size) {
		var n = window.MCWebPeakNet;
		var text = n ? n.peekEvent() : null;
		if (text == null) return 0;
		var need = lengthBytesUTF8(text);
		if (need + 1 > size) return -(need + 1);
		stringToUTF8(text, buffer, size);
		n.shiftEvent();
		return need;
	},
	MCWebPeakNet_Send: function (to, reliable, channel, data, size) {
		var n = window.MCWebPeakNet;
		return n && n.send(to >>> 0, !!reliable, channel, HEAPU8.subarray(data, data + size)) ? 1 : 0;
	},
	// The next packet into the buffer: its length, -1 for none, or minus the
	// size needed (below -1) when the buffer is too small. info = [from, channel].
	MCWebPeakNet_Receive: function (buffer, size, info) {
		var n = window.MCWebPeakNet;
		return n ? n.receiveInto(HEAPU8, buffer, size, HEAP32, info >> 2) : -1;
	},
	// A friend's voice: how the game would play it now. Returns its level (0..1).
	MCWebPeakNet_Voice: function (userId, volume, pan, lowpass, highpass) {
		var n = window.MCWebPeakNet;
		return n ? n.voice(UTF8ToString(userId), volume, pan, lowpass, highpass) : 0;
	},
	// This player's microphone, on while transmitting. Returns its level (0..1).
	MCWebPeakNet_VoiceSelf: function (transmit) {
		var n = window.MCWebPeakNet;
		return n ? n.voiceSelf(!!transmit) : 0;
	},
});
