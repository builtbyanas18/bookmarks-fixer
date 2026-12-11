'use strict';
/* Bookmarks Fixer toolbar popup: save the current tab into a folder.
   Uses activeTab, so the page URL is only readable after the user clicks the button / presses the shortcut. */

const PP = {
  tab: null, url: '', settings: null, nodes: new Map(), folders: [], rootId: '0',
  recent: [], chosen: null, existing: null, find: '', hi: 0, last: null, closeTimer: null, saving: false,
};

const isRoot = (f) => f.parentId === PP.rootId;
const holds = (f) => f && !f.url && (!f.unmodifiable || isRoot(f));
function pathOf(id) {
  const parts = [];
  let n = PP.nodes.get(id);
  while (n && n.id !== PP.rootId) { parts.unshift(n.title || '(untitled)'); n = PP.nodes.get(n.parentId); }
  return parts.join(' › ');
}

async function init() {
  hydrateIcons();
  const [[tab], [root], store, settings] = await Promise.all([
    chrome.tabs.query({ active: true, currentWindow: true }),
    bm.getTree(),
    chrome.storage.local.get('recent'),
    loadSettings(),
  ]);
  PP.tab = tab; PP.settings = settings;
  paintThemeButton($('#ppTheme'), settings.theme);
  PP.url = tab?.url || '';
  PP.rootId = root.id;
  const walk = (n, depth) => {
    n.depth = depth; PP.nodes.set(n.id, n);
    if (!n.url && n.id !== root.id) PP.folders.push(n);
    (n.children || []).forEach((c) => walk(c, depth + 1));
  };
  walk(root, -1);
  PP.recent = (Array.isArray(store.recent) ? store.recent : []).filter((id) => typeof id === 'string' && holds(PP.nodes.get(id))).slice(0, 6);

  $('#ppTitle').value = cleanTitle(tab?.title || hostOf(PP.url));
  $('#ppUrl').textContent = PP.url || 'No page';
  $('#ppUrl').title = PP.url;

  if (!PP.url || !isOpenable(PP.url)) {
    note('This page can’t be bookmarked from here.', true);
    $('#ppSave').disabled = true;
    renderList();
    return;
  }

  // Already saved? Compare the same way duplicates are detected.
  const key = linkKey(PP.url, settings);
  for (const n of PP.nodes.values()) if (n.url && !n.unmodifiable && linkKey(n.url, settings) === key) { PP.existing = n; break; }

  const rule = ruleFor({ url: PP.url, title: $('#ppTitle').value }, settings.rules, (id) => holds(PP.nodes.get(id)));
  const suggested = settings.suggest && rule ? rule.folderId : null;
  if (suggested) {
    $('#ppSuggest').hidden = false;
    $('#ppSuggestPath').textContent = PP.nodes.get(suggested)?.title || pathOf(suggested);
    $('#ppSuggest').title = pathOf(suggested);
    $('#ppSuggest').dataset.id = suggested;
  }
  if (PP.existing) {
    note(`Already saved in ${pathOf(PP.existing.parentId)}. Pick a folder to move it there instead.`);
    $('#ppSave').textContent = 'Move here';
  }
  PP.chosen = suggested || PP.recent[0] || PP.existing?.parentId || PP.folders.find((f) => isRoot(f) && holds(f) && !f.folderType?.includes('bar'))?.id || PP.folders.find(holds)?.id;
  renderRecent();
  renderList();
  $('#ppFind').focus();
}

function note(text, bad = false) {
  const n = $('#ppNote');
  n.textContent = text; n.hidden = false;
  n.classList.toggle('bad', bad);
}

function renderRecent() {
  $('#ppRecentWrap').hidden = !PP.recent.length;
  $('#ppRecent').replaceChildren(...PP.recent.map((id) => {
    const c = el('button', 'chip');
    c.dataset.id = id;
    c.title = pathOf(id);
    c.classList.toggle('on', id === PP.chosen);
    c.append(el('span', null, PP.nodes.get(id).title || '(untitled)'));
    return c;
  }));
}

function matches() {
  const terms = PP.find.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = PP.folders.filter(holds);
  if (!terms.length) return list;
  return list.filter((f) => { const p = pathOf(f.id).toLowerCase(); return terms.every((t) => p.includes(t)); });
}

function renderList() {
  const box = $('#ppList');
  const searching = !!PP.find.trim();
  const m = matches();
  if (searching) { PP.hi = Math.min(PP.hi, Math.max(0, m.length - 1)); if (m[PP.hi]) PP.chosen = m[PP.hi].id; }
  if (!m.length) { box.replaceChildren(el('div', 'empty-tree', 'No folder with that name.')); $('#ppSave').disabled = true; renderRecent(); return; }
  box.replaceChildren(...m.map((f) => {
    const it = el('div', 'fitem');
    it.dataset.id = f.id;
    it.setAttribute('role', 'option');
    if (isRoot(f)) it.classList.add('root');
    if (!searching) it.style.paddingLeft = `${8 + Math.max(0, f.depth) * 14}px`;
    it.append(icon('folder'), el('span', 'name', searching ? pathOf(f.id) : (f.title || '(untitled)')));
    if (PP.existing && f.id === PP.existing.parentId) it.append(el('span', 'tag', 'current'));
    if (f.id === PP.chosen) { it.classList.add('on'); it.setAttribute('aria-selected', 'true'); }
    return it;
  }));
  box.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  $('#ppSave').disabled = !PP.chosen || !isOpenable(PP.url);
  renderRecent();
}

function choose(id) { if (holds(PP.nodes.get(id))) { PP.chosen = id; renderList(); } }

async function save(target = PP.chosen) {
  if (PP.saving || !target || !holds(PP.nodes.get(target)) || !isOpenable(PP.url)) return;
  PP.saving = true; // FIX: double-click / repeated Enter could create the same bookmark twice
  $('#ppSave').disabled = true;
  const title = cleanTitle($('#ppTitle').value) || hostOf(PP.url);
  try {
    if (PP.existing) {
      const ex = PP.existing;
      PP.last = { type: 'move', id: ex.id, parentId: ex.parentId, index: ex.index, title: ex.title };
      if (ex.parentId !== target) await bm.move(ex.id, { parentId: target });
      if (title !== ex.title) await bm.update(ex.id, { title });
    } else {
      const made = await bm.create({ parentId: target, title, url: PP.url });
      PP.last = { type: 'create', id: made.id };
    }
  } catch (e) {
    console.warn(e);
    note('The browser didn’t accept this bookmark.', true);
    $('#ppSave').disabled = false;
    PP.saving = false;
    return;
  }
  const recent = [target, ...PP.recent.filter((x) => x !== target)];
  const { recent: stored } = await chrome.storage.local.get('recent');
  const merged = [...new Set([...recent, ...(Array.isArray(stored) ? stored : [])])].filter((x) => typeof x === 'string').slice(0, 9);
  await chrome.storage.local.set({ recent: merged });

  $('#ppMain').hidden = true;
  $('#ppSave').hidden = true;
  $('#ppDone').hidden = false;
  $('#ppDoneText').textContent = PP.existing ? 'Moved' : 'Saved';
  $('#ppDonePath').textContent = pathOf(target);
  PP.closeTimer = setTimeout(() => window.close(), 3500);
}

async function undoSave() {
  clearTimeout(PP.closeTimer);
  const l = PP.last;
  if (!l) return;
  PP.last = null; // FIX: a second click on Undo tried to undo again
  try {
    if (l.type === 'create') await bm.remove(l.id);
    else { await bm.move(l.id, { parentId: l.parentId, index: l.index }); await bm.update(l.id, { title: l.title }); }
  } catch (e) { console.warn(e); }
  $('#ppDoneText').textContent = 'Undone';
  $('#ppDonePath').textContent = '';
  $('#ppUndo').hidden = true;
  PP.closeTimer = setTimeout(() => window.close(), 1200);
}

$('#ppFind').addEventListener('input', (e) => { PP.find = e.target.value.slice(0, 200); PP.hi = 0; renderList(); });
$('#ppFind').addEventListener('keydown', (e) => {
  const m = matches();
  const i = Math.max(0, m.findIndex((f) => f.id === PP.chosen));
  if (e.key === 'ArrowDown') { e.preventDefault(); PP.hi = Math.min(i + 1, m.length - 1); PP.chosen = m[PP.hi]?.id; renderList(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); PP.hi = Math.max(i - 1, 0); PP.chosen = m[PP.hi]?.id; renderList(); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    // FIX: with no matching folder, Enter used to save into the previously chosen (now hidden) folder.
    // Also stops a second Enter from saving the page twice while the first save is running.
    if ((PP.find.trim() && !m.length) || $('#ppSave').disabled) return;
    save();
  }
});
$('#ppTitle').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (!$('#ppSave').disabled) save(); } });
$('#ppList').addEventListener('click', (e) => { const it = e.target.closest('.fitem'); if (it) choose(it.dataset.id); });
$('#ppList').addEventListener('dblclick', (e) => { const it = e.target.closest('.fitem'); if (it) save(it.dataset.id); });
$('#ppRecent').addEventListener('click', (e) => { const c = e.target.closest('.chip'); if (c) choose(c.dataset.id); });
$('#ppSuggest').addEventListener('click', () => choose($('#ppSuggest').dataset.id));
$('#ppSave').addEventListener('click', () => save());
$('#ppUndo').addEventListener('click', undoSave);
$('#ppDone').addEventListener('mouseenter', () => clearTimeout(PP.closeTimer));
$('#ppTheme').addEventListener('click', async () => paintThemeButton($('#ppTheme'), await cycleTheme()));
$('#ppOpen').addEventListener('click', async () => { await openOrganizer(); window.close(); });
$('#ppSettings').addEventListener('click', () => { chrome.runtime.openOptionsPage(); window.close(); });

init();
