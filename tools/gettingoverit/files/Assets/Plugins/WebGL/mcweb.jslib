// Calls from the game (MCWeb.cs) to the play page (web/games/gettingoverit/play/main.js).
mergeInto(LibraryManager.library, {
	MCWebFinished: function (seconds) {
		if (window.goiPage) window.goiPage.finished(seconds);
	},
	MCWebScene: function (name) {
		if (window.goiPage) window.goiPage.scene(UTF8ToString(name));
	},
	MCWebQuit: function () {
		if (window.goiPage) window.goiPage.quit();
	},
});
