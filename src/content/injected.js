// Runs in the page's own JavaScript world at document_start, before any page
// script. Wraps fingerprinting-relevant APIs to (a) report who calls them and
// (b) in "protect" mode, return blurred or generic values.
//
// The session seed and mode are set by tiny files that run just before this one
// (8 of seeds/b-NNN.js, then flag-*.js), chosen by the service worker.
(() => {
  'use strict';

  const MODE_KEY = Symbol.for('fpg.mode');
  const SEED_KEY = Symbol.for('fpg.seed');
  let mode = 'protect';
  // Session key: 8 bytes, set by 8 of the 256 tiny seed files the service worker
  // picked at random this browser session (the page can't see which).
  let sessionKey = '';
  try {
    if (globalThis[MODE_KEY]) mode = globalThis[MODE_KEY];
    const parts = globalThis[SEED_KEY];
    if (Array.isArray(parts)) sessionKey = parts.slice(0, 16).join('.');
    delete globalThis[MODE_KEY];
    delete globalThis[SEED_KEY];
  } catch { /* ignore */ }
  const PROTECT = mode === 'protect';
  const EVT = 'fpg:9d3b6e2a-events';

  // Capture natives before the page can tamper with them.
  const Err = Error;
  const nativeToString = Function.prototype.toString;
  const ObjDefine = Object.defineProperty;
  const ObjGetDesc = Object.getOwnPropertyDescriptor;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const CE = CustomEvent;
  const JSONstr = JSON.stringify;
  const now = () => Date.now();

  // ---------- Deterministic noise: stable per site per browser session ----------
  function registrable(host) {
    const p = (host || '').split('.');
    if (p.length <= 2) return host || 'blank';
    const last2 = p.slice(-2).join('.');
    return /^(co|org|gov|ac|ltd|plc|me|net|nhs|com|edu|govt|ne|or)\.[a-z]{2}$/.test(last2) ? p.slice(-3).join('.') : last2;
  }
  function hashStr(s, h = 2166136261) {
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  let siteHost = '';
  try { siteHost = location.hostname || (window.top !== window ? '' : ''); } catch { /* ignore */ }
  const siteSeed = hashStr(registrable(siteHost) + '|' + sessionKey, hashStr(sessionKey + '|fpg')) >>> 0;
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- Reporting ----------
  const pending = new Map(); // api -> { cat, n, scripts:Set, distinctFonts? }
  const seenScripts = new Map(); // api -> Set (persists so we keep capturing new callers)
  let firstAt = 0;
  let flushTimer = 0;

  function callerScript() {
    const stack = (new Err()).stack || '';
    const lines = stack.split('\n');
    for (const l of lines) {
      if (l.length > 2048) continue; // bounds the regex below on hostile, huge script URLs
      if (l.includes('chrome-extension://') || l.includes('moz-extension://')) continue;
      // eslint-disable-next-line security/detect-unsafe-regex -- input capped at 2048 chars above
      const m = l.match(/((?:https?|file):\/\/[^\s()]+?)(?::\d+){1,2}\)?\s*$/);
      if (m) {
        const url = m[1];
        try { if (url.split('#')[0] === location.href.split('#')[0]) return 'inline:' + location.origin; } catch { /* ignore */ }
        return url.split('?')[0];
      }
    }
    try { return 'inline:' + location.origin; } catch { return 'inline:unknown'; }
  }

  function report(api, cat, extra) {
    let rec = pending.get(api);
    if (!rec) { rec = { cat, n: 0, scripts: new Set() }; pending.set(api, rec); }
    rec.n++;
    let seen = seenScripts.get(api);
    if (!seen) { seen = new Set(); seenScripts.set(api, seen); }
    // Capturing a stack is relatively costly; only do it while it can add information.
    if (seen.size < 6 && rec.n <= 25) {
      const s = callerScript();
      if (!seen.has(s)) { seen.add(s); }
      rec.scripts.add(s);
    }
    if (extra) Object.assign(rec, extra);
    if (!firstAt) firstAt = now();
    if (!flushTimer) flushTimer = setTimeout(flush, 300);
  }

  function flush() {
    flushTimer = 0;
    if (!pending.size) return;
    const events = [];
    for (const [api, rec] of pending) {
      events.push({ api, cat: rec.cat, n: rec.n, scripts: [...rec.scripts], distinctFonts: rec.distinctFonts || 0 });
    }
    pending.clear();
    const payload = JSONstr({ t: firstAt || now(), mode, events });
    firstAt = 0;
    try { dispatch.call(window, new CE(EVT, { detail: payload })); } catch { /* ignore */ }
  }

  // ---------- Wrapping helpers that don't reveal themselves ----------
  const fakeSource = new WeakMap();

  function wrapMethod(proto, name, impl) {
    if (!proto) return null;
    const desc = ObjGetDesc(proto, name);
    if (!desc || typeof desc.value !== 'function') return null;
    const orig = desc.value;
    const wrapped = ({ [name](...args) { return impl.call(this, orig, args); } })[name];
    ObjDefine(wrapped, 'length', { value: orig.length });
    fakeSource.set(wrapped, nativeToString.call(orig));
    ObjDefine(proto, name, { ...desc, value: wrapped });
    return orig;
  }

  function wrapGetter(proto, name, impl) {
    if (!proto) return null;
    const desc = ObjGetDesc(proto, name);
    if (!desc || typeof desc.get !== 'function') return null;
    const orig = desc.get;
    const getter = ObjGetDesc({ get [name]() { return impl.call(this, orig); } }, name).get;
    fakeSource.set(getter, nativeToString.call(orig));
    ObjDefine(proto, name, { ...desc, get: getter });
    return orig;
  }

  // Make Function.prototype.toString report our wrappers as native code.
  (() => {
    const desc = ObjGetDesc(Function.prototype, 'toString');
    const ts = ({ toString() { return fakeSource.has(this) ? fakeSource.get(this) : nativeToString.call(this); } }).toString;
    fakeSource.set(ts, nativeToString.call(nativeToString));
    ObjDefine(Function.prototype, 'toString', { ...desc, value: ts });
  })();

  // ---------- Canvas ----------
  const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
  const origPutImageData = CanvasRenderingContext2D.prototype.putImageData;
  const origDrawImage = CanvasRenderingContext2D.prototype.drawImage;
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  const MAX_NOISE_PIXELS = 4096 * 4096;

  // Flip the lowest bit of a handful of pixel channels, at positions that are
  // stable for this site in this session but different on every other site.
  function noisePixels(data, width, height) {
    const total = width * height;
    if (!total) return;
    const r = rng(siteSeed ^ hashStr(width + 'x' + height));
    const want = Math.min(12, total);
    // Only touch fully opaque pixels: changes to transparent ones are lost when
    // the browser premultiplies alpha, so they wouldn't change the fingerprint.
    let done = 0;
    for (let tries = 0; tries < want * 40 && done < want; tries++) {
      const px = Math.floor(r() * total);
      if (data[px * 4 + 3] !== 255) continue;
      data[px * 4 + Math.floor(r() * 3)] ^= 1;
      done++;
    }
    if (done) return;
    // Mostly-transparent canvas: scan for any visible pixel instead.
    const start = Math.floor(r() * total);
    for (let i = 0; i < total && done < want; i++) {
      const px = (start + i * 7919) % total;
      if (data[px * 4 + 3] === 255) { data[px * 4 + Math.floor(r() * 3)] ^= 1; done++; }
    }
  }

  function noisyCopy(canvas) {
    const w = canvas.width, h = canvas.height;
    if (!w || !h || w * h > MAX_NOISE_PIXELS) return null;
    const copy = document.createElement('canvas');
    copy.width = w; copy.height = h;
    const ctx = origGetContext.call(copy, '2d');
    if (!ctx) return null;
    origDrawImage.call(ctx, canvas, 0, 0);
    const img = origGetImageData.call(ctx, 0, 0, w, h);
    noisePixels(img.data, w, h);
    origPutImageData.call(ctx, img, 0, 0);
    return copy;
  }

  for (const m of ['toDataURL', 'toBlob']) {
    wrapMethod(HTMLCanvasElement.prototype, m, function (orig, args) {
      report('canvas.' + m, 'canvas');
      if (PROTECT) {
        try { const c = noisyCopy(this); if (c) return orig.apply(c, args); } catch { /* fall through */ }
      }
      return orig.apply(this, args);
    });
  }

  wrapMethod(CanvasRenderingContext2D.prototype, 'getImageData', function (orig, args) {
    report('canvas.getImageData', 'canvas');
    const img = orig.apply(this, args);
    if (PROTECT) { try { noisePixels(img.data, img.width, img.height); } catch { /* ignore */ } }
    return img;
  });

  if (typeof OffscreenCanvasRenderingContext2D !== 'undefined') {
    wrapMethod(OffscreenCanvasRenderingContext2D.prototype, 'getImageData', function (orig, args) {
      report('offscreen.getImageData', 'canvas');
      const img = orig.apply(this, args);
      if (PROTECT) { try { noisePixels(img.data, img.width, img.height); } catch { /* ignore */ } }
      return img;
    });
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    wrapMethod(OffscreenCanvas.prototype, 'convertToBlob', function (orig, args) {
      report('offscreen.convertToBlob', 'canvas');
      return orig.apply(this, args);
    });
  }

  // ---------- Fonts (via canvas text measurement) ----------
  const fontsSeen = new Set();
  const metricFactor = new WeakMap();
  const fontGetter = ObjGetDesc(CanvasRenderingContext2D.prototype, 'font').get;
  wrapMethod(CanvasRenderingContext2D.prototype, 'measureText', function (orig, args) {
    let font = '';
    try { font = fontGetter.call(this); } catch { /* ignore */ }
    if (fontsSeen.size < 500) fontsSeen.add(font);
    report('fonts.measureText', 'fonts', { distinctFonts: fontsSeen.size });
    const m = orig.apply(this, args);
    if (PROTECT) metricFactor.set(m, 1 + ((hashStr(font + '|' + args[0], siteSeed) % 1000) - 500) * 2e-7);
    return m;
  });
  if (typeof TextMetrics !== 'undefined') {
    wrapGetter(TextMetrics.prototype, 'width', function (orig) {
      const w = orig.call(this);
      const f = metricFactor.get(this);
      return f ? w * f : w;
    });
  }
  if (typeof FontFaceSet !== 'undefined') {
    wrapMethod(FontFaceSet.prototype, 'check', function (orig, args) {
      if (fontsSeen.size < 500) fontsSeen.add(String(args[0]));
      report('fonts.check', 'fonts', { distinctFonts: fontsSeen.size });
      return orig.apply(this, args);
    });
  }

  // ---------- WebGL ----------
  const UNMASKED_VENDOR = 0x9245, UNMASKED_RENDERER = 0x9246;
  const platform = (() => { try { return navigator.platform || ''; } catch { return ''; } })();
  // "Blend in": common real-world values that match the OS, rather than random ones
  // that would make you stand out.
  const GENERIC_GPU = /Win/.test(platform)
    ? ['Google Inc. (Intel)', 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)']
    : /Mac/.test(platform)
      ? ['Google Inc. (Apple)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)']
      : ['Google Inc. (Intel)', 'ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)'];

  const glProtos = [];
  if (typeof WebGLRenderingContext !== 'undefined') glProtos.push(WebGLRenderingContext.prototype);
  if (typeof WebGL2RenderingContext !== 'undefined') glProtos.push(WebGL2RenderingContext.prototype);
  for (const proto of glProtos) {
    wrapMethod(proto, 'getParameter', function (orig, args) {
      const p = args[0];
      if (p === UNMASKED_VENDOR || p === UNMASKED_RENDERER) {
        report('webgl.unmaskedRenderer', 'webgl');
        if (PROTECT) return p === UNMASKED_VENDOR ? GENERIC_GPU[0] : GENERIC_GPU[1];
      } else {
        report('webgl.getParameter', 'webgl-params');
      }
      return orig.apply(this, args);
    });
    wrapMethod(proto, 'getExtension', function (orig, args) {
      if (args[0] === 'WEBGL_debug_renderer_info') report('webgl.debugRendererInfo', 'webgl');
      return orig.apply(this, args);
    });
    wrapMethod(proto, 'getSupportedExtensions', function (orig, args) {
      report('webgl.supportedExtensions', 'webgl-params');
      return orig.apply(this, args);
    });
    wrapMethod(proto, 'readPixels', function (orig, args) {
      report('webgl.readPixels', 'canvas');
      const out = orig.apply(this, args);
      if (PROTECT) {
        try {
          const buf = args[6];
          if (buf && buf.length && args[2] && args[3]) noisePixels(buf, args[2], args[3]);
        } catch { /* ignore */ }
      }
      return out;
    });
  }

  // ---------- Audio ----------
  if (typeof OfflineAudioContext !== 'undefined') {
    wrapMethod(OfflineAudioContext.prototype, 'startRendering', function (orig, args) {
      report('audio.offlineRender', 'audio');
      return orig.apply(this, args);
    });
  }
  const noisedBuffers = new WeakSet();
  function noiseFloats(arr) {
    if (noisedBuffers.has(arr)) return;
    noisedBuffers.add(arr);
    const r = rng(siteSeed ^ arr.length);
    const k = Math.min(32, arr.length);
    for (let i = 0; i < k; i++) {
      const idx = Math.floor(r() * arr.length);
      arr[idx] += (r() - 0.5) * 1e-7;
    }
  }
  if (typeof AudioBuffer !== 'undefined') {
    wrapMethod(AudioBuffer.prototype, 'getChannelData', function (orig, args) {
      const data = orig.apply(this, args);
      if (PROTECT) { try { noiseFloats(data); } catch { /* ignore */ } }
      return data;
    });
  }
  if (typeof AnalyserNode !== 'undefined') {
    wrapMethod(AnalyserNode.prototype, 'getFloatFrequencyData', function (orig, args) {
      report('audio.frequencyData', 'audio');
      const out = orig.apply(this, args);
      if (PROTECT) { try { noisedBuffers.delete(args[0]); noiseFloats(args[0]); } catch { /* ignore */ } }
      return out;
    });
  }

  // ---------- Hardware & browser properties ----------
  const NavProto = Navigator.prototype;
  wrapGetter(NavProto, 'hardwareConcurrency', function (orig) {
    report('nav.hardwareConcurrency', 'hardware');
    const v = orig.call(this);
    return PROTECT ? (v >= 8 ? 8 : 4) : v;
  });
  wrapGetter(NavProto, 'deviceMemory', function (orig) {
    report('nav.deviceMemory', 'hardware');
    const v = orig.call(this);
    return PROTECT ? 8 : v;
  });
  for (const p of ['plugins', 'mimeTypes', 'platform', 'languages']) {
    wrapGetter(NavProto, p, function (orig) { report('nav.' + p, 'navigator'); return orig.call(this); });
  }

  if (typeof NavigatorUAData !== 'undefined') {
    wrapMethod(NavigatorUAData.prototype, 'getHighEntropyValues', function (orig, args) {
      report('uach.highEntropy', 'uach');
      const pr = orig.apply(this, args);
      if (!PROTECT) return pr;
      return pr.then(v => {
        const out = { ...v };
        const major = (out.brands || []).map(b => b.version)[0] || '';
        if ('platformVersion' in out) out.platformVersion = '';
        if ('model' in out) out.model = '';
        if ('uaFullVersion' in out) out.uaFullVersion = major ? major + '.0.0.0' : out.uaFullVersion;
        if (Array.isArray(out.fullVersionList)) out.fullVersionList = out.fullVersionList.map(b => ({ brand: b.brand, version: String(b.version).split('.')[0] + '.0.0.0' }));
        return out;
      });
    });
  }

  if (typeof NavProto.getBattery === 'function') {
    wrapMethod(NavProto, 'getBattery', function (orig, args) {
      report('battery', 'battery');
      if (!PROTECT) return orig.apply(this, args);
      const fake = {
        charging: true, chargingTime: 0, dischargingTime: Infinity, level: 1,
        onchargingchange: null, onchargingtimechange: null, ondischargingtimechange: null, onlevelchange: null,
        addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; }
      };
      return Promise.resolve(fake);
    });
  }

  // ---------- Screen ----------
  if (typeof Screen !== 'undefined') {
    const widthGet = ObjGetDesc(Screen.prototype, 'width')?.get;
    const heightGet = ObjGetDesc(Screen.prototype, 'height')?.get;
    wrapGetter(Screen.prototype, 'availWidth', function (orig) {
      report('screen.avail', 'screen');
      return PROTECT && widthGet ? widthGet.call(this) : orig.call(this);
    });
    wrapGetter(Screen.prototype, 'availHeight', function (orig) {
      report('screen.avail', 'screen');
      return PROTECT && heightGet ? heightGet.call(this) : orig.call(this);
    });
    wrapGetter(Screen.prototype, 'colorDepth', function (orig) { report('screen.colorDepth', 'screen'); return orig.call(this); });
  }

  // ---------- Camera / mic devices ----------
  if (typeof MediaDevices !== 'undefined') {
    wrapMethod(MediaDevices.prototype, 'enumerateDevices', function (orig, args) {
      report('media.enumerateDevices', 'media');
      const pr = orig.apply(this, args);
      if (!PROTECT) return pr;
      return pr.then(list => {
        // If the user has granted camera/mic, labels are present — leave it alone
        // so video-call sites keep working.
        if (list.some(d => d.label)) return list;
        const kinds = [...new Set(list.map(d => d.kind))];
        return kinds.map(kind => ({ deviceId: '', groupId: '', kind, label: '', toJSON() { return { deviceId: '', groupId: '', kind, label: '' }; } }));
      });
    });
  }

  // ---------- Permission states ----------
  const SENSITIVE_PERMS = new Set(['camera', 'microphone', 'geolocation', 'notifications', 'midi', 'clipboard-read', 'persistent-storage']);
  if (typeof Permissions !== 'undefined') {
    wrapMethod(Permissions.prototype, 'query', function (orig, args) {
      const name = args[0] && args[0].name;
      report('permissions.query', 'permissions');
      const pr = orig.apply(this, args);
      if (!PROTECT || !SENSITIVE_PERMS.has(name)) return pr;
      return pr.then(status => {
        if (status.state !== 'denied') return status;
        // Hide the difference between "blocked" and "never asked".
        return new Proxy(status, {
          get(target, prop) {
            if (prop === 'state') return 'prompt';
            const v = Reflect.get(target, prop, target);
            return typeof v === 'function' ? v.bind(target) : v;
          }
        });
      });
    });
  }

  // ---------- WebRTC ----------
  for (const ctorName of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
    const Orig = globalThis[ctorName];
    if (typeof Orig !== 'function') continue;
    const proxied = new Proxy(Orig, {
      construct(target, args, newTarget) {
        report('webrtc.peerConnection', 'webrtc');
        return Reflect.construct(target, args, newTarget === proxied ? target : newTarget);
      }
    });
    fakeSource.set(proxied, nativeToString.call(Orig));
    try { ObjDefine(globalThis, ctorName, { value: proxied, writable: true, configurable: true, enumerable: false }); } catch { /* ignore */ }
  }

  // Flush anything pending when the page is hidden/unloaded.
  addEventListener('pagehide', flush, true);
})();
