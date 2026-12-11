'use strict';
/* Bookmarks Fixer settings page. Everything saves automatically to chrome.storage.local ("settings");
   the organizer tab listens for changes and updates itself. */

const O = { s: null, rules: [], folders: [], nodes: new Map(), rootId: '0' };
const BOOL_KEYS = ['autoAdvance', 'suggest', 'dupIgnoreScheme', 'dupIgnoreWww', 'dupIgnoreTracking'];

function pathOf(id) {
  const parts = [];
  let n = O.nodes.get(id);
  while (n && n.id !== O.rootId) { parts.unshift(n.title || '(untitled)'); n = O.nodes.get(n.parentId); }
  return parts.join(' › ');
}
async function loadFolders() {
  const [root] = await bm.getTree();
  O.rootId = root.id; O.nodes.clear(); O.folders = [];
  const walk = (n) => {
    O.nodes.set(n.id, n);
    if (!n.url && n.id !== root.id && (!n.unmodifiable || n.parentId === root.id)) O.folders.push(n);
    (n.children || []).forEach(walk);
  };
  walk(root);
}

let saveTimer, statusTimer;
function status(text, on) {
  const p = $('#saveStatus');
  p.classList.toggle('saving', !!on);
  p.classList.toggle('saved', !on);
  $('#saveText').textContent = text;
  clearTimeout(statusTimer);
  if (!on) statusTimer = setTimeout(() => { p.classList.remove('saved'); $('#saveText').textContent = 'Saved automatically'; }, 1800);
}
function queueSave(delay = 250) {
  status('Saving…', true);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const s = { ...O.s, rules: O.rules.filter((r) => r.match.trim() && O.nodes.has(r.folderId)).map((r) => ({ ...r, match: r.match.trim() })) };
    O.s = await saveSettingsObj(s);
    status('Saved', false);
  }, delay);
}

function renderTheme() {
  document.querySelectorAll('input[name=theme]').forEach((r) => { r.checked = r.value === O.s.theme; });
  paintThemeButton($('#themeBtn'), O.s.theme);
}
function render() {
  renderTheme();
  for (const k of BOOL_KEYS) $('#' + k).checked = O.s[k];
  $('#confirmOver').value = String(O.s.confirmOver);
  renderRules();
}

function folderSelect(value) {
  const sel = el('select', 'r-folder');
  sel.setAttribute('aria-label', 'Folder');
  const blank = el('option', null, 'Choose a folder…'); blank.value = ''; sel.append(blank);
  for (const f of O.folders) { const o = el('option', null, pathOf(f.id)); o.value = f.id; sel.append(o); }
  sel.value = O.nodes.has(value) ? value : '';
  if (value && !O.nodes.has(value)) sel.classList.add('bad');
  return sel;
}
function renderRules() {
  const box = $('#rules');
  $('#rulesEmpty').hidden = O.rules.length > 0;
  box.replaceChildren(...O.rules.map((r, i) => {
    const row = el('div', 'rule');
    row.dataset.i = String(i);
    const field = el('select', 'r-field');
    field.setAttribute('aria-label', 'Field');
    for (const [v, t] of [['url', 'Link'], ['title', 'Title']]) { const o = el('option', null, t); o.value = v; field.append(o); }
    field.value = r.field;
    const match = el('input', 'r-match');
    match.type = 'text'; match.maxLength = 200; match.spellcheck = false;
    match.placeholder = r.field === 'url' ? 'e.g. salesforce.com' : 'e.g. invoice';
    match.value = r.match;
    match.setAttribute('aria-label', 'Contains');
    const del = el('button', 'btn btn-icon');
    del.title = 'Delete rule'; del.setAttribute('aria-label', 'Delete rule'); del.dataset.del = '1';
    del.append(icon('trash'));
    row.append(field, match, folderSelect(r.folderId), del);
    return row;
  }));
}

/* ---------- events ---------- */
document.querySelectorAll('input[name=theme]').forEach((r) => r.addEventListener('change', () => { O.s.theme = r.value; applyTheme(r.value); paintThemeButton($('#themeBtn'), r.value); queueSave(0); }));
$('#themeBtn').addEventListener('click', () => { O.s.theme = THEME_NEXT[O.s.theme] || 'light'; applyTheme(O.s.theme); renderTheme(); queueSave(0); });
for (const k of BOOL_KEYS) $('#' + k).addEventListener('change', (e) => { O.s[k] = e.target.checked; queueSave(0); });
$('#confirmOver').addEventListener('input', (e) => {
  const n = parseInt(e.target.value, 10);
  if (Number.isInteger(n) && n >= 0 && n <= 999) { O.s.confirmOver = n; queueSave(400); }
});
$('#addRule').addEventListener('click', () => {
  O.rules.push({ id: Math.random().toString(36).slice(2, 10), field: 'url', match: '', folderId: '' });
  renderRules();
  $('#rules .rule:last-child .r-match').focus();
});
$('#rules').addEventListener('input', (e) => {
  const row = e.target.closest('.rule');
  if (!row) return;
  const r = O.rules[+row.dataset.i];
  if (e.target.classList.contains('r-match')) r.match = cleanTitle(e.target.value).slice(0, 200);
  queueSave(500);
});
$('#rules').addEventListener('change', (e) => {
  const row = e.target.closest('.rule');
  if (!row) return;
  const r = O.rules[+row.dataset.i];
  if (e.target.classList.contains('r-field')) { r.field = e.target.value; row.querySelector('.r-match').placeholder = r.field === 'url' ? 'e.g. salesforce.com' : 'e.g. invoice'; }
  if (e.target.classList.contains('r-folder')) { r.folderId = e.target.value; e.target.classList.remove('bad'); }
  queueSave(0);
});
$('#rules').addEventListener('click', (e) => {
  const b = e.target.closest('[data-del]');
  if (!b) return;
  O.rules.splice(+b.closest('.rule').dataset.i, 1);
  renderRules();
  queueSave(0);
});
$('#openApp').addEventListener('click', () => openOrganizer());
$('#shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
$('#reset').addEventListener('click', async () => {
  if (!window.confirm('Reset all settings and delete all rules? Your bookmarks are not touched.')) return;
  O.s = await saveSettingsObj(DEFAULT_SETTINGS);
  O.rules = [];
  render();
  status('Reset', false);
});
// Changes made in the organizer or popup while this page is open (rules, theme).
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local' || !ch.settings) return;
  const s = sanitizeSettings(ch.settings.newValue);
  if (s.theme !== O.s.theme) { O.s.theme = s.theme; applyTheme(s.theme); renderTheme(); }
  if (JSON.stringify(s.rules) !== JSON.stringify(O.rules.filter((r) => r.match && O.nodes.has(r.folderId)))) {
    O.s = s; O.rules = s.rules.map((r) => ({ ...r }));
    if (!document.activeElement?.closest('.rule')) render();
  }
});

(async function init() {
  hydrateIcons();
  $('#ver').textContent = `Version ${chrome.runtime.getManifest().version} · Made by Anas · techtasuku@gmail.com`;
  await loadFolders();
  O.s = await loadSettings();
  O.rules = O.s.rules.map((r) => ({ ...r }));
  render();
})();
