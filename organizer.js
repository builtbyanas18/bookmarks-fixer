'use strict';
/* Bookmarks Fixer 1.0: full-tab bookmark organizer.
   Flow: select bookmark(s) -> click/type a destination folder -> moved.
   All changes go straight into chrome.bookmarks, so there is no Save button.
   Shared helpers ($, el, icon, cleanTitle, linkKey, ruleFor, settings...) live in common.js. */

/* ---------- state ---------- */
const S = {
  rootId: '0',
  nodes: new Map(),
  roots: [],
  folders: [],
  bookmarks: [],
  order: new Map(),
  counts: new Map(),       // folder id -> bookmarks inside (recursive)
  dupKeys: new Set(),
  empty: [],               // top-most empty folders
  sameName: [],            // [[folder, folder, ...], ...]
  view: 'all',
  includeSub: true,
  search: '',
  searchIn: 'all',
  destSearch: '',
  destHi: 0,
  visible: [],
  ruleHits: [],            // visible bookmark ids a rule would move
  selected: new Set(),
  cursor: null,
  anchor: null,
  resume: null,            // where the arrow keys continue after a multi-move (nothing is highlighted)
  recent: [],
  collapsed: new Set(),
  undo: [],
  busy: false,
  quietUntil: 0,
  drag: null,              // { kind: 'bookmarks' } | { kind: 'folder', id }
  rowEls: new Map(),
  justMoved: new Set(),
  settings: sanitizeSettings(null),
};

/* ---------- data ---------- */
async function load() {
  const [root] = await bm.getTree();
  S.rootId = root.id;
  S.nodes.clear();
  S.folders = [];
  S.bookmarks = [];
  const walk = (n, depth) => {
    n.depth = depth;
    S.nodes.set(n.id, n);
    if (n.url) { n._key = linkKey(n.url, S.settings); n._skey = searchKey(n.url); S.bookmarks.push(n); return; }
    if (n.id !== S.rootId) S.folders.push(n);
    (n.children || []).forEach((c) => walk(c, depth + 1));
  };
  walk(root, -1);
  S.roots = root.children || [];
  S.order = new Map(S.bookmarks.map((b, i) => [b.id, i]));

  S.counts = new Map();
  for (const b of S.bookmarks) {
    let p = b.parentId;
    while (p && p !== S.rootId) {
      S.counts.set(p, (S.counts.get(p) || 0) + 1);
      p = S.nodes.get(p)?.parentId;
    }
  }
  const seen = new Map();
  for (const b of S.bookmarks) seen.set(b._key, (seen.get(b._key) || 0) + 1);
  S.dupKeys = new Set([...seen].filter(([, c]) => c > 1).map(([k]) => k));

  // Empty folders: editable, not a root, no bookmarks anywhere inside. Keep only the top-most.
  const isEmpty = (f) => canEdit(f) && !isRootFolder(f.id) && !(S.counts.get(f.id) > 0);
  S.empty = S.folders.filter((f) => isEmpty(f) && !isEmpty(S.nodes.get(f.parentId) || {}));

  // Same-name folders under the same parent.
  const groups = new Map();
  for (const f of S.folders) {
    if (!canEdit(f) || isRootFolder(f.id)) continue;
    const k = `${f.parentId}\u0000${(f.title || '').trim().toLowerCase()}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(f);
  }
  S.sameName = [...groups.values()].filter((g) => g.length > 1).map((g) => g.sort((a, b) => a.index - b.index));
  pathCache.clear();
}

const isRootFolder = (id) => S.nodes.get(id)?.parentId === S.rootId;
const hasSubfolders = (n) => (n?.children || []).some((c) => !c.url);
const canEdit = (n) => n && !n.unmodifiable;
const canHold = (f) => canEdit(f) || isRootFolder(f.id);
const isSpecialView = (v) => v === 'all' || v === 'unsorted' || v === 'dups';
const folderExists = (id) => { const f = S.nodes.get(id); return !!f && !f.url && canHold(f); };
const ruleOf = (b) => (S.settings.rules.length ? ruleFor(b, S.settings.rules, folderExists) : null);

const pathCache = new Map();
function pathOf(folderId) {
  if (pathCache.has(folderId)) return pathCache.get(folderId);
  const parts = [];
  let n = S.nodes.get(folderId);
  while (n && n.id !== S.rootId) {
    parts.unshift(n.title || '(untitled)');
    n = S.nodes.get(n.parentId);
  }
  const p = parts.join(' › ');
  pathCache.set(folderId, p);
  return p;
}
function isUnder(node, folderId) {
  let p = node.parentId;
  while (p && p !== S.rootId) {
    if (p === folderId) return true;
    p = S.nodes.get(p)?.parentId;
  }
  return false;
}
const canReorder = () => !isSpecialView(S.view) && S.nodes.has(S.view) && !S.includeSub && !S.search.trim();

function computeVisible() {
  let list = S.bookmarks.filter(canEdit);
  const v = S.view;
  if (v === 'unsorted') list = list.filter((b) => isRootFolder(b.parentId));
  else if (v === 'dups') {
    list = list.filter((b) => S.dupKeys.has(b._key))
      .sort((a, b) => (a._key < b._key ? -1 : a._key > b._key ? 1 : (a.dateAdded || 0) - (b.dateAdded || 0)));
  } else if (v !== 'all') {
    if (!S.nodes.has(v)) S.view = 'all';
    else if (S.includeSub) list = list.filter((b) => isUnder(b, v));
    else list = list.filter((b) => b.parentId === v).sort((a, b) => a.index - b.index);
  }
  const q = S.search.trim();
  if (q) {
    const mode = S.searchIn;
    if (mode === 'url' || (mode === 'all' && looksLikeUrl(q))) {
      const k = searchKey(q);
      list = list.filter((b) => b._skey.includes(k) || (mode === 'url' && b.url.toLowerCase().includes(q.toLowerCase())));
    } else {
      const terms = q.toLowerCase().split(/\s+/);
      const hayOf = mode === 'title' ? (b) => b.title || ''
        : mode === 'folder' ? (b) => pathOf(b.parentId)
          : (b) => `${b.title} ${b.url} ${pathOf(b.parentId)}`;
      list = list.filter((b) => { const h = hayOf(b).toLowerCase(); return terms.every((t) => h.includes(t)); });
    }
  }
  S.visible = list.map((b) => b.id);
  S.ruleHits = S.settings.rules.length ? S.visible.filter((id) => ruleOf(S.nodes.get(id))?.folderId && ruleOf(S.nodes.get(id)).folderId !== S.nodes.get(id).parentId) : [];
}

/* ---------- persistence (UI prefs only; bookmarks live in the browser) ---------- */
const strArr = (a, max) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x.length < 64).slice(0, max) : []);
async function restoreSettings() {
  const s = await chrome.storage.local.get(['recent', 'view', 'includeSub', 'collapsed', 'searchIn']);
  S.recent = strArr(s.recent, 9);
  S.view = typeof s.view === 'string' && s.view.length < 64 ? s.view : 'all';
  S.includeSub = typeof s.includeSub === 'boolean' ? s.includeSub : true;
  S.collapsed = new Set(strArr(s.collapsed, 5000));
  S.searchIn = ['all', 'title', 'url', 'folder'].includes(s.searchIn) ? s.searchIn : 'all';
  S.settings = await loadSettings();
}
function savePrefs() {
  chrome.storage.local.set({ recent: S.recent, view: S.view, includeSub: S.includeSub, collapsed: [...S.collapsed], searchIn: S.searchIn });
}

/* ---------- save status ---------- */
let savedTimer;
function setSaving(on) {
  const pill = $('#saveStatus');
  clearTimeout(savedTimer);
  pill.classList.toggle('saving', on);
  pill.classList.toggle('saved', !on);
  $('#saveText').textContent = on ? 'Saving…' : 'Saved';
  if (!on) savedTimer = setTimeout(() => { pill.classList.remove('saved'); $('#saveText').textContent = 'Changes apply instantly'; }, 2000);
}
async function runBusy(fn) {
  S.busy = true;
  setSaving(true);
  try { return await fn(); } finally {
    S.busy = false;
    S.quietUntil = Date.now() + 600; // our own bookmark events arrive after the await; skip them
    setSaving(false);
  }
}

/* ---------- selection ---------- */
function actionIds() {
  return [...S.selected].filter((id) => S.nodes.has(id)).sort((a, b) => (S.order.get(a) ?? 0) - (S.order.get(b) ?? 0));
}
function selectOnly(id) { S.selected = new Set(id ? [id] : []); S.cursor = id || null; S.anchor = id || null; S.resume = null; }
function clearSelection() { S.selected = new Set(); S.anchor = S.cursor; }
function toggleOne(id) { S.selected.has(id) ? S.selected.delete(id) : S.selected.add(id); S.cursor = id; S.anchor = id; S.resume = null; }
function selectRange(fromId, toId) {
  const a = S.visible.indexOf(fromId), b = S.visible.indexOf(toId);
  if (a < 0 || b < 0) return selectOnly(toId);
  const [lo, hi] = a < b ? [a, b] : [b, a];
  S.selected = new Set(S.visible.slice(lo, hi + 1));
  S.cursor = toId;
  S.resume = null;
}
function pruneSelection() {
  const vis = new Set(S.visible);
  S.selected = new Set([...S.selected].filter((id) => vis.has(id)));
  // FIX: used to jump the cursor to the first row, which looked like a stray selection.
  if (S.cursor && !vis.has(S.cursor)) S.cursor = null;
  if (S.anchor && !vis.has(S.anchor)) S.anchor = S.cursor;
  if (S.resume && !vis.has(S.resume)) S.resume = null;
}
function moveCursor(delta, extend) {
  if (!S.visible.length) return;
  let i = S.visible.indexOf(S.cursor);
  if (i < 0) {
    // Nothing focused: continue from where the last multi-move left off, else start at the top.
    const r = S.resume ? S.visible.indexOf(S.resume) : -1;
    i = r >= 0 ? r : 0;
  } else i = Math.max(0, Math.min(S.visible.length - 1, i + delta));
  const id = S.visible[i];
  if (extend) selectRange(S.anchor || id, id); else selectOnly(id);
  paintSelection(true);
}
function nextAfter(ids) {
  const set = new Set(ids);
  const pos = ids.map((id) => S.visible.indexOf(id)).filter((i) => i >= 0);
  if (!pos.length) return null;
  const max = Math.max(...pos), min = Math.min(...pos);
  for (let i = max + 1; i < S.visible.length; i++) if (!set.has(S.visible[i])) return S.visible[i];
  for (let i = min - 1; i >= 0; i--) if (!set.has(S.visible[i])) return S.visible[i];
  return null;
}
/* One bookmark moved by click/keys -> select the next one (if Auto-advance is on).
   Several bookmarks, or anything moved by drag and drop -> nothing stays selected or highlighted.
   FIX: the old code left the cursor outline (and row buttons) on the bookmark after the moved ones,
   which looked like a bookmark had been selected that the user never picked. */
function afterWrite(ids, next, { viaDrag = false } = {}) {
  const nextVisible = next && S.visible.includes(next) ? next : null;
  if (ids.length === 1 && S.settings.autoAdvance && nextVisible && !viaDrag) return selectOnly(nextVisible);
  S.selected = new Set();
  S.cursor = null;
  S.anchor = null;
  S.resume = nextVisible;
}

/* ---------- rendering ---------- */
function favicon(url) {
  const u = new URL(chrome.runtime.getURL('/_favicon/'));
  u.searchParams.set('pageUrl', url);
  u.searchParams.set('size', '32');
  return u.toString();
}

function renderAll() { renderHeader(); renderSource(); renderList(); renderDest(); }

function renderHeader() {
  $('#stats').textContent = `${plural(S.bookmarks.length, 'bookmark')} · ${plural(S.folders.length, 'folder')}`;
  $('#includeSub').checked = S.includeSub;
  $('#searchIn').value = S.searchIn;
  paintThemeButton($('#themeBtn'), S.settings.theme);
}

function viewInfo() {
  if (S.view === 'all') return ['All bookmarks', null];
  if (S.view === 'unsorted') return ['Unsorted', 'loose in a top-level folder'];
  if (S.view === 'dups') return ['Duplicates', `${plural(S.dupKeys.size, 'link')} saved more than once`];
  return [S.nodes.get(S.view)?.title || '(untitled)', canReorder() ? 'drag to reorder' : pathOf(S.view)];
}

function headButton(id, ic, label, title, cls = 'btn-secondary') {
  const b = el('button', `btn btn-sm ${cls}`);
  b.id = id; b.title = title;
  b.append(icon(ic), el('span', 'lbl', label));
  return b;
}
function renderHeadActs() {
  const box = $('#headActs');
  const acts = [];
  if (S.view === 'dups' && S.visible.length) {
    acts.push(headButton('hKeepOne', 'check', 'Keep one of each', 'Delete the extra copies. Keeps the copy already in a folder, otherwise the oldest.'));
  }
  if (S.ruleHits.length) {
    acts.push(headButton('hRules', 'wand', `Apply rules (${S.ruleHits.length})`, `Move ${plural(S.ruleHits.length, 'bookmark')} to the folders your rules say`));
  }
  if (!isSpecialView(S.view) && S.nodes.has(S.view)) {
    acts.push(headButton('hSort', 'sortAz', 'Sort A–Z', 'Sort this folder: subfolders first, then bookmarks, by name', 'btn-ghost'));
  }
  box.replaceChildren(...acts);
}

function renderListHead() {
  const [title, sub] = viewInfo();
  $('#viewTitle').textContent = title;
  const n = S.visible.length;
  $('#viewSub').textContent = `${plural(n, 'bookmark')}${sub ? ' · ' + sub : ''}`;
  $('#includeSubWrap').classList.toggle('off', isSpecialView(S.view));
  const k = S.selected.size;
  const sa = $('#selectAll');
  const allSel = n > 0 && k >= n && S.visible.every((id) => S.selected.has(id));
  sa.checked = allSel;
  sa.indeterminate = !allSel && k > 0;
  sa.disabled = !n;
  $('#listHead').classList.toggle('bulk', k > 1);
  $('#bulkCount').textContent = `${k} selected`;
}

function renderViewSelect() {
  const sel = $('#viewSelect');
  sel.replaceChildren();
  const add = (v, label) => { const o = el('option', null, label); o.value = v; sel.append(o); };
  add('all', 'All bookmarks'); add('unsorted', 'Unsorted'); add('dups', 'Duplicates');
  for (const f of S.folders) add(f.id, `${'\u2003'.repeat(Math.max(0, f.depth))}${f.title || '(untitled)'}`);
  sel.value = S.nodes.has(S.view) || isSpecialView(S.view) ? S.view : 'all';
}

function emptyState() {
  const e = el('div', 'empty');
  if (S.search) e.append(el('b', null, 'No matches'), el('div', null, S.searchIn === 'url' || looksLikeUrl(S.search) ? 'No bookmark has this link. Matching ignores http/https, www and tracking codes.' : 'Try another word, search a different field, or press Esc to clear.'));
  else if (S.view === 'unsorted') e.append(el('b', null, 'Nothing unsorted'), el('div', null, 'Every bookmark is inside a folder.'));
  else if (S.view === 'dups') e.append(el('b', null, 'No duplicates'), el('div', null, 'Each link is saved once.'));
  else e.append(el('b', null, 'This folder is empty'), el('div', null, 'Drag bookmarks here, or pick it in Move to.'));
  return e;
}

function buildRow(id, dupMode, grpStart) {
  const b = S.nodes.get(id);
  const row = el('div', 'row');
  if (grpStart) row.classList.add('grp-start');
  row.dataset.id = id;
  row.draggable = true;
  row.setAttribute('role', 'option');
  const cb = document.createElement('input');
  cb.type = 'checkbox'; cb.className = 'cb'; cb.tabIndex = -1;
  cb.setAttribute('aria-label', 'Select');
  const fav = el('div', 'fav');
  const host = hostOf(b.url);
  if (/^https?:$/.test(schemeOf(b.url))) {
    const img = document.createElement('img');
    img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.src = favicon(b.url);
    img.onload = () => fav.classList.add('has-img');
    img.onerror = () => { fav.textContent = (host[0] || '?').toUpperCase(); };
    fav.append(img);
  } else {
    fav.textContent = (host[0] || '?').toUpperCase();
  }
  const main = el('div', 'main');
  const t = el('div', 't', b.title || host);
  if (!dupMode && S.dupKeys.has(b._key)) t.append(el('span', 'dup', 'dup'));
  main.append(t, el('div', 'u', b.url));
  main.title = b.url;
  const crumb = el('div', 'crumb');
  crumb.append(icon('folder'), el('span', null, pathOf(b.parentId)));
  crumb.title = pathOf(b.parentId);
  const acts = el('div', 'row-acts');
  const mk = (cls, ic, title) => { const x = el('button', cls); x.append(icon(ic)); x.title = title; x.tabIndex = -1; return x; };
  if (dupMode) acts.append(mk('keep', 'check', 'Keep this one, delete the other copies'));
  acts.append(mk('open', 'external', 'Open in background tab (O)'), mk('ren', 'pencil', 'Edit title and link (F2)'), mk('del', 'trash', 'Delete (Del)'));
  row.append(cb, fav, main, crumb, acts);
  S.rowEls.set(id, { row, cb });
  return row;
}

function renderList() {
  renderHeadActs();
  renderListHead();
  const rows = $('#rows');
  const dupMode = S.view === 'dups';
  rows.classList.toggle('dupmode', dupMode);
  rows.classList.toggle('reorder', canReorder());
  const scrollTop = rows.scrollTop;
  S.rowEls.clear();
  if (!S.visible.length) { rows.replaceChildren(emptyState()); paintSelection(false); return; }
  const frag = document.createDocumentFragment();
  let lastKey = null;
  for (const id of S.visible) {
    const k = S.nodes.get(id)._key;
    frag.append(buildRow(id, dupMode, dupMode && lastKey !== null && k !== lastKey));
    lastKey = k;
  }
  rows.replaceChildren(frag);
  rows.scrollTop = scrollTop;
  for (const id of S.justMoved) S.rowEls.get(id)?.row.classList.add('moved');
  S.justMoved.clear();
  paintSelection(false);
}

function paintSelection(scroll) {
  for (const [id, { row, cb }] of S.rowEls) {
    const sel = S.selected.has(id);
    if (row.classList.contains('sel') !== sel) { row.classList.toggle('sel', sel); row.setAttribute('aria-selected', String(sel)); }
    if (cb.checked !== sel) cb.checked = sel;
    row.classList.toggle('cur', S.cursor === id);
  }
  if (scroll && S.cursor) S.rowEls.get(S.cursor)?.row.scrollIntoView({ block: 'nearest' });
  renderListHead();
  renderDestTitle();
  renderSuggest();
  markCurrentFolder();
}

function folderItem(n, mode) {
  const item = el('div', 'fitem');
  const editable = canEdit(n) && !isRootFolder(n.id);
  if (n.parentId === S.rootId) item.classList.add('root');
  item.dataset.id = n.id;
  item.style.paddingLeft = `${8 + Math.max(0, n.depth) * 14}px`;
  if (editable) item.draggable = true;
  const tw = el('span', 'twisty');
  if (hasSubfolders(n)) {
    tw.innerHTML = svg('chevron');
    tw.dataset.twisty = '1';
    if (S.collapsed.has(n.id)) tw.classList.add('closed');
  }
  item.append(tw, icon('folder'), el('span', 'name', n.title || '(untitled)'));
  if (canHold(n)) item.dataset.drop = '1';
  if (mode === 'src') {
    item.append(el('span', 'count', String(S.counts.get(n.id) || 0)));
    if (S.view === n.id) item.classList.add('active');
  } else {
    const acts = el('span', 'acts');
    const act = (key, ic, title, cls = '') => { const b = el('button', `act ${cls}`); b.append(icon(ic)); b.dataset[key] = '1'; b.title = title; b.tabIndex = -1; acts.append(b); };
    act('add', 'folderPlus', 'New subfolder here');
    act('sort', 'sortAz', 'Sort A–Z');
    if (editable) {
      act('rename', 'pencil', 'Rename folder');
      act('delfolder', 'trash', 'Delete folder', 'del');
    }
    item.append(acts);
  }
  return item;
}
function appendTree(container, nodes, mode) {
  for (const n of nodes) {
    if (n.url) continue;
    container.append(folderItem(n, mode));
    if (!S.collapsed.has(n.id)) appendTree(container, n.children || [], mode);
  }
}

function renderSource() {
  const box = $('#source');
  const frag = document.createDocumentFragment();
  const unsorted = S.bookmarks.filter((b) => isRootFolder(b.parentId)).length;
  const dups = S.bookmarks.filter((b) => S.dupKeys.has(b._key)).length;
  for (const [id, ic, name, count] of [
    ['all', 'library', 'All bookmarks', S.bookmarks.length],
    ['unsorted', 'inbox', 'Unsorted', unsorted],
    ['dups', 'copy', 'Duplicates', dups],
  ]) {
    const it = el('div', 'fitem');
    it.dataset.view = id;
    if (S.view === id) it.classList.add('active');
    it.append(icon(ic), el('span', 'name', name), el('span', 'count', String(count)));
    frag.append(it);
  }
  for (const [tool, ic, name, count] of [
    ['empty', 'folderX', 'Empty folders', S.empty.length],
    ['same', 'merge', 'Same-name folders', S.sameName.length],
  ]) {
    const it = el('div', 'fitem');
    it.dataset.tool = tool;
    it.title = 'Open folder clean-up';
    const c = el('span', 'count', String(count));
    if (count) c.classList.add('warn-n');
    it.append(icon(ic), el('span', 'name', name), c);
    frag.append(it);
  }
  frag.append(el('div', 'sep'));
  appendTree(frag, S.roots, 'src');
  box.replaceChildren(frag);
  renderViewSelect();
}

function destMatches() {
  const terms = S.destSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const t0 = terms[0];
  return S.folders.filter(canHold)
    .map((f) => ({ f, path: pathOf(f.id) }))
    .filter(({ path }) => terms.every((t) => path.toLowerCase().includes(t)))
    .sort((a, b) => ((a.f.title || '').toLowerCase().startsWith(t0) ? 0 : 1) - ((b.f.title || '').toLowerCase().startsWith(t0) ? 0 : 1));
}

function renderDestTitle() {
  const n = S.selected.size;
  $('#destTitle').textContent = n > 1 ? `Move ${n} to` : n ? 'Move to' : 'Move to · select a bookmark';
  $('#destPane').classList.toggle('ready', n > 0);
}

function suggestion() {
  if (!S.settings.suggest || !S.settings.rules.length) return null;
  const ids = actionIds();
  if (!ids.length || ids.length > 200) return null;
  let target = null;
  for (const id of ids) {
    const r = ruleOf(S.nodes.get(id));
    if (!r) return null;
    if (target && r.folderId !== target) return null;
    target = r.folderId;
  }
  if (ids.every((id) => S.nodes.get(id).parentId === target)) return null;
  return target;
}
function renderSuggest() {
  const t = suggestion();
  const b = $('#suggest');
  b.hidden = !t || !!S.destSearch.trim();
  if (t) { b.dataset.id = t; $('#suggestPath').textContent = S.nodes.get(t)?.title || pathOf(t); b.title = `Suggested by a rule: ${pathOf(t)}. Press Enter to accept.`; }
}

function renderRecent() {
  const ids = S.recent.filter((id) => S.nodes.has(id)).slice(0, 9);
  $('#recentWrap').hidden = !ids.length || !!S.destSearch.trim();
  const box = $('#recent');
  box.replaceChildren();
  ids.forEach((id, i) => {
    const chip = el('button', 'chip');
    chip.dataset.id = id; chip.dataset.drop = '1';
    chip.title = `${pathOf(id)} · press ${i + 1}`;
    chip.append(el('kbd', null, String(i + 1)), el('span', null, S.nodes.get(id).title || '(untitled)'));
    box.append(chip);
  });
}

function renderDest() {
  renderDestTitle();
  renderSuggest();
  renderRecent();
  const box = $('#dest');
  const frag = document.createDocumentFragment();
  if (S.destSearch.trim()) {
    const m = destMatches();
    S.destHi = Math.min(S.destHi, Math.max(0, m.length - 1));
    if (!m.length) {
      const e = el('div', 'empty-tree', `No folder named “${S.destSearch.trim()}”.`);
      const make = el('button', 'btn btn-secondary btn-sm'); make.append(icon('folderPlus'), document.createTextNode('Create it'));
      make.onclick = () => newFolder(defaultParent(), S.destSearch.trim());
      e.append(el('br'), make);
      frag.append(e);
    }
    m.forEach(({ f, path }, i) => {
      const it = el('div', 'fitem');
      it.dataset.id = f.id; it.dataset.drop = '1';
      if (i === S.destHi) it.classList.add('hi');
      it.append(icon('folder'), el('span', 'name', path));
      frag.append(it);
    });
    box.replaceChildren(frag);
    box.querySelector('.hi')?.scrollIntoView({ block: 'nearest' });
  } else {
    appendTree(frag, S.roots, 'dest');
    box.replaceChildren(frag);
  }
  markCurrentFolder();
}

function markCurrentFolder() {
  const parents = new Set([...S.selected].map((id) => S.nodes.get(id)?.parentId));
  const here = parents.size === 1 ? [...parents][0] : null;
  for (const it of document.querySelectorAll('#dest .fitem.here')) {
    if (it.dataset.id !== here) { it.classList.remove('here'); it.querySelector('.tag')?.remove(); }
  }
  if (here) {
    const it = document.querySelector(`#dest .fitem[data-id="${CSS.escape(here)}"]`);
    if (it && !it.classList.contains('here')) {
      it.classList.add('here');
      it.querySelector('.name').after(el('span', 'tag', 'current'));
    }
  }
}
function flashFolder(id) {
  document.querySelectorAll(`#dest .fitem[data-id="${CSS.escape(id)}"], #source .fitem[data-id="${CSS.escape(id)}"]`)
    .forEach((x) => { x.classList.remove('flash'); void x.offsetWidth; x.classList.add('flash'); });
}

/* ---------- toast ---------- */
let toastTimer, toastFn = null;
function toast(msg, opts = {}) {
  if (typeof opts === 'boolean') opts = { undo: opts };
  $('#toastMsg').textContent = msg;
  $('#toastUndo').hidden = !opts.undo;
  const act = $('#toastAct');
  toastFn = opts.action?.fn || null;
  act.hidden = !opts.action;
  if (opts.action) { act.textContent = opts.action.label; act.title = opts.action.label; }
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, opts.undo || opts.action ? 8000 : 3000);
}

/* ---------- dialog (new folder / rename folder / edit bookmark) ---------- */
let dlgResolve = null, dlgOrigUrl = null;
function openDialog({ title, desc = '', label = 'Name', value = '', ok = 'Create', parent = null, url = null }) {
  $('#dlgTitle').textContent = title;
  $('#dlgDesc').textContent = desc;
  $('#dlgLabel').textContent = label;
  $('#dlgOk').textContent = ok;
  $('#dlgErr').hidden = true;
  const input = $('#dlgInput');
  input.value = value;
  $('#dlgParentWrap').hidden = parent == null;
  if (parent != null) {
    const sel = $('#dlgParent');
    sel.replaceChildren();
    for (const f of S.folders.filter(canHold)) {
      const o = el('option', null, pathOf(f.id));
      o.value = f.id;
      sel.append(o);
    }
    sel.value = parent;
  }
  dlgOrigUrl = url;
  $('#dlgUrlWrap').hidden = url == null;
  $('#dlgUrl').value = url ?? '';
  $('#dialog').hidden = false;
  setTimeout(() => { input.focus(); input.select(); }, 0);
  return new Promise((res) => { dlgResolve = res; });
}
function closeDialog(result) {
  $('#dialog').hidden = true;
  const r = dlgResolve; dlgResolve = null;
  r?.(result);
}
function dlgError(msg) { $('#dlgErr').textContent = msg; $('#dlgErr').hidden = false; }
$('#dialogForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = cleanTitle($('#dlgInput').value);
  const isEdit = dlgOrigUrl != null;
  if (!name && !isEdit) return dlgError('Type a name.');
  const parentId = $('#dlgParentWrap').hidden ? null : $('#dlgParent').value;
  if (parentId && !S.nodes.has(parentId)) return;
  let url;
  if (isEdit) {
    url = $('#dlgUrl').value.trim();
    if (url !== dlgOrigUrl) {
      if (!url) return dlgError('The link can’t be empty.');
      if (!/^[a-z][a-z0-9+.-]*:/i.test(url) && looksLikeUrl(url)) url = 'https://' + url;
      if (!isOpenable(url)) return dlgError('Use a normal web link (https://…). Script and data links aren’t allowed.');
      if (url.length > 16384) return dlgError('That link is too long.');
    }
  }
  closeDialog({ name, parentId, url });
});
$('#dlgCancel').addEventListener('click', () => closeDialog(null));
$('#dialog').addEventListener('mousedown', (e) => { if (e.target.id === 'dialog') closeDialog(null); });

/* ---------- confirm ---------- */
let cfResolve = null;
function confirmBox({ title, desc = '', items = [], ok = 'Delete', danger = true }) {
  $('#cfTitle').textContent = title;
  $('#cfDesc').textContent = desc;
  const list = $('#cfList');
  list.replaceChildren();
  items.slice(0, 8).forEach((t) => list.append(el('li', null, t)));
  if (items.length > 8) list.append(el('li', 'more', `and ${items.length - 8} more`));
  const okBtn = $('#cfOk');
  okBtn.textContent = ok;
  okBtn.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
  $('#confirm').hidden = false;
  setTimeout(() => $('#cfCancel').focus(), 0); // safe default: Enter cancels
  return new Promise((res) => { cfResolve = res; });
}
function closeConfirm(ok) {
  $('#confirm').hidden = true;
  const r = cfResolve; cfResolve = null;
  r?.(ok);
}
$('#cfOk').addEventListener('click', () => closeConfirm(true));
$('#cfCancel').addEventListener('click', () => closeConfirm(false));
$('#confirm').addEventListener('mousedown', (e) => { if (e.target.id === 'confirm') closeConfirm(false); });
const needsConfirm = (n) => n > S.settings.confirmOver;

/* ---------- low-level write helpers ---------- */
async function snapshotTree(id) {
  const [snap] = await bm.getSubTree(id);
  return snap;
}
async function recreateTree(snap, parentId, index) {
  const props = { parentId, title: snap.title };
  if (snap.url) props.url = snap.url;
  let made;
  try { made = await bm.create(index == null ? props : { ...props, index }); }
  catch { made = await bm.create(props); }
  if (!snap.url) for (const c of snap.children || []) await recreateTree(c, made.id);
  return made;
}
// Put a folder's children into exactly this order with the fewest moves.
async function setOrder(parentId, finalIds) {
  const cur = (await bm.getChildren(parentId)).map((c) => c.id);
  const want = finalIds.filter((id) => cur.includes(id));
  for (let i = 0; i < want.length; i++) {
    if (cur[i] === want[i]) continue;
    await bm.move(want[i], { parentId, index: i }); // always moves an item UP, so the index is unambiguous
    cur.splice(cur.indexOf(want[i]), 1);
    cur.splice(i, 0, want[i]);
  }
}
async function removeBookmarks(ids) {
  const items = ids.map((id) => { const n = S.nodes.get(id); return { parentId: n.parentId, index: n.index, title: n.title, url: n.url }; });
  let done = 0;
  await runBusy(async () => { for (const id of ids) { try { await bm.remove(id); done++; } catch (e) { console.warn(e); } } });
  S.undo.push({ type: 'delete', items });
  return done;
}

/* ---------- actions: move ---------- */
function pushRecent(fid) {
  S.recent = [fid, ...S.recent.filter((x) => x !== fid)].slice(0, 9);
  savePrefs();
}

async function moveTo(fid, { viaDrag = false } = {}) {
  if (S.busy) return;
  if (!fid || !folderExists(fid)) return;
  const all = actionIds();
  if (!all.length) return toast('Select a bookmark first');
  const ids = all.filter((id) => S.nodes.get(id).parentId !== fid);
  if (!ids.length) return toast('Already in that folder');
  const items = ids.map((id) => { const n = S.nodes.get(id); return { id, parentId: n.parentId, index: n.index }; });
  const next = nextAfter(ids);
  const single = ids.length === 1 ? S.nodes.get(ids[0]) : null;
  const ruleExisted = single ? !!ruleOf(single) : true;
  let moved = 0;
  await runBusy(async () => {
    for (const id of ids) { try { await bm.move(id, { parentId: fid }); moved++; } catch (e) { console.warn(e); } }
  });
  S.undo.push({ type: 'move', items });
  pushRecent(fid);
  ids.forEach((id) => S.justMoved.add(id));
  await reload(() => afterWrite(ids, next, { viaDrag }));
  flashFolder(fid);
  const dest = S.nodes.get(fid)?.title || pathOf(fid);
  const msg = moved === ids.length ? `Moved ${plural(moved, 'bookmark')} to ${dest}` : `Moved ${moved} of ${ids.length} to ${dest}. Some are locked by the browser.`;
  // Offer a rule after a manual single move of a web link that no rule covers.
  const host = single && /^https?:$/.test(schemeOf(single.url)) ? hostOf(single.url) : '';
  if (host && !ruleExisted) toast(msg, { undo: true, action: { label: `Always put ${host} here`, fn: () => addRule({ field: 'url', match: host, folderId: fid }) } });
  else toast(msg, true);
}

async function applyRules() {
  if (S.busy) return;
  const plan = S.ruleHits.map((id) => ({ id, to: ruleOf(S.nodes.get(id)).folderId })).filter((p) => folderExists(p.to));
  if (!plan.length) return;
  const items = plan.map(({ id }) => { const n = S.nodes.get(id); return { id, parentId: n.parentId, index: n.index }; });
  let moved = 0;
  await runBusy(async () => { for (const p of plan) { try { await bm.move(p.id, { parentId: p.to }); moved++; } catch (e) { console.warn(e); } } });
  S.undo.push({ type: 'move', items });
  plan.forEach((p) => S.justMoved.add(p.id));
  await reload(() => { S.selected = new Set(); });
  toast(`Rules moved ${plural(moved, 'bookmark')} into ${plural(new Set(plan.map((p) => p.to)).size, 'folder')}`, true);
}

async function addRule(rule) {
  const s = { ...S.settings, rules: [...S.settings.rules.filter((r) => !(r.field === rule.field && r.match.toLowerCase() === rule.match.toLowerCase())), { id: Math.random().toString(36).slice(2, 10), ...rule }] };
  S.settings = await saveSettingsObj(s);
  toast(`Rule added: links with ${rule.match} go to ${S.nodes.get(rule.folderId)?.title || 'that folder'}. Edit rules in Settings.`);
}

/* ---------- actions: folders ---------- */
function folderMoveProblem(fid, target) {
  const f = S.nodes.get(fid), t = S.nodes.get(target);
  if (!f || !t || t.url) return 'not found';
  if (!canEdit(f) || isRootFolder(fid)) return 'This folder can’t be moved';
  if (!canHold(t)) return 'That folder can’t hold folders';
  if (fid === target || isUnder(t, fid)) return 'A folder can’t go inside itself';
  if (f.parentId === target) return 'Already there';
  return null;
}
async function moveFolder(fid, target) {
  if (S.busy) return;
  const problem = folderMoveProblem(fid, target);
  if (problem) return toast(problem);
  const f = S.nodes.get(fid);
  const items = [{ id: fid, parentId: f.parentId, index: f.index }];
  try { await runBusy(() => bm.move(fid, { parentId: target })); } catch (e) { console.warn(e); return toast('Couldn’t move the folder there'); }
  S.undo.push({ type: 'move', items });
  S.collapsed.delete(target); savePrefs();
  await reload();
  flashFolder(fid);
  toast(`Moved folder ${f.title || '(untitled)'} into ${S.nodes.get(target)?.title || 'folder'}`, true);
}

async function deleteFolders(ids, { ask = true } = {}) {
  if (S.busy) return;
  ids = ids.filter((id) => { const f = S.nodes.get(id); return f && !f.url && canEdit(f) && !isRootFolder(id); });
  // Drop folders already inside another folder being deleted.
  ids = ids.filter((id) => !ids.some((o) => o !== id && isUnder(S.nodes.get(id), o)));
  if (!ids.length) return;
  const nBm = ids.reduce((s, id) => s + (S.counts.get(id) || 0), 0);
  if (ask && (nBm > 0 || ids.length > 1)) {
    const ok = await confirmBox({
      title: ids.length === 1 ? `Delete folder “${S.nodes.get(ids[0]).title || '(untitled)'}”?` : `Delete ${ids.length} folders?`,
      desc: nBm ? `${plural(nBm, 'bookmark')} inside will be deleted too. Undo brings everything back.` : 'They’re empty. Undo brings them back.',
      items: ids.map((id) => pathOf(id)),
      ok: 'Delete',
    });
    if (!ok) return;
  }
  const items = [];
  await runBusy(async () => {
    for (const id of ids) {
      const n = S.nodes.get(id);
      try { items.push({ snap: await snapshotTree(id), parentId: n.parentId, index: n.index }); await bm.removeTree(id); }
      catch (e) { console.warn(e); }
    }
  });
  S.undo.push({ type: 'trees', items });
  await reload(); // reload() falls back to "All bookmarks" if the open folder was deleted
  toast(items.length === 1 ? `Deleted folder ${items[0].snap.title || '(untitled)'}` : `Deleted ${plural(items.length, 'folder')}`, true);
}

async function sortFolder(fid) {
  if (S.busy) return;
  const children = await bm.getChildren(fid);
  const before = children.map((c) => c.id);
  const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const name = (c) => (c.title || (c.url ? hostOf(c.url) : '')).trim();
  const sorted = [...children].sort((a, b) => (!a.url === !b.url ? coll.compare(name(a), name(b)) : (a.url ? 1 : -1)));
  const after = sorted.map((c) => c.id);
  if (after.every((id, i) => id === before[i])) return toast('Already sorted A–Z');
  await runBusy(() => setOrder(fid, after));
  S.undo.push({ type: 'order', parentId: fid, ids: before });
  await reload();
  toast(`Sorted ${S.nodes.get(fid)?.title || 'folder'} A–Z`, true);
}

// Reorder bookmarks inside the open folder (drag in the list).
async function reorderTo(targetId, after) {
  if (S.busy || !canReorder()) return;
  const fid = S.view;
  const moving = actionIds().filter((id) => S.nodes.get(id)?.parentId === fid);
  if (!moving.length || moving.includes(targetId)) return;
  const children = await bm.getChildren(fid);
  const before = children.map((c) => c.id);
  const bms = children.filter((c) => c.url).map((c) => c.id);
  const rest = bms.filter((id) => !moving.includes(id));
  const at = rest.indexOf(targetId);
  if (at < 0) return;
  rest.splice(at + (after ? 1 : 0), 0, ...moving);
  let k = 0;
  const final = children.map((c) => (c.url ? rest[k++] : c.id));
  if (final.every((id, i) => id === before[i])) return;
  await runBusy(() => setOrder(fid, final));
  S.undo.push({ type: 'order', parentId: fid, ids: before });
  moving.forEach((id) => S.justMoved.add(id));
  await reload();
  toast(`Moved ${plural(moving.length, 'bookmark')}`, true);
}

/* ---------- actions: duplicates ---------- */
function keeperOf(group) {
  return [...group].sort((a, b) =>
    (isRootFolder(a.parentId) ? 1 : 0) - (isRootFolder(b.parentId) ? 1 : 0) || (a.dateAdded || 0) - (b.dateAdded || 0))[0];
}
async function keepOneOfEach() {
  if (S.busy) return;
  const groups = new Map();
  for (const b of S.bookmarks) if (canEdit(b) && S.dupKeys.has(b._key)) (groups.get(b._key) || groups.set(b._key, []).get(b._key)).push(b);
  const extras = [];
  for (const g of groups.values()) { const k = keeperOf(g); extras.push(...g.filter((b) => b !== k)); }
  if (!extras.length) return;
  if (needsConfirm(extras.length)) {
    const ok = await confirmBox({
      title: `Delete ${extras.length} extra ${extras.length === 1 ? 'copy' : 'copies'}?`,
      desc: `One copy of each of ${plural(groups.size, 'link')} is kept: the one already in a folder, otherwise the oldest. Undo brings them back.`,
      items: extras.map((b) => `${b.title || hostOf(b.url)} — ${pathOf(b.parentId)}`),
      ok: `Delete ${extras.length}`,
    });
    if (!ok) return;
  }
  const n = await removeBookmarks(extras.map((b) => b.id));
  await reload(() => { S.selected = new Set(); });
  toast(`Deleted ${n} ${n === 1 ? 'copy' : 'copies'}. Each link is now saved once.`, true);
}
async function keepOnly(id) {
  if (S.busy) return;
  const keep = S.nodes.get(id);
  const others = S.bookmarks.filter((b) => b.id !== id && canEdit(b) && b._key === keep._key);
  if (!others.length) return;
  if (needsConfirm(others.length)) {
    const ok = await confirmBox({ title: `Delete ${others.length} other ${others.length === 1 ? 'copy' : 'copies'}?`, desc: `Keeps the one in ${pathOf(keep.parentId)}.`, items: others.map((b) => pathOf(b.parentId)), ok: 'Delete' });
    if (!ok) return;
  }
  const n = await removeBookmarks(others.map((b) => b.id));
  await reload(() => { S.selected = new Set(); });
  toast(`Kept one, deleted ${n} ${n === 1 ? 'copy' : 'copies'}`, true);
}

/* ---------- actions: delete / edit / new folder ---------- */
async function deleteSelected({ viaDrag = false } = {}) {
  if (S.busy) return;
  const ids = actionIds();
  if (!ids.length) return toast('Select a bookmark first');
  if (needsConfirm(ids.length)) {
    const ok = await confirmBox({
      title: `Delete ${plural(ids.length, 'bookmark')}?`,
      desc: 'They will be removed from your browser. Undo brings them back.',
      items: ids.map((id) => { const b = S.nodes.get(id); return b.title || b.url; }),
      ok: `Delete ${ids.length}`,
    });
    if (!ok) return;
  }
  const next = nextAfter(ids);
  const n = await removeBookmarks(ids);
  await reload(() => afterWrite(ids, next, { viaDrag }));
  toast(`Deleted ${plural(n, 'bookmark')}`, true);
}

async function editNode(id) {
  if (S.busy) return;
  const n = S.nodes.get(id);
  if (!canEdit(n)) return;
  const isFolder = !n.url;
  const r = await openDialog(isFolder
    ? { title: 'Rename folder', desc: pathOf(id), value: n.title, ok: 'Rename' }
    : { title: 'Edit bookmark', label: 'Title', value: n.title, ok: 'Save', url: n.url });
  if (!r) return;
  const changes = {};
  if (r.name !== n.title && (r.name || !isFolder)) changes.title = r.name;
  if (!isFolder && r.url && r.url !== n.url) changes.url = r.url;
  if (!Object.keys(changes).length) return;
  try { await runBusy(() => bm.update(id, changes)); } catch (e) { console.warn(e); return toast('The browser didn’t accept that change'); }
  S.undo.push({ type: 'edit', id, title: n.title, url: n.url, isFolder });
  await reload();
  toast(changes.url ? 'Bookmark updated' : `Renamed to “${r.name}”`, true);
}

function defaultParent() {
  if (!isSpecialView(S.view) && S.nodes.has(S.view) && canHold(S.nodes.get(S.view))) return S.view;
  return S.roots.find((r) => !r.unmodifiable)?.id;
}

async function newFolder(parentId = defaultParent(), presetName = '') {
  if (S.busy) return;
  const ids = actionIds();
  const r = await openDialog({
    title: 'New folder',
    desc: ids.length ? `${plural(ids.length, 'selected bookmark')} will move into it.` : '',
    value: cleanTitle(presetName),
    ok: ids.length ? 'Create and move' : 'Create',
    parent: parentId,
  });
  if (!r) { if (presetName) clearDestSearch(); return; }
  let folder;
  try { await runBusy(async () => { folder = await bm.create({ parentId: r.parentId, title: r.name }); }); }
  catch (e) { console.warn(e); return toast('Couldn’t create the folder there'); }
  S.collapsed.delete(r.parentId);
  savePrefs();
  if (S.destSearch) clearDestSearch();
  if (ids.length) {
    const moved = ids.map((id) => { const n = S.nodes.get(id); return { id, parentId: n.parentId, index: n.index }; });
    const next = nextAfter(ids);
    await runBusy(async () => { for (const id of ids) { try { await bm.move(id, { parentId: folder.id }); } catch (e) { console.warn(e); } } });
    S.undo.push({ type: 'folder', id: folder.id, moved });
    pushRecent(folder.id);
    ids.forEach((id) => S.justMoved.add(id));
    await reload(() => afterWrite(ids, next));
    flashFolder(folder.id);
    toast(`Created “${r.name}” and moved ${plural(ids.length, 'bookmark')} into it`, true);
  } else {
    S.undo.push({ type: 'folder', id: folder.id, moved: [] });
    pushRecent(folder.id);
    await reload();
    flashFolder(folder.id);
    toast(`Created folder “${r.name}”`, true);
  }
}

function openBookmark(id) {
  const n = S.nodes.get(id);
  if (!n?.url) return;
  if (!isOpenable(n.url)) return toast('This link type can’t be opened from Bookmarks Fixer');
  chrome.tabs.create({ url: n.url, active: false });
}

/* ---------- clean-up dialog (empty + same-name folders) ---------- */
let cuTab = 'empty';
function openCleanup(tab = 'empty') { cuTab = tab; renderCleanup(); $('#cleanup').hidden = false; }
function closeCleanup() { $('#cleanup').hidden = true; }
function renderCleanup() {
  document.querySelectorAll('#cleanup .tab').forEach((t) => t.classList.toggle('active', t.dataset.cu === cuTab));
  $('#cuEmpty').hidden = cuTab !== 'empty';
  $('#cuSame').hidden = cuTab !== 'same';
  $('#cuEmptyN').textContent = String(S.empty.length);
  $('#cuSameN').textContent = String(S.sameName.length);

  const el1 = $('#cuEmptyList');
  el1.replaceChildren(...S.empty.map((f) => {
    const row = el('label', 'cu-row');
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = true; cb.value = f.id;
    const subs = S.folders.filter((x) => isUnder(x, f.id)).length;
    row.append(cb, icon('folder'), el('span', 'p', pathOf(f.id)), el('span', 'n', subs ? `+${plural(subs, 'subfolder')}` : 'empty'));
    return row;
  }));
  $('#cuEmptyGo').disabled = !S.empty.length;

  const el2 = $('#cuSameList');
  el2.replaceChildren(...S.sameName.map((g, gi) => {
    const box = el('div', 'cu-group');
    const head = el('div', 'cu-gh');
    const btn = el('button', 'btn btn-secondary btn-sm', 'Merge');
    btn.dataset.group = String(gi);
    head.append(icon('merge'), el('b', null, g[0].title || '(untitled)'), el('span', 'where', `${g.length} folders in ${pathOf(g[0].parentId)}`), btn);
    const ul = el('ul', 'cu-sub');
    g.forEach((f, i) => {
      const li = el('li', i === 0 ? 'keep' : null);
      const n = S.counts.get(f.id) || 0;
      const subs = (f.children || []).filter((c) => !c.url).length;
      li.append(el('span', null, `${i + 1}. ${f.title || '(untitled)'}`), el('span', null, `${plural(n, 'bookmark')}${subs ? ' · ' + plural(subs, 'subfolder') : ''}`));
      ul.append(li);
    });
    box.append(head, ul);
    return box;
  }));
  $('#cuSameGo').disabled = !S.sameName.length;
}

async function mergeGroups(groups) {
  if (S.busy || !groups.length) return;
  const items = [];
  await runBusy(async () => {
    for (const g of groups) {
      const keep = g[0];
      for (const f of g.slice(1)) {
        const kids = (await bm.getChildren(f.id)).map((c) => c.id);
        items.push({ title: f.title, parentId: f.parentId, index: f.index, childIds: kids, keepId: keep.id });
        for (const k of kids) { try { await bm.move(k, { parentId: keep.id }); } catch (e) { console.warn(e); } }
        try { await bm.remove(f.id); } catch (e) { console.warn(e); }
      }
    }
  });
  S.undo.push({ type: 'merge', items });
  await reload();
  renderCleanup();
  toast(`Merged ${plural(items.length + groups.length, 'folder')} into ${plural(groups.length, 'folder')}`, true);
}

/* ---------- undo ---------- */
async function undo() {
  if (S.busy) return;
  const op = S.undo.pop();
  if (!op) return toast('Nothing to undo');
  await runBusy(async () => {
    if (op.type === 'move') {
      for (const it of [...op.items].sort((a, b) => a.index - b.index)) {
        try { await bm.move(it.id, { parentId: it.parentId, index: it.index }); }
        catch { try { await bm.move(it.id, { parentId: it.parentId }); } catch (e) { console.warn(e); } }
      }
    } else if (op.type === 'delete') {
      for (const it of [...op.items].sort((a, b) => a.index - b.index)) {
        const { parentId, index, title, url } = it;
        try { await bm.create({ parentId, index, title, url }); }
        catch { try { await bm.create({ parentId, title, url }); } catch (e) { console.warn(e); } }
      }
    } else if (op.type === 'edit') {
      await bm.update(op.id, op.isFolder ? { title: op.title } : { title: op.title, url: op.url });
    } else if (op.type === 'order') {
      await setOrder(op.parentId, op.ids);
    } else if (op.type === 'trees') {
      for (const it of [...op.items].sort((a, b) => a.index - b.index)) {
        try { await recreateTree(it.snap, it.parentId, it.index); } catch (e) { console.warn(e); }
      }
    } else if (op.type === 'merge') {
      for (const it of [...op.items].sort((a, b) => a.index - b.index)) {
        try {
          const f = await bm.create({ parentId: it.parentId, index: it.index, title: it.title });
          for (const c of it.childIds) { try { await bm.move(c, { parentId: f.id }); } catch (e) { console.warn(e); } }
        } catch (e) { console.warn(e); }
      }
    } else if (op.type === 'import') {
      await undoImport(op);
    } else if (op.type === 'folder') {
      for (const it of [...(op.moved || [])].sort((a, b) => a.index - b.index)) {
        try { await bm.move(it.id, { parentId: it.parentId, index: it.index }); } catch (e) { console.warn(e); }
      }
      try { await bm.remove(op.id); } catch (e) { console.warn(e); }
    }
  });
  await reload(() => {
    if (op.type === 'move' || op.type === 'folder') {
      const back = (op.items || op.moved || []).map((i) => i.id).filter((id) => S.visible.includes(id));
      if (back.length) { S.selected = new Set(back); S.cursor = back[0]; S.anchor = back[0]; }
    }
  });
  if (!$('#cleanup').hidden) renderCleanup();
  toast('Undone');
}

/* ---------- view ---------- */
function setView(v) {
  if (!isSpecialView(v) && !S.nodes.has(v)) v = 'all';
  S.view = v;
  savePrefs();
  computeVisible();
  S.selected = new Set(); S.cursor = null; S.anchor = null; S.resume = null;
  $('#rows').scrollTop = 0;
  renderSource();
  renderList();
  renderDest();
}
function toggleCollapse(id) {
  S.collapsed.has(id) ? S.collapsed.delete(id) : S.collapsed.add(id);
  savePrefs();
  renderSource();
  renderDest();
}

async function reload(decideSelection) {
  await load();
  S.recent = S.recent.filter((id) => S.nodes.has(id));
  if (!isSpecialView(S.view) && !S.nodes.has(S.view)) S.view = 'all';
  computeVisible();
  for (const id of [...S.selected]) if (!S.nodes.has(id)) S.selected.delete(id);
  pruneSelection();
  if (decideSelection) decideSelection();
  renderAll();
  if (S.cursor) S.rowEls.get(S.cursor)?.row.scrollIntoView({ block: 'nearest' });
}

/* ---------- theme switch ---------- */
async function switchTheme() {
  const next = await cycleTheme(); // saves; storage.onChanged below updates S.settings
  S.settings = { ...S.settings, theme: next };
  paintThemeButton($('#themeBtn'), next);
  toast(next === 'system' ? 'Theme: follows your system' : `Theme: ${next === 'dark' ? 'Dark' : 'Light'} mode`);
}

/* ---------- events: list ---------- */
$('#rows').addEventListener('click', (e) => {
  const row = e.target.closest('.row');
  if (!row) return;
  const id = row.dataset.id;
  if (e.target.closest('.keep')) return keepOnly(id);
  if (e.target.closest('.open')) return openBookmark(id);
  if (e.target.closest('.ren')) return editNode(id);
  if (e.target.closest('.del')) { if (!S.selected.has(id)) selectOnly(id); paintSelection(false); return deleteSelected(); }
  if (e.shiftKey && S.anchor) selectRange(S.anchor, id);
  else if (e.target.classList.contains('cb') || e.ctrlKey || e.metaKey) toggleOne(id);
  else selectOnly(id);
  paintSelection(false);
});
$('#rows').addEventListener('dblclick', (e) => {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return;
  const row = e.target.closest('.row');
  if (!row || e.target.closest('.row-acts') || e.target.classList.contains('cb')) return;
  selectOnly(row.dataset.id);
  paintSelection(false);
  editNode(row.dataset.id);
});
$('#rows').addEventListener('mousedown', (e) => { if (e.shiftKey) e.preventDefault(); });

$('#headActs').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id === 'hKeepOne') keepOneOfEach();
  else if (b.id === 'hRules') applyRules();
  else if (b.id === 'hSort') sortFolder(S.view);
});

/* ---------- events: trees ---------- */
$('#source').addEventListener('click', (e) => {
  const it = e.target.closest('.fitem');
  if (!it) return;
  if (it.dataset.tool) return openCleanup(it.dataset.tool);
  if (e.target.closest('[data-twisty]')) return toggleCollapse(it.dataset.id);
  setView(it.dataset.view || it.dataset.id);
});
$('#viewSelect').addEventListener('change', (e) => setView(e.target.value));

$('#dest').addEventListener('click', (e) => {
  const it = e.target.closest('.fitem');
  if (!it || !it.dataset.id) return;
  const id = it.dataset.id;
  if (e.target.closest('[data-add]')) return newFolder(id);
  if (e.target.closest('[data-sort]')) return sortFolder(id);
  if (e.target.closest('[data-rename]')) return editNode(id);
  if (e.target.closest('[data-delfolder]')) return deleteFolders([id]);
  if (e.target.closest('[data-twisty]')) return toggleCollapse(id);
  if (!it.dataset.drop) return toast('This folder is managed by the browser and can’t hold bookmarks');
  moveTo(id).then(() => { if (S.destSearch) clearDestSearch(); });
});
$('#recent').addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (chip) moveTo(chip.dataset.id);
});
$('#suggest').addEventListener('click', () => { const id = $('#suggest').dataset.id; if (id) moveTo(id); });

/* ---------- drag & drop ---------- */
let dropRow = null, dropAfter = false;
function clearDropMarks() {
  document.querySelectorAll('.drop, .drop-before, .drop-after, .dragging').forEach((x) => x.classList.remove('drop', 'drop-before', 'drop-after', 'dragging'));
}
function startDrag(kind, id, e, label) {
  S.drag = { kind, id };
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', label);
  $('#trash').hidden = false;
  updateScrollZones();
  $('#trashText').textContent = kind === 'folder' ? 'Drop here to delete the folder' : `Drop here to delete ${plural(S.selected.size, 'bookmark')}`;
}
$('#rows').addEventListener('dragstart', (e) => {
  const row = e.target.closest('.row');
  if (!row) return;
  if (!S.selected.has(row.dataset.id)) { selectOnly(row.dataset.id); paintSelection(false); }
  startDrag('bookmarks', null, e, `${S.selected.size} bookmark(s)`);
});
for (const sel of ['#source', '#dest']) {
  $(sel).addEventListener('dragstart', (e) => {
    const it = e.target.closest('.fitem[draggable="true"]');
    if (!it) return;
    it.classList.add('dragging');
    startDrag('folder', it.dataset.id, e, S.nodes.get(it.dataset.id)?.title || 'folder');
  });
}
document.addEventListener('dragend', () => {
  S.drag = null;
  $('#trash').hidden = true;
  clearDropMarks();
  dropRow = null; // FIX: a cancelled reorder drag (Esc) left a stale drop target behind
  stopAutoScroll();
  hideScrollZones();
  cancelHoverOpen();
  // Drag cancelled (or dropped somewhere else): fold back the folders that opened on hover.
  if (restoreDragOpened(null)) { renderSource(); renderDest(); }
});

/* ---------- auto-scroll while dragging ----------
   FIX: browsers barely scroll an inner panel during drag and drop, and the mouse wheel doesn't work
   mid-drag, so folders further down the "Move to" tree (or the Browse tree) were unreachable.
   Hold the pointer near the top or bottom of a panel (or over the area just above/below it)
   and the panel scrolls; the closer to the edge, the faster. */
const AS = { box: null, speed: 0, axis: 'y', raf: 0, last: 0, zone: null };
const AS_EDGE = 60;      // px from the top/bottom edge where scrolling starts
const AS_MAX = 22;       // px per frame at full speed
const AS_ZONE = 14;      // px per frame while hovering a "Scroll up/down" bar
function stopAutoScroll() {
  if (AS.raf) cancelAnimationFrame(AS.raf);
  AS.zone?.classList.remove('on');
  AS.box = null; AS.speed = 0; AS.raf = 0; AS.zone = null;
}
function autoScrollStep() {
  // dragover fires every ~50 ms while dragging; if it stops (pointer left the window), stop too.
  if (!S.drag || !AS.box || !AS.speed || performance.now() - AS.last > 250) { AS.raf = 0; return; }
  const k = AS.axis === 'x' ? 'scrollLeft' : 'scrollTop';
  const before = AS.box[k];
  AS.box[k] += AS.speed;
  if (AS.box[k] === before) { AS.raf = 0; return; } // reached the end
  AS.raf = requestAnimationFrame(autoScrollStep);
}
const ease = (d, edge) => Math.max(2, Math.round(AS_MAX * Math.min(1, Math.max(0, d / edge)) ** 2));
function autoScrollTarget(e) {
  // 1) The visible "Scroll up / Scroll down" bars.
  const z = e.target.closest?.('[data-scroll]');
  if (z) return { box: $('#' + z.dataset.for), speed: AS_ZONE * Number(z.dataset.scroll), axis: 'y', zone: z };
  // 2) Recent chips: hold near the left/right end to slide the row sideways.
  const rec = $('#recent');
  if (rec && rec.offsetParent && rec.scrollWidth > rec.clientWidth) {
    const r = rec.getBoundingClientRect();
    if (e.clientY >= r.top && e.clientY <= r.bottom && e.clientX >= r.left && e.clientX <= r.right) {
      const edge = Math.min(36, r.width / 4);
      if (e.clientX < r.left + edge) return { box: rec, speed: -ease(r.left + edge - e.clientX, edge) / 2 - 2, axis: 'x' };
      if (e.clientX > r.right - edge) return { box: rec, speed: ease(e.clientX - (r.right - edge), edge) / 2 + 2, axis: 'x' };
      return null;
    }
  }
  // 3) Near the top/bottom edge of a tree (or the list when reordering).
  const boxes = [['#dest', '#destPane'], ['#source', '#sourcePane']];
  if (canReorder()) boxes.push(['#rows', '#listPane']);
  for (const [bs, ps] of boxes) {
    const box = $(bs), pane = $(ps);
    if (!box || !pane || !box.offsetParent || box.scrollHeight <= box.clientHeight) continue;
    const pr = pane.getBoundingClientRect();
    if (e.clientX < pr.left || e.clientX > pr.right || e.clientY < pr.top || e.clientY > pr.bottom) continue;
    // Over a drop target outside the tree (Recent chips, the bin): let the user drop, don't scroll.
    if (!box.contains(e.target) && e.target.closest?.('[data-drop], [data-trash], .chip')) return null;
    const r = box.getBoundingClientRect();
    const edge = Math.min(AS_EDGE, r.height / 3);
    if (e.clientY < r.top + edge) return { box, speed: -ease(r.top + edge - e.clientY, edge), axis: 'y' };
    if (e.clientY > r.bottom - edge) return { box, speed: ease(e.clientY - (r.bottom - edge), edge), axis: 'y' };
    return null;
  }
  return null;
}
document.addEventListener('dragover', (e) => {
  if (!S.drag) return;
  AS.last = performance.now();
  const t = autoScrollTarget(e);
  if (AS.zone && AS.zone !== t?.zone) AS.zone.classList.remove('on');
  if (!t || !t.box) { AS.box = null; AS.speed = 0; AS.zone = null; return; }
  AS.box = t.box; AS.speed = t.speed; AS.axis = t.axis; AS.zone = t.zone || null;
  AS.zone?.classList.add('on');
  if (!AS.raf) AS.raf = requestAnimationFrame(autoScrollStep);
}, true);

/* ---------- "Scroll up / Scroll down" bars (shown only while dragging) ---------- */
function updateScrollZones() {
  for (const z of document.querySelectorAll('.scroll-zone')) {
    const box = $('#' + z.dataset.for);
    if (!S.drag || !box || !box.offsetParent) { z.hidden = true; continue; }
    const max = box.scrollHeight - box.clientHeight;
    z.hidden = Number(z.dataset.scroll) < 0 ? box.scrollTop <= 1 : box.scrollTop >= max - 1;
    if (z.hidden && z === AS.zone) z.classList.remove('on');
  }
}
function hideScrollZones() {
  document.querySelectorAll('.scroll-zone').forEach((z) => { z.hidden = true; z.classList.remove('on'); });
}
for (const sel of ['#source', '#dest']) $(sel).addEventListener('scroll', () => { if (S.drag) updateScrollZones(); }, { passive: true });

/* ---------- open a folder by hovering over it while dragging ----------
   Hold a dragged bookmark (or folder) over a closed folder for a moment and it opens.
   Folders opened this way close again after the drag, except the ones leading to where you dropped. */
const HOVER_OPEN_MS = 600;
const HO = { id: null, item: null, timer: 0 };
S.dragOpened = new Set();
function cancelHoverOpen() {
  clearTimeout(HO.timer);
  HO.item?.classList.remove('open-soon');
  HO.id = null; HO.item = null; HO.timer = 0;
}
function hoverOpen(e) {
  const it = e.target.closest('.fitem');
  const closed = it && it.querySelector('.twisty.closed') && S.collapsed.has(it.dataset.id);
  if (!closed) { if (HO.id) cancelHoverOpen(); return; }
  if (HO.item === it) return;
  cancelHoverOpen();
  HO.id = it.dataset.id; HO.item = it;
  it.classList.add('open-soon');
  HO.timer = setTimeout(() => expandInPlace(it), HOVER_OPEN_MS);
}
// Insert the children right under the folder without re-rendering the tree, so the drag in progress
// (whose source element may live in this tree) is never interrupted.
function expandInPlace(it) {
  const id = it.dataset.id, n = S.nodes.get(id);
  HO.item?.classList.remove('open-soon'); HO.id = null; HO.item = null; HO.timer = 0;
  if (!S.drag || !n || !it.isConnected || !S.collapsed.has(id)) return;
  S.collapsed.delete(id);
  S.dragOpened.add(id);
  it.querySelector('.twisty')?.classList.remove('closed');
  const mode = it.closest('#source') ? 'src' : 'dest';
  const frag = document.createDocumentFragment();
  appendTree(frag, n.children || [], mode);
  it.after(frag);
  if (mode === 'dest') markCurrentFolder();
  updateScrollZones();
}
// Returns true if anything changed. keepFor: the folder dropped into (its ancestors stay open).
function restoreDragOpened(keepFor) {
  if (!S.dragOpened.size) return false;
  const keep = new Set();
  for (let id = keepFor; id && S.nodes.has(id); id = S.nodes.get(id).parentId) keep.add(id);
  for (const id of S.dragOpened) if (!keep.has(id) && S.nodes.has(id)) S.collapsed.add(id);
  S.dragOpened.clear();
  savePrefs();
  return true;
}

function dropAllowed(t) {
  if (!S.drag || !t) return false;
  if (t.dataset.trash) return true;
  if (S.drag.kind === 'folder') return !folderMoveProblem(S.drag.id, t.dataset.id);
  return true;
}
for (const sel of ['#source', '#dest', '#recent', '#trash']) {
  const box = $(sel);
  if (!box) continue;
  box.addEventListener('dragover', (e) => {
    if (S.drag && (sel === '#source' || sel === '#dest')) hoverOpen(e);
    const t = e.target.closest('[data-drop], [data-trash]');
    if (!dropAllowed(t)) return;
    e.preventDefault();
    document.querySelectorAll('.drop').forEach((x) => x !== t && x.classList.remove('drop'));
    t.classList.add('drop');
  });
  box.addEventListener('dragleave', (e) => {
    if (HO.item && e.target.closest?.('.fitem') === HO.item && !HO.item.contains(e.relatedTarget)) cancelHoverOpen();
    const t = e.target.closest('[data-drop], [data-trash]');
    if (t && !t.contains(e.relatedTarget)) t.classList.remove('drop');
  });
  box.addEventListener('drop', (e) => {
    const t = e.target.closest('[data-drop], [data-trash]');
    if (!dropAllowed(t)) return;
    e.preventDefault();
    const d = S.drag;
    S.drag = null;
    $('#trash').hidden = true;
    clearDropMarks();
    stopAutoScroll();
    hideScrollZones();
    cancelHoverOpen();
    restoreDragOpened(t.dataset.trash ? null : t.dataset.id);
    if (t.dataset.trash) return d.kind === 'folder' ? deleteFolders([d.id]) : deleteSelected({ viaDrag: true });
    if (d.kind === 'folder') moveFolder(d.id, t.dataset.id);
    else moveTo(t.dataset.id, { viaDrag: true });
  });
}
// Reorder inside a folder: drop between rows. (dropRow / dropAfter are declared with the drag state above.)
$('#rows').addEventListener('dragover', (e) => {
  if (!S.drag || S.drag.kind !== 'bookmarks' || !canReorder()) return;
  const row = e.target.closest('.row');
  if (!row || S.selected.has(row.dataset.id)) return;
  e.preventDefault();
  const r = row.getBoundingClientRect();
  const after = e.clientY > r.top + r.height / 2;
  if (dropRow !== row || dropAfter !== after) {
    dropRow?.classList.remove('drop-before', 'drop-after');
    row.classList.add(after ? 'drop-after' : 'drop-before');
    dropRow = row; dropAfter = after;
  }
});
$('#rows').addEventListener('drop', (e) => {
  if (!dropRow || !S.drag || S.drag.kind !== 'bookmarks') return;
  e.preventDefault();
  const id = dropRow.dataset.id, after = dropAfter;
  dropRow.classList.remove('drop-before', 'drop-after');
  dropRow = null;
  S.drag = null;
  $('#trash').hidden = true;
  stopAutoScroll();
  hideScrollZones();
  cancelHoverOpen();
  restoreDragOpened(null);
  reorderTo(id, after);
});
$('#rows').addEventListener('dragleave', (e) => {
  if (dropRow && !$('#rows').contains(e.relatedTarget)) { dropRow.classList.remove('drop-before', 'drop-after'); dropRow = null; }
});

/* ---------- events: search, buttons ---------- */
let searchTimer;
$('#search').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    S.search = e.target.value.slice(0, 2000);
    computeVisible(); pruneSelection(); $('#rows').scrollTop = 0; renderList();
  }, 80);
});
$('#searchIn').addEventListener('change', (e) => {
  S.searchIn = e.target.value;
  savePrefs(); computeVisible(); pruneSelection(); renderList();
  $('#search').focus();
});
$('#includeSub').addEventListener('change', (e) => {
  S.includeSub = e.target.checked;
  savePrefs(); computeVisible(); pruneSelection(); renderList();
});

function clearDestSearch() {
  S.destSearch = ''; S.destHi = 0;
  $('#destSearch').value = '';
  $('#destSearch').blur();
  renderDest();
}
$('#destSearch').addEventListener('input', (e) => { S.destSearch = e.target.value.slice(0, 200); S.destHi = 0; renderDest(); });
$('#destSearch').addEventListener('keydown', async (e) => {
  const m = destMatches();
  if (e.key === 'ArrowDown') { e.preventDefault(); S.destHi = Math.min(S.destHi + 1, m.length - 1); renderDest(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); S.destHi = Math.max(S.destHi - 1, 0); renderDest(); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    const target = m[S.destHi];
    if (!target) { if (S.destSearch.trim()) newFolder(defaultParent(), S.destSearch.trim()); return; }
    clearDestSearch();
    await moveTo(target.f.id);
  } else if (e.key === 'Escape') { e.preventDefault(); clearDestSearch(); }
});

$('#newFolderTop').addEventListener('click', () => newFolder());
$('#newFolderSide').addEventListener('click', () => newFolder());
$('#bulkNew').addEventListener('click', () => newFolder());
$('#bulkDelete').addEventListener('click', () => deleteSelected());
$('#bulkClear').addEventListener('click', () => { clearSelection(); paintSelection(false); });
$('#selectAll').addEventListener('change', (e) => {
  if (e.target.checked) { S.selected = new Set(S.visible); if (!S.cursor) S.cursor = S.visible[0]; }
  else clearSelection();
  paintSelection(false);
});
$('#themeBtn').addEventListener('click', switchTheme);
$('#settingsBtn').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('#aboutBtn').addEventListener('click', () => { $('#about').hidden = false; });
$('#aboutClose').addEventListener('click', () => { $('#about').hidden = true; });
$('#about').addEventListener('mousedown', (e) => { if (e.target.id === 'about') $('#about').hidden = true; });
$('#helpBtn').addEventListener('click', () => { $('#help').hidden = false; });
$('#helpClose').addEventListener('click', () => { $('#help').hidden = true; });
$('#help').addEventListener('mousedown', (e) => { if (e.target.id === 'help') $('#help').hidden = true; });
$('#toastUndo').addEventListener('click', () => { $('#toast').hidden = true; undo(); });
$('#toastAct').addEventListener('click', () => { $('#toast').hidden = true; const f = toastFn; toastFn = null; f?.(); });
$('#bannerClose').addEventListener('click', () => { $('#banner').hidden = true; chrome.storage.local.set({ bannerDismissed: true }); });

// clean-up dialog
document.querySelectorAll('#cleanup .tab').forEach((t) => t.addEventListener('click', () => { cuTab = t.dataset.cu; renderCleanup(); }));
document.querySelectorAll('#cleanup .cu-close').forEach((b) => b.addEventListener('click', closeCleanup));
$('#cleanup').addEventListener('mousedown', (e) => { if (e.target.id === 'cleanup') closeCleanup(); });
$('#cuEmptyGo').addEventListener('click', async () => {
  const ids = [...document.querySelectorAll('#cuEmptyList input:checked')].map((c) => c.value);
  if (!ids.length) return;
  await deleteFolders(ids, { ask: false });
  renderCleanup();
});
$('#cuSameList').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-group]');
  if (b) mergeGroups([S.sameName[+b.dataset.group]].filter(Boolean));
});
$('#cuSameGo').addEventListener('click', () => mergeGroups(S.sameName));

/* ---------- keyboard ---------- */
document.addEventListener('keydown', (e) => {
  const t = e.target;
  if (!$('#dialog').hidden) { if (e.key === 'Escape') closeDialog(null); return; }
  if (!$('#confirm').hidden) { if (e.key === 'Escape') { e.preventDefault(); closeConfirm(false); } return; }
  if (!$('#cleanup').hidden) { if (e.key === 'Escape') { e.preventDefault(); closeCleanup(); } return; }
  if (!$('#io').hidden) { if (e.key === 'Escape' && $('#imProgress').hidden) { e.preventDefault(); closeIO(); } return; }
  if (!$('#about').hidden) { if (e.key === 'Escape') { e.preventDefault(); $('#about').hidden = true; } return; }
  if (t.id === 'destSearch') return;
  if (t.id === 'search') {
    if (e.key === 'Escape') {
      e.preventDefault();
      t.value = ''; S.search = '';
      computeVisible(); pruneSelection(); renderList(); t.blur();
    } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
      e.preventDefault(); t.blur();
      if (S.visible.length) { selectOnly(S.visible[0]); paintSelection(true); }
    }
    return;
  }
  if (t.matches('input:not([type=checkbox]), textarea, select')) return;
  if (!$('#help').hidden) { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); $('#help').hidden = true; } return; }
  const k = e.key;
  const mod = e.ctrlKey || e.metaKey;
  let handled = true;
  if (mod && k.toLowerCase() === 'z') undo();
  else if (mod && k.toLowerCase() === 'a') { S.selected = new Set(S.visible); paintSelection(false); }
  else if (mod || e.altKey) handled = false;
  else if (k === '/') $('#search').focus();
  else if (k === 'ArrowDown' || k === 'j' || k === 'J') moveCursor(1, e.shiftKey);
  else if (k === 'ArrowUp' || k === 'k' || k === 'K') moveCursor(-1, e.shiftKey);
  else if (k === ' ') { if (S.cursor) { toggleOne(S.cursor); paintSelection(false); } }
  else if (k === 'Enter') { const sg = suggestion(); if (sg) moveTo(sg); else $('#destSearch').focus(); }
  else if (k === 'm' || k === 'M') $('#destSearch').focus();
  else if (k === 'n' || k === 'N') newFolder();
  else if (k === 't' || k === 'T') switchTheme();
  else if (/^[1-9]$/.test(k)) { const id = S.recent.filter((x) => S.nodes.has(x))[+k - 1]; if (id) moveTo(id); }
  else if (k === 'Delete') deleteSelected();
  else if (k === 'F2') editNode(S.cursor || actionIds()[0]);
  else if (k === 'o' || k === 'O') openBookmark(S.cursor);
  else if (k === '?') $('#help').hidden = false;
  else if (k === 'Escape') { clearSelection(); paintSelection(false); }
  else handled = false;
  if (handled) e.preventDefault();
});

/* ---------- stay in sync ---------- */
let reloadTimer;
const scheduleReload = () => {
  if (S.busy || Date.now() < S.quietUntil) return;
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => { if (!S.busy) reload().then(() => { if (!$('#cleanup').hidden) renderCleanup(); }); }, 250);
};
['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered', 'onImportEnded']
  .forEach((ev) => bm[ev]?.addListener(scheduleReload));
// Settings page (or the popup) changed something we use.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.settings) {
    const prev = S.settings;
    S.settings = sanitizeSettings(changes.settings.newValue);
    applyTheme(S.settings.theme);
    paintThemeButton($('#themeBtn'), S.settings.theme);
    // A theme-only change doesn't need a full reload.
    const onlyTheme = JSON.stringify({ ...prev, theme: '' }) === JSON.stringify({ ...S.settings, theme: '' });
    if (!onlyTheme && !S.busy) reload();
  }
  if (changes.recent && !S.busy) {
    S.recent = strArr(changes.recent.newValue, 9);
    renderRecent();
  }
});

/* ---------- start ---------- */
(async function init() {
  hydrateIcons();
  try { $('#aboutVersion').textContent = `Version ${chrome.runtime.getManifest().version} · Chromium browsers`; } catch {}
  await restoreSettings();
  await reload();
  const { seenHelp, bannerDismissed } = await chrome.storage.local.get(['seenHelp', 'bannerDismissed']);
  if (!bannerDismissed) $('#banner').hidden = false;
  if (!seenHelp) { $('#help').hidden = false; chrome.storage.local.set({ seenHelp: true }); }
})();
