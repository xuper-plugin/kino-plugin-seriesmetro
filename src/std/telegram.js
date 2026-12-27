// telegram 1.2.0 — the Telegram welcome and floating button of the xuper-plugin plugins (owner request 2026-12-19; spec:
// C:\dev\xuper-plugin\_standard\TELEGRAM-WELCOME.md; golden copy: C:\dev\xuper-plugin\_standard\src\std\telegram.js).
// Self-contained (no imports): std plugins get it inside src/std; any other plugin copies this file as it is.
//
// Everything is behind the owner's remote switch (CONFIG_URL, key `telegram`), read from the answer to the reserved `open`
// event and kept 15 minutes in kino.storage; a failed read uses the last one kept, and with none ever read nothing shows.
// - Welcome, once per device and welcomeVersion: drawn IN PLACE of the home (1.2.0; the 1.1.0 pop-up opened through `ui` never
//   showed on a phone: Kino drops it when std's background tab tick supersedes the render it waits for). TV: the picture (a QR
//   to scan) and Close; phone: the picture (a tap or "Unirme" opens the group) and Close. Marked seen on Close or Join.
// - The floating button on the home: opens the group through Kino's own link sheet (a QR on a TV).
// screen() stays pure: both come from `state.tg`, which the `open` answer sets (tgOpen) and `tgJoin` updates (tgHandle).

export const CONFIG_URL = "https://raw.githubusercontent.com/xuper-plugin/kino-assets/main/config.json";
// Shape defaults only: nothing is ever drawn without a valid config, which gives the real url and pictures.
export const TG_URL = "https://t.me/Kinoapptv";
export const IMG_TV = "https://raw.githubusercontent.com/xuper-plugin/kino-assets/main/telegram/welcome-tv.jpg";
export const IMG_PHONE = "https://raw.githubusercontent.com/xuper-plugin/kino-assets/main/telegram/welcome-phone.jpg";
/** kino.storage key of the welcome shown on this device: JSON `{ at, v }` (v: the config's welcomeVersion then). */
export const KEY = "tgSeen"; // 1.2.0: not "tgWelcome", which 1.1.0 marked at open even when Kino dropped the pop-up
/** kino.storage key of the last config read: JSON `{ at, cfg }` (cfg null: read but switched off or not valid). */
export const CFG_KEY = "tgConfig";
export const CFG_TTL_MS = 5 * 60 * 1000; // a change to the switch reaches people within ~10 min (GitHub raw ~5 + this)
export const CFG_TIMEOUT_MS = 8000; // mobile data on a first connection can take a few seconds
export const CFG_RETRY_MS = 60 * 1000; // after a failed read, try again a minute later (not 15: one bad moment must not hide it for long)

// `k` defaults to the runtime's global `kino`; std passes its own (tests give a fake one).
const host = (k) => k || globalThis.kino;
const isHttps = (s) => typeof s === "string" && s.length <= 2048 && /^https:\/\/[^\s/]+\.[^\s/]+\/\S*$/.test(s);
const isTgUrl = (s) => isHttps(s) && (s.startsWith("https://t.me/") || s.startsWith("https://telegram.me/"));

/**
 * The config's `telegram` object, checked strictly: the normalized config, or null (= off) when anything is not valid.
 * Booleans are true only when `true`; url must be a t.me / telegram.me https link, the pictures https; welcomeVersion an
 * integer >= 1; exclude (optional) a list of plugin ids.
 */
export function tgParse(t) {
  if (!t || typeof t !== "object" || Array.isArray(t)) return null;
  if (!isTgUrl(t.url) || !isHttps(t.imageTv) || !isHttps(t.imagePhone)) return null;
  if (!Number.isInteger(t.welcomeVersion) || t.welcomeVersion < 1) return null;
  const exclude = t.exclude === undefined ? [] : t.exclude;
  if (!Array.isArray(exclude) || !exclude.every((x) => typeof x === "string")) return null;
  return { enabled: t.enabled === true, welcome: t.welcome === true, button: t.button === true, welcomeVersion: t.welcomeVersion,
    url: t.url, imageTv: t.imageTv, imagePhone: t.imagePhone, exclude };
}

const readCache = (k) => {
  try { const o = JSON.parse(host(k).storage.get(CFG_KEY) || "null"); return o && typeof o === "object" && Number.isFinite(o.at) ? o : null; } catch (_) { return null; }
};

/**
 * The switch: the kept copy within 15 minutes, else a fresh read; a failed read gives the last copy kept whatever its age
 * (none ever = null, off) and is not tried again for 15 minutes.
 */
export async function tgLoad(k) {
  const now = Date.now();
  const kept = readCache(k);
  if (kept && kept.cfg && now - kept.at >= 0 && now - kept.at < CFG_TTL_MS) return tgParse(kept.cfg);
  // A read failed a moment ago: the last good copy (none: off) without waiting on the network again.
  if (kept && Number.isFinite(kept.failAt) && now - kept.failAt >= 0 && now - kept.failAt < CFG_RETRY_MS) return kept.cfg ? tgParse(kept.cfg) : null;
  try {
    const r = await host(k).fetch(CONFIG_URL, { timeoutMs: CFG_TIMEOUT_MS });
    if (!r || !r.ok) throw new Error("config " + (r && r.status));
    let o = null;
    try { o = JSON.parse(await r.text()); } catch (_) { o = null; } // read but broken: off (kept, so it is not asked every opening)
    const cfg = tgParse(o && o.telegram);
    try { host(k).storage.set(CFG_KEY, JSON.stringify({ at: now, cfg })); } catch (_) { /* full storage: asked again next time */ }
    return cfg;
  } catch (_) {
    // The last good copy (none: off), its age kept, so the next opening after CFG_RETRY_MS asks again.
    const cfg = kept && kept.cfg ? tgParse(kept.cfg) : null;
    try { host(k).storage.set(CFG_KEY, JSON.stringify({ at: kept && kept.cfg ? kept.at : 0, cfg, failAt: now })); } catch (_) { /* full storage */ }
    return cfg;
  }
}

/** Whether this device has not seen the welcome of this config's welcomeVersion. A storage that fails reads as seen. */
export function tgShouldWelcome(cfg, k) {
  if (!cfg) return false;
  try {
    const o = JSON.parse(host(k).storage.get(KEY) || "null");
    const v = o && Number.isInteger(o.v) ? o.v : o ? 0 : -1;
    return v < cfg.welcomeVersion;
  } catch (_) { return false; }
}

/** Notes the welcome as seen (on its Close or Join: tgHandle). */
export function tgMarkWelcomed(v, k) {
  try { host(k).storage.set(KEY, JSON.stringify({ at: Date.now(), v })); } catch (_) { /* full storage: it may show once more */ }
}

/** The opening is the plain home: route "main" (or none) with no deep link's args. */
export function tgPlainHome(ev) {
  const r = ev && ev.route;
  return !r || ((r.name == null || r.name === "main") && !(r.args && typeof r.args === "object" && Object.keys(r.args).length));
}

/**
 * The `open` answer with the switch applied: `state.tg` = { fab, welcome, url, img } (or null: nothing shows). `welcome` is
 * true when the welcome is due and `allowWelcome` (the plain home, no gate or paywall on show); it is marked seen only when
 * the person closes or joins (tgHandle), so the home is drawn as the welcome until then. `id`: this plugin's manifest id (the
 * config's `exclude`); without one nothing shows. Never throws.
 */
export async function tgOpen(answer, ev, { id, allowWelcome = true, kino: k } = {}) {
  const base = answer && typeof answer === "object" ? answer : {};
  let tg = null;
  try {
    const cfg = typeof id === "string" && id ? await tgLoad(k) : null; // no id: nothing to show, nothing to read
    if (cfg && cfg.enabled && !cfg.exclude.includes(id)) {
      const welcome = !!allowWelcome && cfg.welcome && tgShouldWelcome(cfg, k);
      const tv = !!ev && ev.device === "tv";
      tg = { fab: cfg.button, welcome, url: cfg.url, img: tv ? cfg.imageTv : cfg.imagePhone };
    }
  } catch (_) { tg = null; }
  return { ...base, state: { ...(base.state || {}), tg } };
}

/** `state.tg` when it is one the `open` answer made (urls checked again), else null. */
const tgOf = (ctx) => {
  const t = ctx && ctx.state && ctx.state.tg;
  return t && typeof t === "object" && isTgUrl(t.url) && isHttps(t.img) ? t : null;
};
// Kino's own «Abrir un enlace» sheet shows this under «Texto del plugin:» (at most 60 characters): say where the person goes.
const LINK_TITLE = { es: "Vas a salir al grupo de Telegram oficial de Kino", en: "You will go to Kino's official Telegram group" };
const goUrl = (url, lang) => ({ go: { url: { href: url, title: lang === "en" ? LINK_TITLE.en : LINK_TITLE.es } } });
const JOIN = { event: "tgJoin", arg: "join" };
const CLOSE = { event: "tgJoin", arg: "close" };

/**
 * The welcome's body, drawn in place of the home while `state.tg.welcome` (no pop-up: Kino drops a pending `ui` open when a
 * background tick supersedes the render it waits for). TV: the 16:9 picture (its QR is scanned with the phone) and Close,
 * focused. Phone: the 3:4 picture (a tap joins), Join and Close. Centered and scrollable.
 */
export function tgWelcomeView(ctx) {
  const tv = !!ctx && ctx.device === "tv";
  const t = tgOf(ctx);
  const image = { type: "Image", key: "tgWelcomeImage", url: t ? t.img : tv ? IMG_TV : IMG_PHONE, aspect: tv ? "16:9" : "3:4", fit: "contain",
    alt: "Únete a Kino en Telegram", altEn: "Join Kino on Telegram" };
  const picture = tv ? { ...image, maxWidth: 560 } : { type: "Card", key: "tgWelcomeCard", flush: true, maxWidth: 400, onTap: JOIN, children: [image] };
  // Joining is optional: Close is a full button as visible as Join (owner, 2026-12-19), plus the usual X in the top right corner.
  // "Continuar", not "Cerrar": it goes on into the plugin, so nobody reads it as closing the plugin (owner, 2026-12-19).
  const close = { type: tv ? "ElevatedButton" : "Button", ...(tv ? {} : { variant: "secondary" }), key: "tgClose", icon: "arrow_forward",
    labelText: "Continuar", labelTextEn: "Continue", onPressed: CLOSE, ...(tv ? { autofocus: true } : {}) };
  const corner = { type: "IconButton", key: "tgCloseX", icon: "close", labelText: "Cerrar", labelTextEn: "Close", onPressed: CLOSE,
    positioned: { top: 8, right: 8 } };
  const framed = { type: "Stack", key: "tgWelcomeFrame", children: [picture, corner] };
  const buttons = tv ? [close] : [{ type: "ElevatedButton", key: "tgJoinButton", icon: "send", labelText: "Unirme", labelTextEn: "Join", onPressed: JOIN }, close];
  // `fill`: without it the column is only as wide as the picture and sits at the left of a TV.
  return { type: "SingleChildScrollView", key: "tgWelcome", flex: 1, children: [{ type: "Column", key: "tgWelcomeColumn", fill: true,
    padding: { compact: 16, expanded: 24 }, gap: 16, crossAxisAlignment: "center", children: [
      framed, { type: "Row", key: "tgWelcomeButtons", gap: 12, mainAxisAlignment: "center", children: buttons }] }] };
}

/** The floating "Telegram" button of the home: Kino's own link sheet (a QR on a TV), no plugin call. */
export function tgFab(ctx) {
  const t = tgOf(ctx);
  return { type: "FloatingActionButton", key: "tgFab", icon: "send", labelText: "Telegram", labelTextEn: "Telegram", onPressed: goUrl(t ? t.url : TG_URL, ctx && ctx.lang) };
}

/**
 * The answer to `tgJoin`: arg "close" (the welcome's Close) marks the welcome seen and draws the home again; anything else (the
 * welcome's picture or Join, or none) opens the link, marking a showing welcome seen. Null for any other event, or without a
 * `state.tg`. `k`: as tgOpen's (the welcomeVersion comes from the config kept by tgLoad).
 */
export function tgHandle(event, k) {
  const name = event && (event.name != null ? event.name : event.event);
  if (name !== "tgJoin") return null;
  const t = tgOf(event);
  if (!t) return null;
  const closing = event.arg === "close";
  if (!closing && !t.welcome) return goUrl(t.url, event.lang);
  const kept = readCache(k);
  const cfg = kept && tgParse(kept.cfg);
  if (cfg) tgMarkWelcomed(cfg.welcomeVersion, k);
  const state = { state: { tg: { ...t, welcome: false } } };
  return closing ? state : { ...goUrl(t.url, event.lang), ...state };
}

/**
 * A home tree with what `state.tg` allows. While the welcome is due: the welcome in place of the home, on a Scaffold that keeps
 * the home's `appBar` (a Scaffold's) and `every` (the background loading goes on); no FAB. Else the floating button (unless the
 * tree has one: Kino draws one per screen): a Scaffold gets it in its slot, any other root with children as a child, a root with
 * neither is wrapped in a Scaffold. Without a `state.tg` the tree comes back as it was. Never mutates the tree.
 */
export function tgDecorate(tree, ctx) {
  const t = tgOf(ctx);
  if (!t || (!t.fab && !t.welcome) || !tree || typeof tree !== "object") return tree;
  if (!t.welcome && ctx && ctx.device === "tv") return tree; // no floating button on a TV (owner, 2026-12-26)
  if (t.welcome) {
    // Back is left to Kino (it closes the screen; the welcome shows again on the next opening).
    return { type: "Scaffold", ...(tree.type === "Scaffold" && tree.appBar ? { appBar: tree.appBar } : {}),
      ...(tree.every ? { every: tree.every } : {}), body: tgWelcomeView(ctx) };
  }
  if (tree.type !== "Scaffold") {
    if (Array.isArray(tree.children)) {
      return tree.children.some((n) => n && n.type === "FloatingActionButton") ? tree : { ...tree, children: [...tree.children, tgFab(ctx)] };
    }
    return tgDecorate({ type: "Scaffold", body: tree }, ctx);
  }
  return tree.floatingActionButton ? tree : { ...tree, floatingActionButton: tgFab(ctx) };
}
