// Runs first on the lobby's Roblox page, before the loading screen clears the address's
// #fragment: keeps the pass the site sent (#pass=…) and leaves #play, if it was there.
(() => {
  window.robloxLobby = true;
  const h = new URLSearchParams(location.hash.slice(1));
  const pass = h.get("pass");
  if (!pass) return;
  try { localStorage.setItem("roblox-pass", pass); } catch {}
  // (an older site also sent home=…, no longer used)
  history.replaceState(null, "", location.pathname + location.search + (h.has("play") ? "#play" : ""));
})();
