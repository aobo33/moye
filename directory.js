(() => {
  'use strict';
  const manifest = '.moye-workspace.json';
  const extensions = /\.(md|markdown)$/i;
  const conflict = () => new Error('目录文件已在其他位置修改，请先下载当前文档，再重新读取目录。');

  function preference(userId, value) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('moye.directories', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('users');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('users', value === undefined ? 'readonly' : 'readwrite');
        const store = tx.objectStore('users');
        const request = value === undefined ? store.get(userId) : store.put(value, userId);
        tx.oncomplete = () => { db.close(); resolve(request.result); };
        tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });
  }

  async function readFile(dir, name) {
    try { return await (await dir.getFileHandle(name)).getFile(); }
    catch (e) { if (e.name === 'NotFoundError') return null; throw e; }
  }

  async function sameFileContents(a, b) {
    if (a.size !== b.size) return false;
    const original = new Uint8Array(await a.arrayBuffer());
    const existing = new Uint8Array(await b.arrayBuffer());
    return original.every((byte, i) => byte === existing[i]);
  }

  async function writeFile(dir, name, content) {
    const handle = await dir.getFileHandle(name, {create: true});
    const stream = await handle.createWritable();
    try { await stream.write(content); await stream.close(); }
    catch (error) { await stream.abort().catch(() => {}); throw error; }
  }

  function availableName(title, taken) {
    let stem = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').trim() || '文档';
    stem = Array.from(stem).slice(0, 55).join('');
    if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(stem)) stem = '_' + stem;
    let name = stem + '.md';
    for (let n = 2; taken.has(name.normalize().toLowerCase()); n++) name = stem + ' (' + n + ').md';
    return name;
  }

  async function openLocal(dir, excluded = []) {
    let manifestText = await (await readFile(dir, manifest))?.text() ?? null;
    const meta = manifestText === null ? {} : JSON.parse(manifestText);
    if (manifestText !== null && (meta.version !== 1 || !Array.isArray(meta.documents) || !Array.isArray(meta.folders))) throw new Error('目录索引无法读取，已保留原文件。');
    const folders = (meta.folders || [{id:'default', name:'默认目录'}]).slice();
    const folderIds = new Set(folders.map(folder => folder.id));
    const documents = [];
    const baseline = new Map();
    const entries = new Map((meta.documents || []).map(d => [d.file, d]));
    for await (const [file, handle] of dir.entries()) {
      if (handle.kind !== 'file' || !extensions.test(file)) continue;
      const blob = await handle.getFile();
      const known = entries.get(file);
      const content = await blob.text();
      if (!folders.length) { folders.push({id:'default', name:'默认目录'}); folderIds.add('default'); }
      const folderId = folderIds.has(known?.folderId) ? known.folderId : (folders.find(f => !excluded.includes(f.id)) || folders[0]).id;
      const doc = {id: known?.id || crypto.randomUUID(), title: known?.title || file.replace(extensions, '') || '文档', folderId, updatedAt: blob.lastModified, content};
      if (baseline.has(doc.id)) throw new Error('目录索引中有重复文档，请检查索引。');
      documents.push(doc);
      baseline.set(doc.id, {file, title: doc.title, content});
    }
    const order = new Map((meta.documents || []).map((d, i) => [d.id, i]));
    documents.sort((a,b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) || a.title.localeCompare(b.title));
    const workspace = {...meta, version: 1, theme: meta.theme || 'light', documents, folders};
    // Keep cleanup pending if the browser closes a writable or denies a delete mid-save.
    const cleanup = new Map();
    async function removeOriginal(name, expected, originalFile) {
      const disk = await readFile(dir, name);
      if (disk) {
        if (originalFile ? !await sameFileContents(disk, originalFile) : await disk.text() !== expected) throw conflict();
        await dir.removeEntry(name);
      }
    }
    async function commit(state, imports, originals) {
      const diskManifest = await (await readFile(dir, manifest))?.text() ?? null;
      if (diskManifest !== manifestText) throw conflict();
      const taken = new Set();
      for await (const name of dir.keys()) taken.add(name.normalize().toLowerCase());
      const pendingDelete = new Map(baseline);
      const metadata = [];
      for (const doc of state.documents) {
        const old = baseline.get(doc.id);
        const imported = imports?.get(doc.id);
        const file = imported ? imported.name : old?.title === doc.title ? old.file : availableName(doc.title, taken);
        if (old && (old.content !== doc.content || file !== old.file)) {
          if (await (await readFile(dir, old.file))?.text() !== old.content) throw conflict();
        }
        if (!old || file !== old.file || old.content !== doc.content) {
          if (file !== old?.file && await readFile(dir, file)) throw conflict();
          await writeFile(dir, file, imported || doc.content);
          baseline.set(doc.id, {file, title: doc.title, content: doc.content});
          if (old && old.file !== file) cleanup.set(old.file, old.content);
        }
        taken.add(file.normalize().toLowerCase());
        pendingDelete.delete(doc.id);
        const {content, ...fields} = doc;
        metadata.push({...fields, file});
      }
      for (const [id, old] of pendingDelete) {
        await removeOriginal(old.file, old.content, originals?.get(old.file));
        baseline.delete(id);
      }
      for (const [file, expected] of cleanup) {
        await removeOriginal(file, expected);
        cleanup.delete(file);
      }
      const next = JSON.stringify({...state, documents: metadata});
      if (next !== manifestText) {
        await writeFile(dir, manifest, next);
        manifestText = next;
      }
    }
    return {workspace, mode:'local', handle:dir, label:dir.name,
      fileFor: id => readFile(dir, baseline.get(id).file),
      rekey(oldId, newId) { baseline.set(newId, baseline.get(oldId)); baseline.delete(oldId); },
      save:(state, imports, originals) => navigator.locks.request('moye-directory-write', () => commit(state, imports, originals))};
  }
  window.MoyeDirectory = {preference, openLocal, sameFileContents};
})();
