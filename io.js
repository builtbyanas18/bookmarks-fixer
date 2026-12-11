'use strict';
/* Bookmarks Fixer: Import / Export.
   Export: walks the bookmark tree and writes it as JSON (exact structure + order) or standard
   Netscape HTML. Import: rebuilds the tree in the same top-level places (Favorites bar / Other
   favorites / Mobile), creating items one by one in the original order. */

const IO = { parsed: null, fileName: '' };

/* ---------- import safety limits ---------- */
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_ITEMS = 100000;
const MAX_DEPTH = 40;
const MAX_URL = 16384;
const FORMATS = new Set(['bookmarksfixer']);
const IMPORTABLE = OPENABLE; // same allowlist as opening links (common.js)
function safeUrl(u) {
  if (typeof u !== 'string') return null;
  const s = u.trim();
  if (!s || s.length > MAX_URL) return null;
  let parsed;
  try { parsed = new URL(s); } catch { return null; }
  return IMPORTABLE.has(parsed.protocol.toLowerCase()) ? s : null;
}

/* ---------- root keys (Edge says "Favorites bar", Chrome says "Bookmarks bar") ---------- */
function rootKey(n, idx) {
  if (n.folderType) return { 'bookmarks-bar': 'bar', other: 'other', mobile: 'mobile', managed: 'managed' }[n.folderType] || 'other';
  if (n.id === '1') return 'bar';
  if (n.id === '2') return 'other';
  if (n.id === '3') return 'mobile';
  return ['bar', 'other', 'mobile'][idx] || 'other';
}
function localRoot(key) {
  const roots = S.roots.filter((r) => !r.unmodifiable);
  return roots.find((r, i) => rootKey(r, i) === key) || roots.find((r, i) => rootKey(r, i) === 'other') || roots[0];
}

/* ---------- export ---------- */
function serialize(n) {
  if (n.url) return { type: 'bookmark', title: n.title || '', url: n.url };
  return { type: 'folder', title: n.title || '', children: (n.children || []).map(serialize) };
}
function countTree(nodes) {
  let folders = 0, bookmarks = 0;
  const walk = (list) => list.forEach((c) => {
    if (c.type === 'bookmark') bookmarks++;
    else { folders++; walk(c.children || []); }
  });
  walk(nodes);
  return { folders, bookmarks };
}
function browserName() {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'Microsoft Edge';
  if (/OPR\//.test(ua)) return 'Opera';
  if (navigator.brave) return 'Brave';
  if (/Chrome\//.test(ua)) return 'Google Chrome';
  return 'Browser';
}

async function buildExport(scope) {
  const [root] = await bm.getTree();
  const base = {
    format: 'bookmarksfixer', version: 1,
    exportedAt: new Date().toISOString(),
    exportedFrom: browserName(),
  };
  if (scope === 'all') {
    const roots = (root.children || []).filter((r) => !r.unmodifiable).map((r, i) => ({
      key: rootKey(r, i), title: r.title, children: (r.children || []).map(serialize),
    })).filter((r) => r.children.length);
    return { ...base, kind: 'library', roots };
  }
  const [sub] = await bm.getSubTree(scope);
  const folder = serialize(sub);
  return { ...base, kind: 'folder', folder, sourcePath: pathOf(scope) };
}

function exportItemsOf(data) {
  return data.kind === 'library' ? data.roots.flatMap((r) => r.children) : [data.folder];
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
function toHtml(data) {
  const now = Math.floor(Date.now() / 1000);
  const out = ['<!DOCTYPE NETSCAPE-Bookmark-file-1>', '<!-- This is an automatically generated file. Exported by Bookmarks Fixer. -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">', '<TITLE>Bookmarks</TITLE>', '<H1>Bookmarks</H1>', '<DL><p>'];
  const pad = (d) => '    '.repeat(d);
  const walk = (list, d) => list.forEach((c) => {
    if (c.type === 'bookmark') out.push(`${pad(d)}<DT><A HREF="${esc(c.url)}" ADD_DATE="${now}">${esc(c.title)}</A>`);
    else {
      out.push(`${pad(d)}<DT><H3 ADD_DATE="${now}">${esc(c.title)}</H3>`, `${pad(d)}<DL><p>`);
      walk(c.children || [], d + 1);
      out.push(`${pad(d)}</DL><p>`);
    }
  });
  if (data.kind === 'library') {
    for (const r of data.roots) {
      if (r.key === 'bar') {
        out.push(`    <DT><H3 ADD_DATE="${now}" PERSONAL_TOOLBAR_FOLDER="true">${esc(r.title)}</H3>`, '    <DL><p>');
        walk(r.children, 2);
        out.push('    </DL><p>');
      } else if (r.key === 'other') {
        walk(r.children, 1); // browsers put "Other" items at the top level of the file
      } else {
        out.push(`    <DT><H3 ADD_DATE="${now}">${esc(r.title)}</H3>`, '    <DL><p>');
        walk(r.children, 2);
        out.push('    </DL><p>');
      }
    }
  } else {
    walk([data.folder], 1);
  }
  out.push('</DL><p>');
  return out.join('\n');
}

function download(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const stamp = () => new Date().toISOString().slice(0, 10);
const safeName = (s) => (s || 'folder').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 40) || 'folder';

async function doExport() {
  const scope = $('#exScope').value;
  const fmt = document.querySelector('input[name=exFmt]:checked').value;
  try {
    const data = await buildExport(scope);
    const c = countTree(exportItemsOf(data));
    const base = `bookmarksfixer-${scope === 'all' ? 'all' : safeName(S.nodes.get(scope)?.title)}-${stamp()}`;
    if (fmt === 'json') download(JSON.stringify(data, null, 2), `${base}.json`, 'application/json');
    else download(toHtml(data), `${base}.html`, 'text/html');
    toast(`Exported ${plural(c.bookmarks, 'bookmark')} in ${plural(c.folders, 'folder')}`);
  } catch (e) {
    console.error(e);
    toast('Export failed: ' + (e.message || e));
  }
}

function fillExportScope() {
  const sel = $('#exScope');
  sel.replaceChildren();
  const all = el('option', null, `All bookmarks (${S.bookmarks.length})`);
  all.value = 'all';
  sel.append(all);
  for (const f of S.folders) {
    if (isRootFolder(f.id)) continue;
    const o = el('option', null, `${'  '.repeat(Math.max(0, f.depth - 1))}${pathOf(f.id)}  (${S.counts.get(f.id) || 0})`);
    o.value = f.id;
    sel.append(o);
  }
  sel.value = (!['all', 'unsorted', 'dups'].includes(S.view) && S.nodes.has(S.view) && !isRootFolder(S.view)) ? S.view : 'all';
  updateExportSummary();
}
function updateExportSummary() {
  const scope = $('#exScope').value;
  let folders, bookmarks;
  if (scope === 'all') {
    folders = S.folders.filter((f) => !isRootFolder(f.id)).length;
    bookmarks = S.bookmarks.length;
  } else {
    folders = S.folders.filter((f) => f.id === scope || isUnder(f, scope)).length;
    bookmarks = S.counts.get(scope) || 0;
  }
  const box = $('#exSummary');
  box.replaceChildren();
  for (const [n, label] of [[bookmarks, bookmarks === 1 ? 'bookmark' : 'bookmarks'], [folders, folders === 1 ? 'folder' : 'folders']]) {
    const d = el('div'); d.append(el('dt', null, String(n)), el('dd', null, label)); box.append(d);
  }
}

/* ---------- import: parsing ---------- */
function newBudget() { return { items: 0, blocked: 0, truncated: false }; }
function takeItem(B) {
  if (B.items >= MAX_ITEMS) { B.truncated = true; return false; }
  B.items++; return true;
}
function validNode(n, B, depth = 0) {
  if (!n || typeof n !== 'object' || Array.isArray(n)) return null;
  if (n.type === 'bookmark') {
    const url = safeUrl(n.url);
    if (!url) { B.blocked++; return null; }
    if (!takeItem(B)) return null;
    return { type: 'bookmark', title: cleanTitle(n.title), url };
  }
  if (n.type === 'folder') {
    if (depth >= MAX_DEPTH) { B.truncated = true; return null; }
    if (!takeItem(B)) return null;
    const kids = Array.isArray(n.children) ? n.children : [];
    return { type: 'folder', title: cleanTitle(n.title), children: kids.map((c) => validNode(c, B, depth + 1)).filter(Boolean) };
  }
  return null;
}
function parseJson(text) {
  let d;
  try { d = JSON.parse(text); } catch { throw new Error('The file is not valid JSON.'); }
  if (!d || typeof d !== 'object' || !FORMATS.has(d.format)) throw new Error('This JSON file was not made by Bookmarks Fixer.');
  const B = newBudget();
  const from = typeof d.exportedFrom === 'string' ? cleanTitle(d.exportedFrom).slice(0, 60) : '';
  if (d.kind === 'library') {
    const roots = (Array.isArray(d.roots) ? d.roots : []).slice(0, 10).map((r) => ({
      key: ['bar', 'other', 'mobile'].includes(r?.key) ? r.key : 'other',
      title: cleanTitle(r?.title),
      children: (Array.isArray(r?.children) ? r.children : []).map((c) => validNode(c, B, 1)).filter(Boolean),
    }));
    return { kind: 'library', from, roots, blocked: B.blocked, truncated: B.truncated };
  }
  if (d.kind === 'folder') {
    const folder = validNode(d.folder, B, 0);
    if (!folder) throw new Error('The file is empty or damaged.');
    return { kind: 'folder', from, folder, blocked: B.blocked, truncated: B.truncated };
  }
  throw new Error('Unknown Bookmarks Fixer file.');
}

// Standard Netscape bookmark HTML. DOMParser builds an inert document: no scripts run, nothing loads.
function parseHtml(text) {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const topDl = doc.querySelector('dl');
  if (!topDl) throw new Error('No bookmarks found in this HTML file.');
  const B = newBudget();
  const readDl = (dl, depth) => {
    const out = [];
    if (depth >= MAX_DEPTH) { B.truncated = true; return out; }
    for (const dt of dl.querySelectorAll(':scope > dt, :scope > p > dt')) {
      const a = dt.querySelector(':scope > a');
      const h3 = dt.querySelector(':scope > h3');
      if (a && a.getAttribute('href')) {
        const href = a.getAttribute('href');
        if (/^place:/i.test(href.trim())) continue;
        const url = safeUrl(href);
        if (!url) { B.blocked++; continue; }
        if (!takeItem(B)) break;
        out.push({ type: 'bookmark', title: cleanTitle(a.textContent), url });
      } else if (h3) {
        if (!takeItem(B)) break;
        let sub = dt.querySelector(':scope > dl');
        if (!sub) { let nx = dt.nextElementSibling; while (nx && nx.tagName === 'P') nx = nx.nextElementSibling; if (nx?.tagName === 'DL') sub = nx; }
        out.push({
          type: 'folder', title: cleanTitle(h3.textContent), children: sub ? readDl(sub, depth + 1) : [],
          _bar: h3.hasAttribute('personal_toolbar_folder')
        });
      }
    }
    return out;
  };
  const top = readDl(topDl, 0);
  const roots = { bar: [], other: [], mobile: [] };
  const strip = (n) => (n.type === 'folder' ? { type: 'folder', title: n.title, children: n.children.map(strip) } : { type: 'bookmark', title: n.title, url: n.url });
  for (const n of top) {
    if (n.type === 'folder' && n._bar) roots.bar.push(...n.children.map(strip));
    else if (n.type === 'folder' && /^other (bookmarks|favorites|favourites)$/i.test(n.title)) roots.other.push(...n.children.map(strip));
    else if (n.type === 'folder' && /^mobile (bookmarks|favorites|favourites)$/i.test(n.title)) roots.mobile.push(...n.children.map(strip));
    else roots.other.push(strip(n));
  }
  return {
    kind: 'library', from: 'HTML bookmarks file', blocked: B.blocked, truncated: B.truncated,
    roots: Object.entries(roots).filter(([, c]) => c.length).map(([key, children]) => ({ key, title: '', children }))
  };
}

function importItems(p) { return p.kind === 'library' ? p.roots.flatMap((r) => r.children) : [p.folder]; }

function renderImportPreview() {
  const p = IO.parsed;
  const c = countTree(importItems(p));
  $('#imName').textContent = IO.fileName;
  $('#imMeta').textContent = `${plural(c.bookmarks, 'bookmark')} · ${plural(c.folders, 'folder')}${p.from ? ' · from ' + p.from : ''}`;
  const tree = $('#imTree');
  tree.replaceChildren();
  const row = (ic, name, count, depth) => {
    const r = el('div', 'im-row');
    r.style.paddingLeft = `${depth * 16}px`;
    r.append(icon(ic), el('span', 'nm', name));
    if (count != null) r.append(el('span', 'c', plural(count, 'bookmark')));
    tree.append(r);
  };
  const folderCount = (f) => countTree(f.children || []).bookmarks;
  const walk = (list, d) => {
    const loose = list.filter((x) => x.type === 'bookmark').length;
    list.filter((x) => x.type === 'folder').forEach((f) => { row('folder', f.title || '(untitled)', folderCount(f), d); if (d < 3) walk(f.children, d + 1); });
    const hasFolders = list.some((x) => x.type === 'folder');
    if (loose && (hasFolders || d === 1)) row('link', `${loose} bookmark${loose === 1 ? '' : 's'} directly here`, null, d);
  };
  if (p.kind === 'library') {
    for (const r of p.roots) {
      row('folder', localRoot(r.key)?.title || r.title || r.key, countTree(r.children).bookmarks, 0);
      walk(r.children, 1);
    }
    $('#imSameDesc').textContent = `Items go back to the same top-level places (for example ${localRoot('bar')?.title || 'Favorites bar'} and ${localRoot('other')?.title || 'Other favorites'}). Folders with the same name are combined, and links already there aren't added twice.`;
  } else {
    row('folder', p.folder.title || '(untitled)', folderCount(p.folder), 0);
    walk(p.folder.children, 1);
    $('#imSameDesc').textContent = `The folder "${p.folder.title}" is added to ${localRoot('other')?.title || 'Other favorites'}. If a folder with that name is already there, they're combined and links already there aren't added twice.`;
  }
  $('#imOtherName').textContent = localRoot('other')?.title || 'Other favorites';
  const warn = [];
  if (p.blocked) warn.push(`${p.blocked} ${p.blocked === 1 ? 'link was' : 'links were'} skipped for safety (script or data links such as javascript:).`);
  if (p.truncated) warn.push(`The file is very large or deeply nested; only the first ${MAX_ITEMS.toLocaleString()} items / ${MAX_DEPTH} levels are imported.`);
  $('#imWarn').textContent = warn.join(' ');
  $('#imWarn').hidden = !warn.length;
  $('#drop').hidden = true;
  $('#imPreview').hidden = false;
  $('#imGo').disabled = false;
  $('#imGo').querySelector('.lbl').textContent = `Import ${plural(c.bookmarks, 'bookmark')}`;
}

async function readFile(file) {
  $('#imError').hidden = true;
  try {
    if (!file) return;
    if (!/\.(json|html?)$/i.test(file.name)) throw new Error('Choose a .json or .html file.');
    if (file.size > MAX_FILE_BYTES) throw new Error('The file is larger than 25 MB.');
    if (!file.size) throw new Error('The file is empty.');
    const text = await file.text();
    const t = text.trimStart();
    IO.parsed = t.startsWith('{') ? parseJson(t) : parseHtml(text);
    IO.fileName = cleanTitle(file.name).slice(0, 200);
    const c = countTree(importItems(IO.parsed));
    if (!c.bookmarks && !c.folders) throw new Error(IO.parsed.blocked ? 'It only contains link types that are not allowed (such as javascript:).' : 'No bookmarks found in this file.');
    renderImportPreview();
  } catch (e) {
    IO.parsed = null;
    $('#imError').textContent = `Couldn't read this file. ${e.message || ''}`;
    $('#imError').hidden = false;
    $('#imGo').disabled = true;
  }
}

/* ---------- import: write ---------- */
async function doImport() {
  const p = IO.parsed;
  if (!p || S.busy) return;
  if (!localRoot('other')) return toast('No writable bookmarks folder found');
  const mode = document.querySelector('input[name=imMode]:checked').value;
  const merge = mode === 'same';
  const total = countTree(importItems(p));
  const totalItems = total.bookmarks + total.folders || 1;
  let done = 0, added = 0, skipped = 0, failed = 0;
  const created = []; // top-most created nodes, for Undo
  const progress = () => {
    $('#imBar').style.width = `${Math.round((done / totalItems) * 100)}%`;
    $('#imProgText').textContent = `${done} of ${totalItems}`;
  };
  $('#imGo').disabled = true;
  $('#imProgress').hidden = false;
  $('#imError').hidden = true;
  progress();

  // Cache children of existing folders so merging is fast
  const childCache = new Map();
  const childrenOf = async (id) => {
    if (!childCache.has(id)) childCache.set(id, await bm.getChildren(id));
    return childCache.get(id);
  };

  // parentIsNew: parent folder was created by this import (no merging needed inside it)
  const put = async (items, parentId, parentIsNew, depth = 0) => {
    if (depth > MAX_DEPTH) return;
    for (const it of items) {
      try {
        if (it.type === 'folder') {
          let id = null, isNew = true;
          if (merge && !parentIsNew) {
            const hit = (await childrenOf(parentId)).find((c) => !c.url && (c.title || '') === it.title);
            if (hit) { id = hit.id; isNew = false; }
          }
          if (!id) {
            const f = await bm.create({ parentId, title: cleanTitle(it.title) });
            id = f.id;
            // Keep the cache current so a second same-named folder in the file is combined, not duplicated.
            if (!parentIsNew) { created.push({ id, folder: true }); childCache.get(parentId)?.push(f); }
          }
          done++;
          await put(it.children || [], id, isNew, depth + 1);
        } else {
          // FIX: this used to call normUrl(), which doesn't exist, so every bookmark going into an
          // existing folder threw and was counted as "couldn't be added". Use the duplicate key instead.
          if (merge && !parentIsNew) {
            const key = linkKey(it.url, S.settings);
            const dup = (await childrenOf(parentId)).some((c) => c.url && linkKey(c.url, S.settings) === key);
            if (dup) { skipped++; done++; continue; }
          }
          const url = safeUrl(it.url);
          if (!url) { failed++; done++; continue; }
          const b = await bm.create({ parentId, title: cleanTitle(it.title), url });
          if (!parentIsNew) { created.push({ id: b.id, folder: false }); childCache.get(parentId)?.push(b); }
          added++; done++;
        }
      } catch (e) {
        console.warn('Import item failed', it, e);
        failed++; done++;
      }
      if (done % 20 === 0) progress();
    }
  };

  await runBusy(async () => {
    if (merge) {
      if (p.kind === 'library') {
        for (const r of p.roots) await put(r.children, localRoot(r.key).id, false);
      } else {
        await put([p.folder], localRoot('other').id, false);
      }
    } else {
      const holder = await bm.create({ parentId: localRoot('other').id, title: cleanTitle(`Imported ${p.from ? 'from ' + p.from + ' ' : ''}(${stamp()})`) });
      created.push({ id: holder.id, folder: true });
      done++;
      if (p.kind === 'library') {
        for (const r of p.roots) {
          const name = localRoot(r.key)?.title || r.title || r.key;
          const sub = await bm.create({ parentId: holder.id, title: name });
          await put(r.children, sub.id, true);
        }
      } else {
        await put([p.folder], holder.id, true);
      }
    }
  });
  progress();
  S.undo.push({ type: 'import', created });
  await reload(() => { S.selected = new Set(); });
  closeIO();
  const parts = [`Imported ${added} bookmark${added === 1 ? '' : 's'}`];
  if (skipped) parts.push(`${skipped} already there`);
  if (failed) parts.push(`${failed} couldn't be added`);
  if (p.blocked) parts.push(`${p.blocked} unsafe skipped`);
  toast(parts.join(' · '), true);
}

async function undoImport(op) {
  for (const c of [...op.created].reverse()) {
    try { c.folder ? await bm.removeTree(c.id) : await bm.remove(c.id); } catch (e) { console.warn(e); }
  }
}

/* ---------- modal wiring ---------- */
function resetImport() {
  IO.parsed = null;
  $('#imFile').value = '';
  $('#drop').hidden = false;
  $('#imPreview').hidden = true;
  $('#imProgress').hidden = true;
  $('#imError').hidden = true;
  $('#imGo').disabled = true;
  $('#imGo').querySelector('.lbl').textContent = 'Import';
  $('#imWarn').hidden = true;
}
function setTab(t) {
  document.querySelectorAll('#io .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
  $('#tabExport').hidden = t !== 'export';
  $('#tabImport').hidden = t !== 'import';
}
function openIO(tab = 'export') {
  fillExportScope();
  resetImport();
  setTab(tab);
  $('#io').hidden = false;
}
function closeIO() { $('#io').hidden = true; }

$('#ioBtn').addEventListener('click', () => openIO());
document.querySelectorAll('#io .tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
document.querySelectorAll('#io .io-close').forEach((b) => b.addEventListener('click', closeIO));
$('#io').addEventListener('mousedown', (e) => { if (e.target.id === 'io' && $('#imProgress').hidden) closeIO(); });
$('#exScope').addEventListener('change', updateExportSummary);
$('#exGo').addEventListener('click', doExport);
$('#imFile').addEventListener('change', (e) => { const f = e.target.files?.[0]; if (f) readFile(f); });
$('#imChange').addEventListener('click', resetImport);
$('#imGo').addEventListener('click', doImport);
const dz = $('#drop');
dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('over'); });
dz.addEventListener('dragleave', () => dz.classList.remove('over'));
dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('over'); const f = e.dataTransfer.files?.[0]; if (f) readFile(f); });
window.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
window.addEventListener('drop', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
