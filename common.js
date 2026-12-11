'use strict';
/* Bookmarks Fixer: shared helpers for the organizer, the toolbar popup and the settings page. */

const bm = chrome.bookmarks;
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

/* ---------- theme (applied before first paint from a local cache) ---------- */
function applyTheme(t) {
  const root = document.documentElement;
  if (t === 'light' || t === 'dark') root.dataset.theme = t; else delete root.dataset.theme;
  try { localStorage.setItem('bf-theme', t || 'system'); } catch {}
}
try { applyTheme(localStorage.getItem('bf-theme') || 'system'); } catch {}
// Quick switch used by the sun/moon button: System -> Light -> Dark -> System.
const THEME_NEXT = { system: 'light', light: 'dark', dark: 'system' };
const THEME_ICON = { system: 'monitor', light: 'sun', dark: 'moon' };
const THEME_LABEL = { system: 'Theme: System (click for Light)', light: 'Theme: Light (click for Dark)', dark: 'Theme: Dark (click for System)' };
function paintThemeButton(btn, theme) {
  if (!btn) return;
  btn.innerHTML = '';
  btn.append(icon(THEME_ICON[theme] || 'monitor'));
  btn.title = THEME_LABEL[theme] || THEME_LABEL.system;
  btn.setAttribute('aria-label', btn.title);
}
async function cycleTheme() {
  const s = await loadSettings();
  const next = THEME_NEXT[s.theme] || 'light';
  await saveSettingsObj({ ...s, theme: next });
  return next;
}

/* ---------- icons (static SVG strings, Lucide-style) ---------- */
const P = {
  folder: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>',
  folderPlus: '<path d="M12 10v6M9 13h6"/><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  folderX: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/><path d="m9.5 10.5 5 5M14.5 10.5l-5 5"/>',
  merge: '<path d="m8 6 4-4 4 4"/><path d="M12 2v10.3a4 4 0 0 1-1.17 2.87L4 22"/><path d="m20 22-5-5"/>',
  library: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  pencil: '<path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  transfer: '<path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  keyboard: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M8 16h8M10 13h4"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  sortAz: '<path d="m3 16 4 4 4-4"/><path d="M7 20V4"/><path d="M20 8h-5"/><path d="M15 10V6.5a2.5 2.5 0 0 1 5 0V10"/><path d="M15 14h5l-5 6h5"/>',
  wand: '<path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72Z"/><path d="m14 7 3 3"/><path d="M5 6v4M19 14v4M10 2v2M7 8H3M21 16h-4M11 3H9"/>',
  brush: '<path d="m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08"/><path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z"/>',
  bookmarkPlus: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/><path d="M12 7v6M9 10h6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
};
const svg = (name) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
function icon(name) {
  const s = el('span', 'ico');
  s.innerHTML = svg(name); // static strings only, never user data
  return s;
}
function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((n) => { n.innerHTML = svg(n.dataset.icon); });
}

/* ---------- text + link safety ---------- */
const MAX_TITLE = 1024;
const OPENABLE = new Set(['http:', 'https:', 'ftp:', 'file:', 'mailto:', 'edge:', 'chrome:', 'brave:', 'opera:', 'vivaldi:', 'about:']);
function schemeOf(url) {
  try { return new URL(url).protocol.toLowerCase(); } catch { return ''; }
}
const isOpenable = (url) => OPENABLE.has(schemeOf(url));
function cleanTitle(t) {
  return String(t ?? '')
    .replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TITLE);
}
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, '') || url; } catch { return url; }
}

/* ---------- settings ---------- */
const DEFAULT_SETTINGS = Object.freeze({
  theme: 'system',          // system | light | dark
  autoAdvance: true,        // after moving ONE bookmark, select the next one
  confirmOver: 1,           // ask before deleting more than N bookmarks (0 = always ask)
  suggest: true,            // show the folder a rule suggests
  dupIgnoreScheme: true,    // http and https count as the same link
  dupIgnoreWww: true,       // www.example.com == example.com
  dupIgnoreTracking: true,  // ignore utm_*, fbclid, gclid ...
  rules: [],                // [{ id, field: 'url'|'title', match, folderId }]
});
function sanitizeSettings(s) {
  const d = DEFAULT_SETTINGS;
  const o = s && typeof s === 'object' ? s : {};
  const bool = (k) => (typeof o[k] === 'boolean' ? o[k] : d[k]);
  const n = Number.isInteger(o.confirmOver) ? Math.max(0, Math.min(999, o.confirmOver)) : d.confirmOver;
  const rules = (Array.isArray(o.rules) ? o.rules : []).slice(0, 500).map((r) => ({
    id: typeof r?.id === 'string' ? r.id.slice(0, 40) : Math.random().toString(36).slice(2),
    field: r?.field === 'title' ? 'title' : 'url',
    match: typeof r?.match === 'string' ? cleanTitle(r.match).slice(0, 200) : '',
    folderId: typeof r?.folderId === 'string' ? r.folderId.slice(0, 64) : '',
  })).filter((r) => r.match && r.folderId);
  return {
    theme: ['light', 'dark', 'system'].includes(o.theme) ? o.theme : d.theme,
    autoAdvance: bool('autoAdvance'), confirmOver: n, suggest: bool('suggest'),
    dupIgnoreScheme: bool('dupIgnoreScheme'), dupIgnoreWww: bool('dupIgnoreWww'), dupIgnoreTracking: bool('dupIgnoreTracking'),
    rules,
  };
}
async function loadSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  const s = sanitizeSettings(settings);
  applyTheme(s.theme);
  return s;
}
async function saveSettingsObj(s) {
  const clean = sanitizeSettings(s);
  await chrome.storage.local.set({ settings: clean });
  applyTheme(clean.theme);
  return clean;
}

/* ---------- link keys (duplicates + search by link) ---------- */
const TRACKING = /^(utm_[a-z_]+|fbclid|gclid|gclsrc|dclid|msclkid|yclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok|ref_src|ref_url|spm|si|trk|trkcampaign|vero_id|oly_anon_id|oly_enc_id|_ga|_gl)$/i;
function stripTracking(u) {
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
}
// Two bookmarks with the same key are duplicates.
function linkKey(url, s = DEFAULT_SETTINGS) {
  const raw = String(url || '').trim();
  let u;
  try { u = new URL(raw); } catch { return raw.toLowerCase(); }
  if (!/^https?:$/.test(u.protocol)) return raw.toLowerCase();
  if (s.dupIgnoreTracking) stripTracking(u);
  let host = u.hostname.toLowerCase();
  if (s.dupIgnoreWww) host = host.replace(/^www\./, '');
  const scheme = s.dupIgnoreScheme ? 'web' : u.protocol.slice(0, -1);
  const port = u.port ? ':' + u.port : '';
  const path = u.pathname.replace(/\/+$/, '') || '';
  const hash = u.hash && u.hash !== '#' ? u.hash : '';
  return `${scheme}://${host}${port}${path}${u.search}${hash}`;
}
// Looser key for search: no scheme, no www, no tracking, lower case.
function searchKey(text) {
  const t = String(text || '').trim();
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(t);
  try {
    const u = new URL(hasScheme ? t : 'https://' + t);
    stripTracking(u);
    const host = u.hostname.replace(/^www\./, '');
    return (host + (u.port ? ':' + u.port : '') + u.pathname.replace(/\/+$/, '') + u.search + (u.hash.length > 1 ? u.hash : '')).toLowerCase();
  } catch {
    return t.toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^www\./, '');
  }
}
const looksLikeUrl = (q) => /^[a-z][a-z0-9+.-]*:\/\//i.test(q) || (/^[^\s]+\.[a-z]{2,}([/:?#]|$)/i.test(q) && !/\s/.test(q));

/* ---------- rules ---------- */
function ruleFor(node, rules, exists) {
  if (!node?.url) return null;
  const url = node.url.toLowerCase();
  const title = (node.title || '').toLowerCase();
  for (const r of rules) {
    const m = r.match.toLowerCase();
    const hit = r.field === 'title' ? title.includes(m) : url.includes(m);
    if (hit && (!exists || exists(r.folderId))) return r;
  }
  return null;
}

/* ---------- open (or focus) the organizer tab ---------- */
async function openOrganizer() {
  const url = chrome.runtime.getURL('organizer.html');
  try {
    if (chrome.runtime.getContexts) {
      const ctx = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] });
      if (ctx.length && ctx[0].tabId >= 0) {
        await chrome.tabs.update(ctx[0].tabId, { active: true });
        await chrome.windows.update(ctx[0].windowId, { focused: true });
        return;
      }
    }
  } catch {}
  await chrome.tabs.create({ url });
}
