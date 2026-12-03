// Runs first on the lobby's Roblox page, before the loading screen clears the address's
// #fragment: keeps the pass the site sent (#pass=…) and leaves the rest (#play) as it was.
(() => {
  window.robloxLobby = true;
  const h = new URLSearchParams(location.hash.slice(1));
  const pass = h.get("pass");
  if (!pass) return;
  try { localStorage.setItem("roblox-pass", pass); } catch {}
  h.delete("pass");
  const rest = [...h.keys()].join("&");
  history.replaceState(null, "", location.pathname + location.search + (rest ? "#" + rest : ""));
})();
