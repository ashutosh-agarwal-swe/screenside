/* Runs before anything else on the page (it has its own hash in the security policy).
   It closes ways out that the security policy does not cover, and shows what is happening while the tools arrive. */
(() => {
  const root = document.documentElement;
  if (window.top !== window.self) {
    root.textContent = "Screenside does not run inside another site's frame. Open it directly.";
    throw new Error("framed");
  }
  /* connect-src does not cover WebRTC or new windows. Nothing here uses either, so they are removed outright. */
  for (const k of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "RTCSessionDescription", "WebTransport", "open"]) {
    try {
      Object.defineProperty(window, k, { value: undefined, configurable: false, writable: false });
    } catch {}
  }
  /* no policy covers a page sending itself to another address either; where the browser allows it, only a real click may leave this page */
  window.navigation?.addEventListener("navigate", (e) => {
    if (e.userInitiated || !e.cancelable) return;
    const to = new URL(e.destination.url);
    if (to.origin !== location.origin && !/^(blob|mailto):$/.test(to.protocol)) e.preventDefault();
  });

  const state = (window.ScreensideEarly = { errors: [], ready: false });
  const $ = (id) => document.getElementById(id);
  /* the page is usable to read at once; this says so, and names the tool that was asked for */
  const paint = () => {
    if (state.ready || !$("bootMsg")) return;
    let id = "";
    try {
      id = decodeURIComponent(location.hash.slice(1));
    } catch {}
    const card = id && [...document.querySelectorAll(".tcard")].find((a) => a.getAttribute("href") === "#" + id);
    $("bootMsg").textContent = card ? `Opening ${card.querySelector("b").textContent}…` : "Getting the tools ready…";
    $("boot").classList.toggle("big", !!card);
  };
  state.paint = paint;
  state.fail = (why) => {
    if (state.ready) return;
    state.failed = true;
    $("boot").classList.add("bad");
    $("boot").classList.remove("big");
    $("bootMsg").textContent = why;
    $("bootRetry").hidden = false;
  };
  addEventListener("hashchange", paint);
  addEventListener("error", (e) => {
    state.errors.push(e.error || e.message);
    if (e.error || e.message) state.fail("The tools could not start. Reload the page, or update your browser if this keeps happening.");
  });
  addEventListener("unhandledrejection", (e) => state.errors.push(e.reason));
  /* a download cut short still counts as a finished page to the browser: the last marker is then missing */
  addEventListener("load", () => {
    if (!$("lib:end")) state.fail("The page did not finish downloading. Check your connection and reload.");
    else if (typeof DecompressionStream !== "function") state.fail("This browser is too old to run the tools. Update it and try again.");
    else
      setTimeout(
        () => state.fail("The tools could not start in this browser. Reload the page, or try a current Chrome, Edge, Firefox or Safari."),
        20000,
      );
  });
})();
