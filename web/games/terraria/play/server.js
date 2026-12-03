// Starts a second copy of the game as a dedicated server (no window, no sound) and
// connects its network to the page that made this frame.
import { serveFrame } from "./net.js";

const tell = (message) => parent.postMessage(message, location.origin);
const step = (text) => console.log("[server]", text);
// No canvas here: stop the runtime from handing one to its game thread (postpublish.mjs).
window.TRANSFERRED_CANVAS = true;

try {
	const { dotnet } = await import("./_framework/dotnet.js");
	// As in main.js: wait for slow threads at garbage collections instead of crashing.
	const runtime = await dotnet.withConfig({}).withEnvironmentVariable("MONO_SLEEP_ABORT_LIMIT", "20000").create();
	const exports = await runtime.getAssemblyExports(runtime.getConfig().mainAssemblyName);
	await runtime.runMain();
	await exports.Program.PreInit();
	step("storage ready");
	// No window, gamepads or drawing (FNA-web.patch). The server's thread never returns
	// to the browser, so it must not own page events: the page would freeze on them.
	await exports.Program.SetEnvironment("FNA_WEB_HEADLESS", "1");
	// The same save folder as the game (one per launcher account on the site).
	if (parent.TERRARIA_SAVES) await exports.Program.SetEnvironment("TERRARIA_SAVES", parent.TERRARIA_SAVES);
	serveFrame(exports.NetBridge);
	addEventListener("message", async (event) => {
		if (event.source !== parent || event.data?.type !== "start") return;
		step("starting the world");
		try {
			await exports.Program.StartServer(String(event.data.args || ""));
		} catch (error) {
			tell({ type: "error", message: String(error?.message || error) });
		}
	});
	tell({ type: "ready" });
} catch (error) {
	console.error("[server]", error?.message || String(error));
	tell({ type: "error", message: String(error?.message || error) });
}
