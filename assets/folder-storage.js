/* Present account cloud folders and this browser's directory handles as one library.
   Only each store's own folders and Markdown bodies are passed to its writer. */
const MoyeFolderStorage = (() => {
  const localId = (key, id) => key + '/' + id;
  const initial = folders => ({version:1, theme:'light', folders, documents:[], collapsedFolderIds:[]});
  function bindings(pref) {
    return pref?.mounts || (pref?.handle ? [{key:'legacy', handle:pref.handle}] : []);
  }

  const isServer = key => key.startsWith('server:');
  const isDevice = key => key !== 'cloud' && !isServer(key);

  async function open({userId, cloud, serverTargets, local, pref, fixed}) {
    const stores = new Map();
    const remembered = bindings(pref);
    const failed = new Map();
    const deviceKey = 'moye.folder-device.' + userId;
    let deviceId;
    try {
      deviceId = localStorage.getItem(deviceKey) || crypto.randomUUID();
      localStorage.setItem(deviceKey,deviceId);
    } catch (_) { deviceId = null; }
    const selectionKey = 'moye.folder-selection.' + userId;
    const usedIds = new Set();
    const singleFolder = key => isDevice(key) && key !== 'legacy';
    const cloudState = cloud.workspace || initial(remembered.length ? [] : [{id:'default', name:'默认目录'}]);
    const workspace = {...cloudState, folders:[], documents:[], collapsedFolderIds:[]};

    function mount(key, target, disk) {
      const localStore = isDevice(key);
      const saved = JSON.stringify(disk);
      const binding = remembered.find(entry => entry.key === key);
      const excluded = binding?.excluded || [];
      const displayFolders = singleFolder(key) ? [{id:'root', name:disk.folderDisplayName || binding?.name || target.label}] : disk.folders.filter(f => !excluded.includes(f.id));
      const folders = displayFolders.map(f => ({...f, id:localStore ? localId(key, f.id) : f.id, storage:key}));
      const documents = disk.documents.flatMap(d => {
        let id = d.id;
        if (usedIds.has(id)) {
          id = crypto.randomUUID();
          target.rekey?.(d.id, id);
          if (disk.activeId === d.id) disk.activeId = id;
          d.id = id;
        }
        usedIds.add(id);
        return excluded.includes(d.folderId) ? [] : [{...d, id, folderId:localStore ? localId(key, singleFolder(key) ? 'root' : d.folderId) : d.folderId}];
      });
      stores.set(key, {key, target, disk, saved, excluded, path:binding?.path || ''});
      return {folders, documents};
    }
    function merge(key, target, disk) {
      const part = mount(key, target, disk);
      workspace.folders.push(...part.folders);
      workspace.documents.push(...part.documents);
      if (singleFolder(key)) {
        if (disk.folderCollapsed) workspace.collapsedFolderIds.push(localId(key,'root'));
      } else workspace.collapsedFolderIds.push(...(disk.collapsedFolderIds || []).map(id => isDevice(key) ? localId(key,id) : id));
      if (key === 'legacy' && pref?.handle) {
        workspace.activeFolderId = localId(key, disk.activeFolderId || disk.folders[0]?.id);
        workspace.activeId = disk.activeId;
        workspace.theme = disk.theme;
      }
    }
    merge('cloud', cloud, cloudState);
    for (const target of serverTargets) {
      if (target.error) {
        failed.set(target.key, {message:'服务器本地目录暂不可用，请刷新后重试。'});
        workspace.folders.push({...target.folder, storage:target.key});
      } else merge(target.key, target, target.workspace);
    }
    // Only logical folder identifiers and names travel with the account.
    const libraries = cloudState.localLibraries || {};
    const deviceFolders = libraries[deviceId] || [];
    for (const entry of remembered) {
      try {
        const target = await local(entry.handle, false, entry.excluded);
        merge(entry.key, target, target.workspace);
      } catch (error) {
        failed.set(entry.key, {entry, message:error instanceof SyntaxError ? '目录索引无法读取，请检查本地文件后重试。' : error.message});
        const cached = deviceFolders.filter(f => f.storage === entry.key && !entry.excluded?.includes(f.id.slice(entry.key.length + 1)));
        workspace.folders.push(...(cached.length ? cached : [{
          id:localId(entry.key, singleFolder(entry.key) ? 'root' : 'default'),
          name:entry.name || entry.handle.name, storage:entry.key
        }]));
      }
    }
    // Browser permissions and the handle database can disappear independently of account data.
    const missing = new Set();
    for (const folder of deviceFolders) {
      if (remembered.some(entry => entry.key === folder.storage || entry.replaces === folder.id)) continue;
      workspace.folders.push(folder);
      missing.add(folder.id);
    }
    const known = new Set(workspace.folders.map(f => f.id));
    const foreign = new Set();
    for (const [device, folders] of Object.entries(libraries)) {
      if (device === deviceId) continue;
      for (const folder of folders) {
        if (known.has(folder.id)) continue;
        workspace.folders.push(folder);
        known.add(folder.id);
        foreign.add(folder.id);
      }
    }
    function catalog(folders) {
      return folders.filter(f => f.storage && isDevice(f.storage) && !foreign.has(f.id))
        .map(({id,name,storage}) => ({id,name,storage}));
    }
    try {
      const selected = JSON.parse(localStorage.getItem(selectionKey));
      if (selected && workspace.folders.some(f => f.id === selected.activeFolderId)) {
        workspace.activeFolderId = selected.activeFolderId;
        workspace.activeId = selected.activeId;
      }
    } catch (_) { /* Selection is optional. */ }

    function libraryIndex(folders) {
      const next = {...libraries};
      if (deviceId) {
        const device = catalog(folders);
        if (device.length) next[deviceId] = device;
        else delete next[deviceId];
      }
      return Object.keys(next).length ? {localLibraries:next} : {};
    }
    async function changeBindings(change) {
      await navigator.locks.request('moye-folder-bindings-' + userId, async () => {
        const current = bindings(await MoyeDirectory.preference(userId));
        await MoyeDirectory.preference(userId, {mounts:await change(current)});
      });
    }
    const canReconnect = folder => !fixed && !!folder && singleFolder(folder.storage) &&
      (missing.has(folder.id) || foreign.has(folder.id));

    async function reconnect(folder, handle) {
      if (!canReconnect(folder)) throw new Error('此目录无法重新关联。');
      await local(handle, true);
      await changeBindings(async current => {
        for (const entry of current) {
          if (entry.key === folder.storage) throw new Error('此目录已在另一个窗口关联，请刷新。');
          if (await handle.isSameEntry(entry.handle)) throw new Error('选择的本机文件夹已关联到「我的文档」中的其他目录。');
        }
        return [...current, {key:folder.storage, handle, name:folder.name}];
      });
    }

    async function attach(handle, name, existingDocs, path) {
      const target = await local(handle, true);
      const key = crypto.randomUUID();
      // A newly bound physical directory appears as the one folder the user named.
      const disk = {...target.workspace, folderDisplayName:name};
      await changeBindings(async current => {
        for (const entry of current) {
          if (await handle.isSameEntry(entry.handle)) throw new Error('此本地目录已在「我的文档」中。');
        }
        // Commit the folder name and stable document IDs before publishing its handle.
        for (const doc of disk.documents) {
          if (existingDocs.some(other => other.id === doc.id) || usedIds.has(doc.id)) {
            const newId = crypto.randomUUID(); target.rekey(doc.id,newId); doc.id = newId;
          }
        }
        await target.save(disk);
        return [...current, {key, handle, path, name}];
      });
      const part = mount(key, target, disk);
      stores.get(key).path = path;
      return part;
    }

    async function boundEntry(entries, store) {
      const entry = entries.find(item => item.key === store.key);
      if (!entry || !await entry.handle.isSameEntry(store.target.handle) ||
          JSON.stringify(entry.excluded || []) !== JSON.stringify(store.excluded)) {
        throw new Error('目录绑定已在其他窗口修改，请刷新后重试。');
      }
      return entry;
    }

    async function knownPath(handle) {
      for (const store of stores.values()) {
        if (!store.path) continue;
        try {
          const parts = await store.target.handle.resolve(handle);
          if (parts) return [store.path, ...parts].join(store.path.startsWith('/') ? '/' : '\\');
        } catch (_) { /* A different binding may no longer have permission. */ }
      }
      return '';
    }

    async function recordPath(key, path) {
      const store = stores.get(key);
      await changeBindings(async current => {
        const entry = await boundEntry(current, store);
        return current.map(item => item === entry ? {...entry, path} : item);
      });
      store.path = path;
    }

    async function relocate(folder, handle, path, name, move, state) {
      const store = stores.get(folder.storage);
      if (fixed || !store || store.key === 'cloud') throw new Error('此目录的存储位置固定。');
      const legacy = store.key === 'legacy';
      const physicalId = folder.id.slice(store.key.length + 1);
      const key = legacy ? crypto.randomUUID() : store.key;
      let warning = '';
      await navigator.locks.request('moye-folder-bindings-' + userId, async () => {
        const current = bindings(await MoyeDirectory.preference(userId));
        const entry = await boundEntry(current, store);
        for (const other of current) {
          if (await handle.isSameEntry(other.handle)) throw new Error(other === entry ? '请选择与原目录不同的位置。' : '新位置已绑定到其他目录。');
        }
        const target = await local(handle, true);
        const disk = {...target.workspace, folderDisplayName:name, documents:[...target.workspace.documents]};
        const shared = legacy && state.folders.some(f => f.storage === store.key && f.id !== folder.id);
        const source = move || shared ? await local(entry.handle, false, store.excluded) : null;
        const moving = move ? source.workspace.documents.filter(d => !legacy || d.folderId === physicalId) : [];
        // Record ownership of newly discovered files before hiding a retained legacy folder.
        if (shared && !move) await source.save(source.workspace);
        const imports = new Map();
        const originals = new Map();
        const targetFiles = new Map();
        for (const doc of disk.documents) {
          const file = await target.fileFor(doc.id);
          if (!file) throw new Error('新目录文件已变化，请重试。');
          targetFiles.set(file.name.normalize().toLowerCase(), file);
        }
        for (const doc of moving) {
          const file = await source.fileFor(doc.id);
          if (!file || await file.text() !== doc.content) throw new Error('原文件已变化，请重试。');
          originals.set(file.name, file);
          const present = targetFiles.get(file.name.normalize().toLowerCase());
          if (present) {
            // A previous interrupted copy can be reused only when its bytes match.
            if (file.name !== present.name || !await MoyeDirectory.sameFileContents(file, present)) {
              throw new Error('新目录有不同内容的同名文件「' + file.name + '」，请先重命名后重试。');
            }
            continue;
          }
          const id = disk.documents.some(item => item.id === doc.id) ? crypto.randomUUID() : doc.id;
          if (!disk.folders.length) disk.folders = [{id:'default',name:'默认目录'}];
          disk.documents.push({...doc, id, folderId:disk.folders[0].id});
          imports.set(id, file);
        }
        await target.save(disk, imports);
        for (const file of originals.values()) {
          const written = await (await handle.getFileHandle(file.name)).getFile();
          if (!await MoyeDirectory.sameFileContents(file,written)) throw new Error('新目录文件校验失败，已保留原文件。');
        }
        const next = current.filter(item => item !== entry);
        if (shared) {
          next.push({...entry, excluded:[...store.excluded, physicalId]});
        }
        next.push({key, handle, path, name, replaces:legacy ? folder.id : entry.replaces});
        await MoyeDirectory.preference(userId,{mounts:next});
        if (moving.length) {
          try {
            const ids = new Set(moving.map(d => d.id));
            await source.save({...source.workspace, documents:source.workspace.documents.filter(d => !ids.has(d.id))}, null, originals);
          } catch (e) { warning = '新目录已保存，部分原文件未能移除。' + e.message; }
        }
      });
      if (state.activeFolderId === folder.id) {
        try { localStorage.setItem(selectionKey, JSON.stringify({activeFolderId:localId(key,'root'), activeId:move ? state.activeId : null})); }
        catch (_) { /* Optional selection history. */ }
      }
      return warning;
    }

    function project(state, key, store) {
      const own = state.folders.filter(f => !foreign.has(f.id) && (f.storage || 'cloud') === key);
      if (singleFolder(key)) {
        // Keep pre-existing on-disk classifications when a directory is bound as one folder.
        const disk = store.disk;
        const folders = disk.folders.length ? disk.folders : [{id:'default',name:'默认目录'}];
        const previous = new Map(disk.documents.map(d => [d.id, d.folderId]));
        const documents = state.documents.filter(d => d.folderId === own[0]?.id)
          .map(d => ({...d, folderId:previous.get(d.id) || folders[0].id}));
        return {...disk, folders, documents, folderDisplayName:own[0]?.name || disk.folderDisplayName,
          folderCollapsed:state.collapsedFolderIds.includes(own[0]?.id)};
      }
      const ids = new Map(own.map(f => [f.id, isDevice(key) ? f.id.slice(key.length + 1) : f.id]));
      const folders = own.map(f => ({id:ids.get(f.id), name:f.name}));
      const documents = state.documents.filter(d => ids.has(d.folderId)).map(d => ({...d, folderId:ids.get(d.folderId)}));
      folders.push(...store.disk.folders.filter(f => store.excluded.includes(f.id)));
      documents.push(...store.disk.documents.filter(d => store.excluded.includes(d.folderId)));
      const focused = ids.has(state.activeFolderId);
      return {version:1, theme:state.theme, folders, documents,
        ...(key === 'cloud' ? libraryIndex(state.folders) : {}),
        activeFolderId:focused ? ids.get(state.activeFolderId) : folders.find(f => f.id === store.disk.activeFolderId)?.id || folders[0]?.id || null,
        activeId:focused ? state.activeId : documents.find(d => d.id === store.disk.activeId)?.id || null,
        collapsedFolderIds:state.collapsedFolderIds.filter(id => ids.has(id)).map(id => ids.get(id))};
    }
    async function checkRead(folder) {
      const store = stores.get(folder?.storage);
      if (!store || !isDevice(store.key) || failed.has(store.key) || foreign.has(folder.id)) return false;
      const handle = store.target.handle;
      try {
        if (await handle.queryPermission({mode:'readwrite'}) !== 'granted') throw new Error('请重新授权读取本地目录。');
        await handle.keys().next();
      } catch (error) {
        failed.set(store.key,{entry:{handle,excluded:store.excluded}, message:error.message});
        return true;
      }
      return false;
    }
    async function write(store, data) {
      const serialized = JSON.stringify(data);
      if (serialized !== store.saved) {
        if (isServer(store.key) && !data.folders.length) await store.target.remove();
        else if (!isDevice(store.key)) await store.target.save(data);
        else await navigator.locks.request('moye-folder-bindings-' + userId, async () => {
          await boundEntry(bindings(await MoyeDirectory.preference(userId)), store);
          try { await store.target.save(data); }
          catch (error) {
            if (await checkRead({storage:store.key})) {
              throw Object.assign(new Error('本地目录读取失败，请重新授权或恢复目录后重试。'),{folderReadFailure:true});
            }
            throw error;
          }
        });
        store.saved = serialized;
        store.disk = data;
      }
    }
    async function save(state) {
      const owners = new Map(state.folders.map(f => [f.id, f.storage || 'cloud']));
      const docOwners = new Map(state.documents.map(d => [d.id, owners.get(d.folderId)]));
      const updates = [];
      for (const [key, store] of stores) {
        const next = project(state, key, store);
        const outgoing = store.disk.documents.filter(d => !store.excluded.includes(d.folderId) && docOwners.has(d.id) && docOwners.get(d.id) !== key);
        updates.push({key, store, next, outgoing});
      }
      // Keep the original of every moved document until all destinations have committed.
      for (const {store, next, outgoing} of updates) {
        if (!outgoing.length) await write(store, next);
        else {
          const folders = next.folders.concat(store.disk.folders.filter(f =>
            outgoing.some(d => d.folderId === f.id) && !next.folders.some(other => other.id === f.id)));
          await write(store, {...next, folders, documents:next.documents.concat(outgoing)});
        }
      }
      for (const {key, store, next, outgoing} of updates) {
        if (outgoing.length) await write(store, next);
        if (isServer(key) && !next.folders.length) stores.delete(key);
        if (isDevice(key) && !state.folders.some(f => f.storage === key) && !(fixed && key === fixedKey)) {
          await changeBindings(async current => {
            const entry = await boundEntry(current, store);
            return current.filter(item => item !== entry);
          });
          stores.delete(key);
        }
      }
      try { localStorage.setItem(selectionKey, JSON.stringify({activeFolderId:state.activeFolderId, activeId:state.activeId})); }
      catch (_) { /* Saving Markdown does not require browser selection history. */ }
    }
    const fixedKey = remembered.find(entry => entry.key === 'legacy')?.key || 'cloud';
    return {workspace, save, checkRead, attach, relocate, recordPath, knownPath, fixed, fixedKey, canReconnect, reconnect,
      catalogChanged:!!deviceId && JSON.stringify(catalog(workspace.folders)) !== JSON.stringify(deviceFolders),
      unavailable:folder => !!folder && (foreign.has(folder.id) || missing.has(folder.id) || failed.has(folder.storage)),
      failure:folder => foreign.has(folder.id) ? '本地目录仅适合当前设备使用，跨设备无法读取' : missing.has(folder.id) ? '当前浏览器没有此目录的授权记录。' : failed.get(folder.storage)?.message,
      canRetry:folder => !isServer(folder.storage) && !foreign.has(folder.id) && failed.has(folder.storage),
      async retry(folder) {
        const {entry} = failed.get(folder.storage);
        await local(entry.handle, true, entry.excluded);
        if (stores.has(folder.storage)) failed.delete(folder.storage);
      },
      isCurrent:(key, handle) => stores.get(key).target.handle.isSameEntry(handle),
      path:key => stores.get(key)?.path || '',
      label:key => stores.get(key || 'cloud')?.target.label || '',
      newFolder:(key, name, id) => ({id:key === 'cloud' ? id : localId(key,id), name, storage:key})};
  }
  return {open};
})();
