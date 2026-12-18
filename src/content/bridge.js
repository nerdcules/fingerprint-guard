// Isolated-world relay: forwards events from the page-world hooks to the
// service worker. The page can't use extension APIs, so this hop is needed.
(() => {
  const EVT = 'fpg:9d3b6e2a-events';
  window.addEventListener(EVT, (e) => {
    e.stopImmediatePropagation();
    let payload;
    try { payload = JSON.parse(e.detail); } catch { return; }
    if (!payload || !Array.isArray(payload.events)) return;
    try {
      chrome.runtime.sendMessage({
        type: 'fp-events',
        frameUrl: location.href,
        isTop: window === window.top,
        t: payload.t,
        mode: payload.mode,
        events: payload.events.slice(0, 100)
      }).catch(() => {});
    } catch { /* extension reloaded */ }
  }, true);
})();
