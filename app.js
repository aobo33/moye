(function () {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));
  const STORAGE_KEY = 'moye.workspace.v1';
  const DEFAULT_FOLDER_ID = 'default';
  const MAX_FILE_SIZE = 8 * 1024 * 1024;
  const icons = {
    edit: '<path d="M12 20H4V4h10M15 4l5 5M9 15l1-5L18 2l4 4-8 8z"/>',
    code: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16"/>',
    convert: '<path d="M4 7h15m-4-4 4 4-4 4M20 17H5m4-4-4 4 4 4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5"/>',
    download: '<path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4m0 3h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',
    moon: '<path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>',
    folder: '<path d="M3 6h7l2 3h9v11H3zM3 6V4h6l2 2h8v3"/>',
    cloud: '<path d="M6 18a5 5 0 0 1-.6-10A7 7 0 0 1 18.8 9a4.5 4.5 0 0 1-.3 9Z"/>',
    'drive-error': '<path d="m5 4-3 11v4h12M3 14h11M7 17h1m-3-13h12l2 6"/><circle cx="18" cy="16" r="5"/><path d="M18 13.5v3m0 2h.01"/>',
    drive: '<path d="m5 5-3 10v4h20v-4L19 5zM2 14h20m-5 3h2"/>',
    'folder-plus': '<path d="M3 6h7l2 3h9v11H3zM3 6V4h6l2 2h8v3M12 11v6m-3-3h6"/>',
    'folder-move': '<path d="M3 6h7l2 3h9v11H3zM3 6V4h6l2 2h8v3M8 14h8m-3-3 3 3-3 3"/>',
    chevron: '<path d="m9 5 7 7-7 7"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m7-11-3 3 3 3"/>',
    file: '<path d="M13 3H5v18h14V9zM13 3v6h6M8 13h8m-8 4h6"/>',
    export: '<path d="M13 4H4v16h16v-9M12 12l9-9m-7 0h7v7"/>',
    undo: '<path d="M8 5 3 10l5 5m-5-5h11a6 6 0 0 1 0 12" transform="translate(0 -2)"/>',
    redo: '<path d="m16 5 5 5-5 5m5-5H10a6 6 0 0 0 0 12" transform="translate(0 -2)"/>',
    quote: '<path d="M4 6h6v7H5c0 3 2 4 4 5M14 6h6v7h-5c0 3 2 4 4 5"/>',
    list: '<path d="M9 6h12M9 12h12M9 18h12M3 6h.01M3 12h.01M3 18h.01"/>',
    outdent: '<path d="M4 5h16M11 10h9M11 14h9M4 19h16M7 9l-3 3 3 3"/>',
    indent: '<path d="M4 5h16M11 10h9M11 14h9M4 19h16M4 9l3 3-3 3"/>',
    ordered: '<path d="M10 6h11M10 12h11M10 18h11M3 3h1v6M3 9h3M3 14c3-3 4 1 1 3l-1 2h3"/>',
    align: '<path d="M3 5h18M3 10h11M3 15h18M3 20h11"/>',
    timeline: '<path d="M6 2v3m0 5v4m0 5v3M12 7h9m-9 10h7"/><circle cx="6" cy="7" r="2.5"/><circle cx="6" cy="17" r="2.5"/>',
    tabs: '<path d="M3 9V5h7l2 4m1-4h6l2 4M3 9h18v11H3z"/>',
    accordion: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 12h18m-14-5 2 2 2-2m-3 8 2 2-2 2m6-11h3m-3 9h3"/>',
    check: '<rect x="3" y="5" width="14" height="15" rx="2"/><path d="m7 10 4 4L21 4"/>',
    link: '<path d="m10 13 4-4m-6 6-2 2a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m2 1 2-2a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0" transform="translate(2 1) scale(.9)"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 4-6 5 7"/>',
    'table-align': '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18M5.5 12h3M12.5 12h3M19.5 12h3"/>',
    drawio: '<path d="M4 4h6l2 3h8v13H4z"/><path d="m9 16 3-5 3 5zm3-5v-2m-4 8h8"/>',
    table: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
    minus: '<path d="M4 12h16"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
    expand: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
    copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 8V3H3v12h5"/>',
    shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6z"/><path d="m8 12 3 3 5-6"/>',
    arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>'
  };
  function icon(name) {
    return '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + (icons[name] || icons.file) + '</svg>';
  }
  function fillIcons(root = document) {
    root.querySelectorAll('[data-icon]').forEach((el) => { el.innerHTML = icon(el.dataset.icon); });
  }
  fillIcons();

  const alignedTableTemplate = '|列1|列2|列3|\n|:-:|-:|:-|\n|内容|内容|内容|\n|内容|内容|内容|';
  const tabsTemplate = '::: tabs\n:: 标签一\n第一个 tab 的内容\n:: 标签二\n第二个 tab 的内容\n:::';
  const timelineTemplate = '::: timeline 项目进度\n:: [done] 项目启动\n已完成需求确认。\n:: [doing] 功能开发\n正在开发与测试。\n:: [todo] 项目上线\n准备发布与验收。\n:::';
  const accordionTemplate = '+++ 点击展开更多\n内容\n++- 默认展开\n内容\n++ 默认收起\n内容\n+++';
  // 本地生成的 draw.io 示例：可直接预览，点击图片可再次编辑。
  const drawioExample = MoyeDrawio.markdown("<mxGraphModel dx=\"794\" dy=\"589\" grid=\"1\" gridSize=\"10\" guides=\"1\" tooltips=\"1\" connect=\"1\" arrows=\"1\" fold=\"1\" page=\"1\" pageScale=\"1\" pageWidth=\"850\" pageHeight=\"1100\"><root><mxCell id=\"0\"/><mxCell id=\"1\" parent=\"0\"/><mxCell id=\"2\" value=\"想法\" style=\"rounded=1;whiteSpace=wrap;html=1;fillColor=#e1e9dd;strokeColor=#31634f;fontColor=#283b33;fontSize=14;\" vertex=\"1\" parent=\"1\"><mxGeometry x=\"40\" y=\"60\" width=\"120\" height=\"56\" as=\"geometry\"/></mxCell><mxCell id=\"3\" value=\"写作\" style=\"rounded=1;whiteSpace=wrap;html=1;fillColor=#e1e9dd;strokeColor=#31634f;fontColor=#283b33;fontSize=14;\" vertex=\"1\" parent=\"1\"><mxGeometry x=\"230\" y=\"60\" width=\"120\" height=\"56\" as=\"geometry\"/></mxCell><mxCell id=\"4\" value=\"文档\" style=\"rounded=1;whiteSpace=wrap;html=1;fillColor=#e1e9dd;strokeColor=#31634f;fontColor=#283b33;fontSize=14;\" vertex=\"1\" parent=\"1\"><mxGeometry x=\"420\" y=\"60\" width=\"120\" height=\"56\" as=\"geometry\"/></mxCell><mxCell id=\"5\" value=\"\" style=\"edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;strokeColor=#31634f;fontColor=#283b33;endArrow=block;endFill=1;\" edge=\"1\" parent=\"1\" source=\"2\" target=\"3\"><mxGeometry relative=\"1\" as=\"geometry\"/></mxCell><mxCell id=\"6\" value=\"\" style=\"edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;strokeColor=#31634f;fontColor=#283b33;endArrow=block;endFill=1;\" edge=\"1\" parent=\"1\" source=\"3\" target=\"4\"><mxGeometry relative=\"1\" as=\"geometry\"/></mxCell></root></mxGraphModel>", "data:image/png;base64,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", '想法 → 写作 → 文档');
  const drawioGuide = [
    '## draw.io 图形',
    '点击工具栏「分隔线」后面的 draw.io 图标，即可新建流程图、架构图等图形。保存后以图片形式插入文档，点击预览中的图片可以继续编辑；图片数据与原始图形都随文档保存在本机。',
    '',
    '下面是一幅可以直接编辑的示例：',
    '',
    drawioExample,
    '',
    '**语法说明**',
    '',
    '- 使用 draw.io 工具栏按钮插入，无需手写语法',
    '- Markdown 中保存为 `![draw.io](图片数据){data-type=drawio data-xml=...}`',
    '- 编辑器中会折叠图片与 XML 数据，仅显示为「…」，不影响保存与导出',
    '- 下载的 Markdown 与导出的 HTML 均保留完整图形数据'
  ].join('\n');
  const welcome = '# 给想法，一个安静的地方。\n\n欢迎来到 **墨页**，你的本地 Markdown 工作空间。\n\n把注意力留给文字，编辑、预览与格式转换，\n都可以在这里轻松完成。\n\n> 不必等待灵感到来，先写下第一句话。\n\n## 从这里开始\n\n- **自由书写**：左侧编辑，右侧即时看到排版\n- **双向转换**：Markdown 与 HTML，随心切换\n- **安心保存**：浏览器自动存草稿，也可下载到本地\n\n## 让内容，井然有序\n\n用一点简单的语法，表达更清晰的想法。\n\n```javascript\nconst idea = "从一个小小的想法开始";\n\nfunction write(idea) {\n  return `让 ${idea} 成为可能。`;\n}\n```\n\n### 今天的小计划\n\n- [x] 找到一个喜欢的编辑器\n- [ ] 写下新的想法\n- [ ] 把文档分享给朋友\n\n## 一份简单的语法清单\n\n| 想要的格式 | 写法 |\n| --- | --- |\n| 加粗 | `**重点内容**` |\n| 引用 | `> 一段引文` |\n| 链接 | `[链接文字](网址)` |\n\n---\n\n所有编辑和转换均在本机完成。你也可以直接拖入 `.md` 或 `.html` 文件。\n' + '\n## 手风琴效果\n\n' + accordionTemplate + '\n\n## draw.io 图形\n\n' + drawioExample + '\n\n点击预览中的图片，可以直接编辑这幅图。\n';
  const exampleHTML = '<article>\n  <h1>把想法写下来</h1>\n  <p>欢迎使用 <strong>墨页</strong>，让内容自由流动。</p>\n  <blockquote><p>好的文字，从记录开始。</p></blockquote>\n  <h2>今天的计划</h2>\n  <ul>\n    <li><input type="checkbox" checked> 记录灵感</li>\n    <li><input type="checkbox"> 完成第一篇文档</li>\n  </ul>\n  <table>\n    <thead><tr><th>格式</th><th>支持</th></tr></thead>\n    <tbody><tr><td>表格</td><td>是</td></tr></tbody>\n  </table>\n  <pre><code class="language-javascript">console.log("Hello, Markdown!");</code></pre>\n</article>';
  let state;
  let destination = null;
  let writing = null;
  let lastWritten = null;
  let editor;
  let sourceEditor;
  let htmlInput;
  let markdownOutput;
  let currentView = 'editor';
  let outputView = 'preview';
  let htmlResult = '';
  let saveTimer;
  let renderTimer;
  let convertTimer;
  let toastTimer;
  let storageBlocked = false;
  let knownStorageValue = null;
  let dirty = false;
  let conversionDirty = false;
  let syncScroll = true;
  let outlineScrollTop = null;
  let isSwitching = false;
  let importedHTMLName = '';

  function uid() { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2); }
  function newRecord(title, content, folderId = DEFAULT_FOLDER_ID) { return { id: uid(), title, content, folderId, updatedAt: Date.now() }; }
  function activeDoc() { return state.documents.find((doc) => doc.id === state.activeId); }
  function activeFolder() { return state.folders.find((folder) => folder.id === state.activeFolderId); }
  const folderOrder = new Intl.Collator('zh-CN', {numeric:true});
  function sortedFolders() { return [...state.folders].sort((a,b) => folderOrder.compare(a.name,b.name)); }
  function storageKey(folder) { return folder?.storage || (destination ? 'cloud' : 'browser'); }
  const localDeviceNote = '本地目录仅适合当前设备使用，跨设备无法读取';
  function unreadable(folder) { return Boolean(destination?.unavailable(folder)); }
  function folderIcon(folder) {
    if (unreadable(folder)) return 'drive-error';
    const key = storageKey(folder);
    return key === 'cloud' ? 'cloud' : key === 'browser' ? 'folder' : 'drive';
  }
  function storageDescription(key) {
    if (key === 'browser') return '当前浏览器';
    return (key === 'cloud' ? '线上云盘目录 ' : '本地存储目录 ') + destination.label(key);
  }
  function folderDocuments(id) { return state.documents.filter((doc) => doc.folderId === id); }
  function expandFolder(id) { state.collapsedFolderIds = state.collapsedFolderIds.filter((item) => item !== id); }
  function escapeHTML(value) { return String(value).replace(/[&<>"']/g, (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s])); }
  function toast(message, error = false) {
    clearTimeout(toastTimer);
    $('#toast').textContent = message;
    $('#toast').classList.toggle('error', error);
    $('#toast').hidden = false;
    toastTimer = setTimeout(() => { $('#toast').hidden = true; }, error ? 6500 : 2800);
  }
  function loadState(target) {
    try {
      const saved = target ? (target.workspace && JSON.stringify(target.workspace)) : localStorage.getItem(STORAGE_KEY);
      if (!target) knownStorageValue = saved;
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.version !== 1 || !Array.isArray(parsed.documents) || !parsed.documents.every((doc) => typeof doc.id === 'string' && typeof doc.title === 'string' && typeof doc.content === 'string')) throw new Error('Invalid workspace');
        // Extend the existing storage in place so earlier drafts keep their IDs,
        // names, text and order. A missing folder reference goes to the default.
        if (!Object.hasOwn(parsed, 'folders')) parsed.folders = [{ id: DEFAULT_FOLDER_ID, name: '默认目录' }];
        if (!Array.isArray(parsed.folders) || !parsed.folders.every((folder) => typeof folder.id === 'string' && folder.id && typeof folder.name === 'string' && folder.name.trim()) || new Set(parsed.folders.map((folder) => folder.id)).size !== parsed.folders.length) throw new Error('Invalid folders');
        parsed.documents.forEach((doc) => {
          if (!parsed.folders.some((folder) => folder.id === doc.folderId)) {
            if (!parsed.folders.some((folder) => folder.id === DEFAULT_FOLDER_ID)) parsed.folders.unshift({ id: DEFAULT_FOLDER_ID, name: '默认目录' });
            doc.folderId = DEFAULT_FOLDER_ID;
          }
        });
        const selected = parsed.documents.find((doc) => doc.id === parsed.activeId);
        parsed.activeFolderId = selected ? selected.folderId : parsed.folders.some((folder) => folder.id === parsed.activeFolderId) ? parsed.activeFolderId : (parsed.folders[0]?.id || null);
        parsed.activeId = selected?.id || parsed.documents.find((doc) => doc.folderId === parsed.activeFolderId)?.id || null;
        parsed.collapsedFolderIds = Array.isArray(parsed.collapsedFolderIds) ? parsed.collapsedFolderIds.filter((id) => parsed.folders.some((folder) => folder.id === id)) : [];
        return parsed;
      }
    } catch (error) {
      if (target) throw new Error('目录索引无法读取，请检查保存目录。');
      storageBlocked = true;
      setTimeout(() => toast('无法读取浏览器草稿。原有数据未被覆盖，请将编辑内容下载保存。', true), 500);
    }
    if (target) return {version:1, activeId:null, documents:[], theme:'light', folders:[{id:DEFAULT_FOLDER_ID,name:'默认目录'}], activeFolderId:DEFAULT_FOLDER_ID, collapsedFolderIds:[]};
    const doc = newRecord('欢迎使用墨页', welcome);
    return { version: 1, activeId: doc.id, documents: [doc], theme: 'light', folders: [{ id: DEFAULT_FOLDER_ID, name: '默认目录' }], activeFolderId: DEFAULT_FOLDER_ID, collapsedFolderIds: [] };
  }
  function setSaveStatus(text, error = false) {
    $('#save-status').textContent = text;
    $('#save-status').classList.toggle('save-error', error);
  }
  async function flushDirectory() {
    clearTimeout(saveTimer);
    if (writing) return writing;
    const save = async () => {
      while (true) {
        const serialized = JSON.stringify(state);
        if (serialized === lastWritten) break;
        dirty = true;
        setSaveStatus('正在保存…');
        await destination.save(JSON.parse(serialized));
        lastWritten = serialized;
      }
      dirty = false;
      if (unreadable(activeFolder())) setSaveStatus('本地目录读取失败', true);
      else setSaveStatus(storageKey(activeFolder()) === 'cloud' ? '已保存到线上云盘' : '已保存到本地目录');
      $('#retry-save').hidden = !unreadable(activeFolder());
    };
    writing = save().catch(error => {
      if (error.folderReadFailure) updateDocumentList();
      dirty = true;
      setSaveStatus(error.message, true);
      $('#retry-save').hidden = false;
      if (!activeDoc()) toast(error.message, true);
      throw error;
    }).finally(() => { writing = null; });
    return writing;
  }
  function persist() {
    clearTimeout(saveTimer);
    if (destination) {
      flushDirectory().catch(() => {});
      return !dirty;
    }
    try {
      if (storageBlocked) throw new Error('Storage unavailable');
      if (localStorage.getItem(STORAGE_KEY) !== knownStorageValue) {
        storageBlocked = true;
        toast('另一窗口已更新草稿。为保留两边的内容，当前窗口暂停自动保存，请先下载文档再刷新。', true);
        throw new Error('Workspace changed in another window');
      }
      const serialized = JSON.stringify(state);
      localStorage.setItem(STORAGE_KEY, serialized);
      knownStorageValue = serialized;
      dirty = false;
      setSaveStatus('已自动保存到浏览器');
      return true;
    } catch (error) {
      dirty = true;
      setSaveStatus('浏览器保存失败，请下载文件', true);
      return false;
    }
  }
  function scheduleSave() {
    dirty = true;
    setSaveStatus('正在保存…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persist, 650);
  }
  function updateDocumentList() {
    const list = $('#document-list');
    list.replaceChildren();
    sortedFolders().forEach((folder) => {
      const section = document.createElement('section');
      section.className = 'folder-section';
      section.dataset.folderId = folder.id;
      const failed = unreadable(folder);
      section.classList.toggle('folder-unreadable', failed);
      const header = document.createElement('div');
      header.className = 'folder-row' + (folder.id === state.activeFolderId ? ' selected' : '');
      const collapsed = state.collapsedFolderIds.includes(folder.id);
      const open = document.createElement('button');
      open.className = 'folder-open';
      open.setAttribute('aria-label', '打开目录：' + folder.name);
      open.setAttribute('aria-expanded', String(!collapsed));
      const description = failed ? '本地目录读取失败' : storageDescription(storageKey(folder));
      open.setAttribute('aria-description', description);
      open.title = folder.name + ' · ' + description;
      open.innerHTML = icon('chevron') + icon(folderIcon(folder)) + '<span class="folder-name"></span><span class="folder-count"></span>';
      open.querySelector('.folder-name').textContent = folder.name;
      const documents = folderDocuments(folder.id);
      open.querySelector('.folder-count').textContent = failed ? '' : documents.length;
      open.addEventListener('click', () => {
        checkFolderRead(folder);
        if (folder.id === state.activeFolderId) {
          if (collapsed) expandFolder(folder.id);
          else state.collapsedFolderIds.push(folder.id);
          updateDocumentList(); persist();
        } else selectFolder(folder.id);
      });
      const rename = document.createElement('button');
      rename.className = 'folder-action icon-button';
      rename.setAttribute('aria-label', '修改目录：' + folder.name);
      rename.title = '修改目录'; rename.innerHTML = icon('edit');
      rename.addEventListener('click', () => showFolderForm(folder.id));
      const remove = document.createElement('button');
      remove.className = 'folder-action folder-delete icon-button';
      remove.setAttribute('aria-label', '删除目录：' + folder.name);
      remove.title = '删除目录'; remove.innerHTML = icon('trash');
      remove.addEventListener('click', () => confirmDeleteFolder(folder.id));
      rename.disabled = remove.disabled = failed;
      header.append(open, rename, remove);
      const children = document.createElement('div');
      children.className = 'folder-documents'; children.hidden = collapsed;
      documents.forEach((doc) => children.append(documentRow(doc)));
      if (!documents.length) { const empty = document.createElement('p'); empty.className = 'folder-empty-note'; empty.textContent = failed ? '读取失败' : '暂无文档'; children.append(empty); }
      section.append(header, children); list.append(section);
    });
    if (!state.folders.length) {
      const empty = document.createElement('p'); empty.className = 'folder-empty-note'; empty.textContent = '还没有目录，点击上方新增目录。'; list.append(empty);
    }
    updateDocumentLocation();
  }
  function documentRow(doc) {
      const row = document.createElement('div');
      row.className = 'document-row' + (doc.id === state.activeId ? ' current' : '');
      row.dataset.documentId = doc.id;
      const open = document.createElement('button');
      open.className = 'document-open';
      open.title = doc.title + '.md';
      if (doc.id === state.activeId) open.setAttribute('aria-current', 'page');
      open.innerHTML = icon('file') + '<span class="document-name"></span>';
      open.querySelector('span').textContent = doc.title;
      open.addEventListener('click', () => selectDocument(doc.id));
      const move = document.createElement('button');
      move.className = 'document-move icon-button';
      move.title = '移至其它目录';
      move.setAttribute('aria-label', '移动文档：' + doc.title);
      move.innerHTML = icon('folder-move');
      move.addEventListener('click', () => showMoveDocument(doc.id));
      const remove = document.createElement('button');
      remove.className = 'document-delete icon-button';
      remove.title = '删除文档';
      remove.setAttribute('aria-label', '删除文档：' + doc.title);
      remove.innerHTML = icon('trash');
      remove.addEventListener('click', () => confirmDelete(doc.id));
      row.append(open, move, remove);
      return row;
  }
  function updateDocumentLocation() {
    const doc = activeDoc();
    const folder = state.folders.find((item) => item.id === (doc ? doc.folderId : state.activeFolderId));
    const failed = unreadable(folder);
    for (const id of ['#new-document','#sidebar-new','#empty-new-document','#open-file']) $(id).disabled = failed;
    $('#retry-local-folder').hidden = !failed || !destination.canRetry(folder);
    $('#retry-save').textContent = failed ? '重新读取目录' : '重试保存';
    if (doc && failed) $('#retry-save').hidden = false;
    $('.empty-folder-icon').innerHTML = icon(failed ? 'drive-error' : 'folder');
    if (markdownOutput) updateConverterActions();
    $('#storage-footnote').textContent = failed ? '本地目录读取失败' : folder ? '自动保存至' + storageDescription(storageKey(folder)) : '新增目录时可查看存储位置';
    $('#document-folder').textContent = folder ? folder.name : '';
    $('#document-folder').title = folder ? '所在目录：' + folder.name : '';
    $('#editor-view').classList.toggle('no-document', !doc);
    $('#empty-folder-title').textContent = failed ? '本地目录读取失败' : folder ? '这个目录还没有文档' : '从一个目录开始';
    $('#empty-folder-description').textContent = failed ? folder.name + ' · ' + destination.failure(folder) : folder ? '在「' + folder.name + '」中新建文档，或将其它文档移入此目录。' : '点击左侧「新增目录」，开始整理你的文字。';
  }
  async function checkFolderRead(folder) {
    const library = destination;
    if (library && await library.checkRead(folder) && destination === library) {
      updateDocumentList();
      if (unreadable(activeFolder())) setSaveStatus('本地目录读取失败',true);
    }
  }
  function selectFolder(id) {
    if (!state.folders.some((folder) => folder.id === id)) return;
    state.activeFolderId = id;
    expandFolder(id);
    const doc = folderDocuments(id)[0];
    if (doc) selectDocument(doc.id);
    else showEmptyFolder(id);
  }
  function showEmptyFolder(id) {
    clearTimeout(renderTimer);
    state.activeFolderId = id;
    state.activeId = null;
    isSwitching = true; editor.cm.setValue(''); editor.cm.clearHistory(); isSwitching = false;
    $('#document-title').value = '';
    setView('editor');
    updateDocumentList(); renderMarkdown(); persist();
    document.title = (activeFolder()?.name || '我的文档') + ' · 墨页';
  }
  function selectDocument(id) {
    const doc = state.documents.find((item) => item.id === id);
    if (!doc) return;
    clearTimeout(renderTimer);
    state.activeId = id;
    state.activeFolderId = doc.folderId;
    expandFolder(doc.folderId);
    isSwitching = true;
    editor.cm.setValue(doc.content);
    editor.cm.clearHistory();
    editor.cm.setCursor(0, 0);
    $('#document-title').value = doc.title;
    isSwitching = false;
    setView('editor');
    updateDocumentList();
    renderMarkdown();
    persist();
    document.title = doc.title + ' · 墨页';
    setLibraryOpen(false);
  }
  function createDocument(content = '', title) {
    if (!title) {
      let n = 1;
      title = '未命名文档';
      while (state.documents.some((doc) => doc.title === title)) title = '未命名文档 ' + (++n);
    }
    if (!activeFolder()) {
      if (!state.folders.length) {
        if (destination?.fixed && !destination.label(destination.fixedKey)) return toast('请重新打开并授权原本地目录。', true);
        state.folders.push(destination ? destination.newFolder(destination.fixed ? destination.fixedKey : 'cloud','默认目录', DEFAULT_FOLDER_ID) :
          {id:DEFAULT_FOLDER_ID, name:'默认目录', storage:'browser'});
      }
      state.activeFolderId = state.folders[0].id;
    }
    if (unreadable(activeFolder())) { toast('本地目录读取失败，无法添加文档。',true); return; }
    const doc = newRecord(title, content, state.activeFolderId);
    state.documents.unshift(doc);
    selectDocument(doc.id);
    editor.cm.focus();
    return doc;
  }
  function renameDocument() {
    if (!activeDoc()) return;
    const title = $('#document-title').value.trim().replace(/\.(md|markdown)$/i, '') || '未命名文档';
    $('#document-title').value = title;
    activeDoc().title = title;
    activeDoc().updatedAt = Date.now();
    document.title = title + ' · 墨页';
    // A blur caused by clicking a folder must not replace that button before
    // its click is delivered. Renaming only changes the existing row's labels.
    const row = $$('.document-row').find((item) => item.dataset.documentId === state.activeId);
    if (row) {
      row.querySelector('.document-name').textContent = title;
      row.querySelector('.document-open').title = title + '.md';
      row.querySelector('.document-move').setAttribute('aria-label', '移动文档：' + title);
      row.querySelector('.document-delete').setAttribute('aria-label', '删除文档：' + title);
    }
    scheduleSave();
  }

  function foldImageData(cm, changes) {
    const first = changes?.length === 1 ? changes[0].from.line : cm.firstLine();
    const last = changes?.length === 1 ? first + changes[0].text.length - 1 : cm.lastLine();
    const image = /!\[(?:\\.|[^\[\]\\])*\]\([ \t]*<?data:image\/[\w.+-]+;base64,([A-Za-z0-9+/]+=*)(?=>?[ \t]*(?:\)|["'(]))/gi;
    // draw.io 图片整体折叠：图片数据、属性名与 XML 都收进一个占位符，只保留替代文字。
    const diagram = /(!\[(?:\\.|[^\[\]\\])*\]\()[ \t]*<?data:image\/png;base64,[A-Za-z0-9+/]+=*>?[ \t]*(\)\{data-type=drawio data-xml=[^}\s]+\})/g;
    cm.operation(() => {
      const previous = cm.findMarks({line:first, ch:0}, {line:last, ch:cm.getLine(last).length},
        marker => marker.replacedWith?.classList.contains('image-data-fold'));
      for (const marker of previous) marker.clear();
      for (let line = first; line <= last; line++) {
        const source = cm.getLine(line);
        if (!source.includes('![')) continue;
        const folded = [];
        const fold = (from, to, className, label) => {
          const placeholder = document.createElement('span');
          placeholder.className = className;
          placeholder.textContent = '…';
          placeholder.title = label;
          placeholder.setAttribute('aria-label', label);
          cm.markText({line, ch:from}, {line, ch:to}, {replacedWith:placeholder});
          folded.push([from, to]);
        };
        for (const match of source.matchAll(diagram)) {
          const start = match.index + match[1].length;
          const end = match.index + match[0].length;
          fold(start, end, 'image-data-fold drawio-data-fold', '已折叠的 draw.io 图表数据');
        }
        for (const match of source.matchAll(image)) {
          const end = match.index + match[0].length;
          const start = end - match[1].length;
          if (folded.some(([from, to]) => start >= from && end <= to)) continue;
          fold(start, end, 'image-data-fold', '已折叠的图片数据');
        }
      }
    });
  }

  // Editor.md 1.5 bundles an obsolete parser API. Keep its editing engine,
  // but synchronize text only; all rendering goes through current Marked + DOMPurify.
  // Disable its preview key maps so no alternate unsanitized rendering path exists.
  function makeEditor() {
    editormd.fn.save = function () { this.cm.save(); return this; };
    editormd.fn.registerKeyMaps = function () { return this; };
    editor = editormd('markdown-editor', {
      width: '100%', height: '100%', path: 'vendor/editormd/lib/',
      autoLoadModules: false, toolbar: false, watch: false, syncScrolling: false,
      autoFocus: false, markdown: activeDoc()?.content || '', htmlDecode: false,
      searchReplace: false, codeFold: false, fontSize: '12px', tabSize: 2,
      indentUnit: 2, indentWithTabs: false, matchWordHighlight: false,
      placeholder: '从这里，写下你的第一个想法…'
    });
    editor.cm.getInputField().setAttribute('aria-label', 'Markdown 编辑区');
    editor.cm.on('changes', foldImageData);
    foldImageData(editor.cm);
    // Capture before CodeMirror's legacy textarea paste handler discards HTML.
    editor.cm.getWrapperElement().addEventListener('paste', pasteTable, true);
    editor.cm.on('change', () => {
      if (isSwitching || !activeDoc()) return;
      activeDoc().content = editor.cm.getValue();
      activeDoc().updatedAt = Date.now();
      scheduleSave();
      clearTimeout(renderTimer);
      renderTimer = setTimeout(renderMarkdown, 150);
    });
    editor.cm.on('cursorActivity', () => {
      const cursor = editor.cm.getCursor();
      $('#cursor-position').textContent = '行 ' + (cursor.line + 1) + '，列 ' + (cursor.ch + 1);
    });
    editor.cm.on('scroll', syncPreview);
    const keys = {
      'Cmd-B': () => format('bold'), 'Ctrl-B': () => format('bold'),
      'Cmd-I': () => format('italic'), 'Ctrl-I': () => format('italic'),
      'Cmd-K': () => format('link'), 'Ctrl-K': () => format('link'),
      'Cmd-F': 'find', 'Ctrl-F': 'find',
      'Shift-Cmd-F': 'replace', 'Shift-Ctrl-F': 'replace',
      'Cmd-S': saveMarkdown, 'Ctrl-S': saveMarkdown,
      Enter: continueList,
      Tab: cm => MoyeListEditing.tab(cm),
      Backspace: cm => MoyeListEditing.deleteKey(cm),
      Delete: cm => MoyeListEditing.deleteKey(cm)
    };
    editor.cm.setOption('extraKeys', keys);
    bindContextToolbar(editor.cm);
    sourceEditor = CodeMirror.fromTextArea($('#html-output textarea'), { mode: 'htmlmixed', lineNumbers: true, lineWrapping: true, readOnly: true, viewportMargin: 20 });
    sourceEditor.getInputField().setAttribute('aria-label', 'HTML 转换结果');
    htmlInput = CodeMirror.fromTextArea($('#html-input textarea'), { mode: 'htmlmixed', lineNumbers: true, lineWrapping: true, tabSize: 2 });
    markdownOutput = CodeMirror.fromTextArea($('#converted-markdown textarea'), { mode: 'gfm', lineNumbers: true, lineWrapping: true, readOnly: true });
    htmlInput.getInputField().setAttribute('aria-label', '待转换的 HTML');
    markdownOutput.getInputField().setAttribute('aria-label', '转换后的 Markdown');
    htmlInput.on('change', () => {
      conversionDirty = Boolean(htmlInput.getValue().trim());
      $('#conversion-status').textContent = '正在转换…';
      clearTimeout(convertTimer);
      convertTimer = setTimeout(convertHTML, 180);
    });
    new ResizeObserver(() => refreshEditors()).observe($('#workspace'));
  }
  function continueList(cm) {
    if (cm.getOption('readOnly')) return CodeMirror.Pass;
    const cursor = cm.getCursor();
    const line = cm.getLine(cursor.line);
    if (cm.somethingSelected() || cm.listSelections().length !== 1 || !MoyeListMarkers.hasMarker(line)) {
      return cm.execCommand('newlineAndIndent');
    }
    const item = MoyeListEditing.itemAt(cm, cursor.line);
    if (!item || cursor.ch < item.length) return cm.execCommand('newlineAndIndent');
    const body = line.slice(item.length);
    const task = /^\[[ xX]\](?:[ \t]+|$)/.exec(body);
    if (!(task ? body.slice(task[0].length) : body).trim()) {
      cm.replaceRange('', {line:cursor.line, ch:0}, {line:cursor.line, ch:line.length}, '+input');
      return;
    }
    cm.operation(() => {
      cm.replaceSelection('\n' + item.indent + MoyeListMarkers.next(item) + item.space + (task ? '[ ] ' : ''), 'end', '+input');
      if (item.ordered) MoyeListEditing.numberFollowingSiblings(cm, cursor.line + 1);
    });
  }

  function bindContextToolbar(cm) {
    const pane = $('.markdown-pane');
    const bar = $('#context-toolbar');
    const wrapper = cm.getWrapperElement();
    const symbols = {bold:'<b>B</b>', italic:'<i>I</i>', underline:'<u>U</u>',
      strike:'<s>S</s>', sup:'x<sup>2</sup>', sub:'x<sub>2</sub>'};
    const groups = {
      blank: [['heading','标题'], ['list','无序列表'], ['ordered','有序列表'], ['table','表格'], ['quote','引用'], ['link','超链接']],
      selection: [['bold','加粗'], ['italic','斜体'], ['underline','下划线'], ['strike','删除线'],
        ['sup','上标'], ['sub','下标'], ['quote','引用'], ['link','超链接']]
    };
    for (const [mode, actions] of Object.entries(groups)) {
      const group = document.createElement('div');
      group.dataset.mode = mode;
      for (const [action, label] of actions) {
        if (action === 'heading') {
          const picker = $('#heading-level').parentElement.cloneNode(true);
          const select = picker.querySelector('select');
          select.removeAttribute('id');
          select.setAttribute('aria-label', '标题');
          select.addEventListener('change', () => {
            format('heading', Number(select.value));
            select.value = '';
            hide();
          });
          group.append(picker);
        } else {
          const button = document.createElement('button');
          button.type = 'button';
          button.title = label;
          button.setAttribute('aria-label', label);
          button.innerHTML = symbols[action] || icon(action);
          button.addEventListener('mousedown', event => event.preventDefault());
          button.addEventListener('click', () => {
            format(action);
            hide();
          });
          group.append(button);
        }
      }
      bar.append(group);
    }
    function hide() { bar.hidden = true; }
    function show(mode) {
      if (!activeDoc() || !cm.hasFocus() || cm.getOption('readOnly') || cm.listSelections().length !== 1) return hide();
      const pos = cm.getCursor('head');
      const cursor = cm.cursorCoords(pos, 'window');
      const bounds = pane.getBoundingClientRect();
      if (cursor.bottom <= bounds.top || cursor.top >= bounds.bottom) return hide();
      for (const group of bar.children) group.hidden = group.dataset.mode !== mode;
      bar.hidden = false;
      const left = cursor.left - bounds.left + (mode === 'blank' ? 16 : 0);
      const top = cursor.top - bounds.top;
      const above = top - bar.offsetHeight - 5;
      const below = cursor.bottom - bounds.top + 5;
      const preferredTop = mode === 'blank' ? top : above >= 0 ? above : below;
      bar.style.left = Math.max(0, Math.min(left, pane.clientWidth - bar.offsetWidth)) + 'px';
      bar.style.top = Math.max(0, Math.min(preferredTop, pane.clientHeight - bar.offsetHeight)) + 'px';
    }
    cm.on('cursorActivity', () => cm.somethingSelected() ? show('selection') : hide());
    wrapper.addEventListener('click', event => {
      if (event.target.closest('.CodeMirror-gutters, .CodeMirror-dialog')) return hide();
      if (cm.somethingSelected()) show('selection');
      else if (!cm.getLine(cm.getCursor().line).trim()) show('blank');
    });
    cm.on('changes', hide);
    cm.on('scroll', hide);
    cm.on('blur', () => requestAnimationFrame(() => {
      if (!cm.hasFocus() && !bar.contains(document.activeElement)) hide();
    }));
    wrapper.addEventListener('keydown', hide, true);
    wrapper.addEventListener('compositionstart', hide);
    document.addEventListener('pointerdown', event => { if (!bar.contains(event.target)) hide(); });
    window.addEventListener('resize', hide);
  }

  function refreshEditors() {
    requestAnimationFrame(() => {
      if (currentView === 'html-markdown') {
        htmlInput.refresh(); markdownOutput.refresh();
      } else {
        editor.resize(); editor.cm.refresh();
        if (outputView === 'source') sourceEditor.refresh();
      }
    });
  }
  function safeFragment(rawHTML) {
    const fragment = DOMPurify.sanitize(rawHTML, {
      USE_PROFILES: { html: true }, RETURN_DOM_FRAGMENT: true, SANITIZE_NAMED_PROPS: true,
      FORBID_TAGS: ['style', 'form', 'iframe', 'object', 'embed', 'audio', 'video', 'source', 'link', 'meta', 'button', 'textarea', 'select'],
      FORBID_ATTR: ['style', 'srcset', 'autofocus', 'contenteditable', 'name'],
      ADD_ATTR: ['align', 'data-list-style', 'data-type', 'data-xml'],
    });
    fragment.querySelectorAll('input').forEach((el) => {
      if (el.type !== 'checkbox') el.remove();
      else { el.disabled = true; el.removeAttribute('id'); }
    });
    fragment.querySelectorAll('img').forEach((img) => {
      const src = img.getAttribute('src') || '';
      if (/^data:/i.test(src) && !/^data:image\/(png|jpeg|gif|webp);base64,/i.test(src)) img.removeAttribute('src');
      // Only a valid, encoded mxGraphModel may travel with a draw.io image.
      if (img.dataset.type === 'drawio' && (img.dataset.xml === undefined || !MoyeDrawio.decodeXML(img.dataset.xml))) {
        img.removeAttribute('data-type');
        img.removeAttribute('data-xml');
      }
    });
    fragment.querySelectorAll('a').forEach((a) => {
      const href = a.getAttribute('href') || '';
      if (href && !href.startsWith('#')) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer'); }
    });
    return fragment;
  }
  function htmlFromFragment(fragment) {
    const container = document.createElement('template');
    container.content.append(fragment.cloneNode(true));
    return container.innerHTML;
  }
  const approvedImageUrls = new WeakMap();
  function displayPreview(preview, fragment, documentId = 'guide') {
    if (preview.dataset.documentId !== documentId || !approvedImageUrls.has(preview)) approvedImageUrls.set(preview, new Set());
    const approved = approvedImageUrls.get(preview);
    if (preview.dataset.documentId === documentId) {
      const oldGroups = preview.querySelectorAll('.moye-tabs');
      fragment.querySelectorAll('.moye-tabs').forEach((group, index) => {
        const previous = oldGroups[index]?.querySelectorAll(':scope > .moye-tab-label');
        const labels = Array.from(group.querySelectorAll(':scope > .moye-tab-label'));
        if (previous?.length !== labels.length || !labels.every((label, i) => label.textContent === previous[i].textContent)) return;
        const selected = Array.from(previous).findIndex(label => label.querySelector('input[type="radio"]')?.checked);
        const radio = labels[selected]?.querySelector('input[type="radio"]');
        if (radio) radio.checked = true;
      });
    }
    preview.dataset.documentId = documentId;
    fragment.querySelectorAll('img').forEach((img) => {
      if (preview.id === 'markdown-preview') {
        img.tabIndex = 0;
        const isDrawio = img.dataset.type === 'drawio';
        img.classList.toggle('drawio-image', isDrawio);
        img.title = isDrawio ? '点击编辑 draw.io 图表；按住 Ctrl / ⌘ 点击可调整图片排版' : (img.title || '点击调整图片大小与排版');
      }
      const src = img.getAttribute('src') || '';
      if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(src)) return;
      if (approved.has(src)) { img.referrerPolicy = 'no-referrer'; return; }
      const placeholder = document.createElement('div');
      placeholder.className = 'external-image';
      const label = document.createElement('span');
      label.textContent = img.alt || '外部图片';
      placeholder.append(label);
      if (/^https?:\/\//i.test(src)) {
        const load = document.createElement('button');
        load.textContent = '加载外部图片';
        load.title = '将请求图片所在网站：' + src;
        load.addEventListener('click', () => { approved.add(src); img.referrerPolicy = 'no-referrer'; placeholder.replaceWith(img); });
        placeholder.append(load);
      } else {
        const hint = document.createElement('span');
        hint.textContent = '请通过工具栏导入本地图片';
        placeholder.append(hint);
      }
      img.replaceWith(placeholder);
    });
    const previousScroll = preview.scrollTop;
    preview.replaceChildren(fragment);
    preview.scrollTop = previousScroll;
    preview.querySelectorAll('pre code').forEach((block) => {
      const language = (block.className.match(/language-([\w+-]+)/) || [])[1];
      const mode = { js: 'javascript', javascript: 'javascript', ts: 'text/typescript', typescript: 'text/typescript', json: 'application/json', html: 'htmlmixed', css: 'css', python: 'python', bash: 'shell', sh: 'shell', sql: 'sql' }[language];
      if (mode && CodeMirror.runMode) CodeMirror.runMode(block.textContent, mode, block);
    });
  }
  function* blockLines(source, start) {
    let cursor = start;
    let fence = '';
    while (cursor < source.length) {
      const newline = source.indexOf('\n', cursor);
      const end = newline < 0 ? source.length : newline;
      const line = source.slice(cursor, end);
      const next = newline < 0 ? end : end + 1;
      const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (fence) {
        if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
      } else if (marker && !(marker[1][0] === '`' && marker[2].includes('`'))) {
        fence = marker[1];
      } else {
        yield {line, cursor, next};
      }
      cursor = next;
    }
  }

  const alignmentNames = {left:'left', l:'left', center:'center', c:'center', right:'right', r:'right', justify:'justify', j:'justify'};
  const colonBlock = /^ {0,3}:::[ \t]*(?:(tabs|t)(?:[ \t]+(left|center|right|justify|l|c|r|j))?|(timeline)(?:[ \t]+([^\n]*?))?|(left|center|right|justify|l|c|r|j))[ \t]*(?=\n|$)/;
  const timelineStates = {
    done:['已完成','x','✓'], doing:['进行中','~','…'], todo:['待办','',' '],
    milestone:['里程碑','*','★'], error:['异常','!','×']
  };

  function timelineNode(lexer, title, body) {
    let state = 'todo';
    const marker = /^\[([^\]]*)\][ \t]*/.exec(title);
    if (marker) {
      const found = Object.keys(timelineStates).find(key => marker[1] === key || timelineStates[key].slice(1).includes(marker[1]));
      if (found) { state = found; title = title.slice(marker[0].length); }
    }
    const date = /^(\d{4}(?:[-/.]\d{1,2}){0,2})(?:\s+|$)/.exec(title);
    return {state, date:date?.[1] || '', title:lexer.inlineTokens(date ? title.slice(date[0].length) : title), tokens:lexer.blockTokens(body, [])};
  }

  let nestedListDepth = 0;
  marked.use({extensions: [{
    name: 'moyeDrawio',
    level: 'inline',
    start(source) { return source.indexOf('!['); },
    tokenizer(source) {
      const match = /^!\[((?:\\.|[^\[\]\\])*)\]\([ \t]*<?(data:image\/png;base64,[A-Za-z0-9+/]+=*)>?[ \t]*\)\{data-type=drawio data-xml=([^}\s]+)\}/.exec(source);
      if (!match || !MoyeDrawio.decodeXML(match[3])) return;
      return {type:'moyeDrawio', raw:match[0], alt:match[1], href:match[2], xml:match[3]};
    },
    renderer(token) {
      return '<img src="' + token.href + '" alt="' + escapeHTML(token.alt) + '" data-type="drawio" data-xml="' +
        escapeHTML(token.xml) + '" ' + MoyeImages.trackDrawio(token.raw) + '>';
    }
  }, {
    name: 'moyeAccordion',
    level: 'block',
    start(source) {
      const match = /\n(?= {0,3}\+\+\+-?[ \t]+\S)/.exec(source);
      return match ? match.index + 1 : undefined;
    },
    tokenizer(source) {
      const opening = /^ {0,3}\+\+\+(-?)[ \t]+([^\n]+)\n/.exec(source);
      if (!opening || !opening[2].trim()) return;
      const sections = [];
      let title = opening[2].trim(), open = Boolean(opening[1]);
      let bodyStart = opening[0].length;
      for (const {line, cursor, next} of blockLines(source, bodyStart)) {
        const closing = /^ {0,3}\+\+\+[ \t]*$/.test(line);
        const section = /^ {0,3}\+\+(-?)[ \t]+(.+?)\s*$/.exec(line);
        if (closing || section) {
          sections.push({title, open, body: source.slice(bodyStart, cursor)});
          if (closing) {
            return {type: 'moyeAccordion', raw: source.slice(0, next),
              sections: sections.map(item => ({
                title: item.title, open: item.open, tokens: this.lexer.blockTokens(item.body, [])
              }))};
          }
          title = section[2].trim();
          open = Boolean(section[1]);
          bodyStart = next;
        } else if (/^ {0,3}\+\+\+-?[ \t]+\S/.test(line)) return;
      }
    },
    renderer(token) {
      const items = token.sections.map(section =>
        '<details' + (section.open ? ' open' : '') + '><summary>' + escapeHTML(section.title) +
        '</summary><div class="accordion-body">' + this.parser.parse(section.tokens) + '</div></details>');
      return '<div class="moye-accordion">' + items.join('') + '</div>\n';
    }
  }, {
    name: 'moyeColonBlock',
    level: 'block',
    start(source) {
      const match = /\n(?= {0,3}:::[ \t]*(?:timeline|tabs|left|center|right|justify|[tlcrj])\b)/.exec(source);
      return match ? match.index + 1 : undefined;
    },
    tokenizer(source) {
      const opening = colonBlock.exec(source);
      if (!opening) return;
      const kind = opening[3] ? 'timeline' : opening[5] ? 'align' : 'tabs';
      const alignment = alignmentNames[opening[2] || opening[5]];
      const sections = [];
      let depth = 0, bodyStart = opening[0].length + 1, title = null;
      for (const {line, cursor, next} of blockLines(source, bodyStart)) {
        const closes = /^ {0,3}:::[ \t]*$/.test(line);
        if (colonBlock.test(line)) { depth++; continue; }
        if (depth) { if (closes) depth--; continue; }
        const label = kind === 'align' ? null : /^ {0,3}::(?:[ \t]+(.*?))?[ \t]*$/.exec(line);
        if (!closes && !label) continue;
        let body = source.slice(bodyStart, cursor);
        if (kind === 'align') {
          return {type:'moyeColonBlock', kind, alignment, raw:source.slice(0,next), tokens:this.lexer.blockTokens(body, [])};
        }
        if (title !== null) {
          if (!title) {
            const header = /^\s*([^\n]+)(?:\n|$)/.exec(body);
            if (!header || !header[1].trim()) return;
            title = header[1].trim(); body = body.slice(header[0].length);
          }
          sections.push({title, body});
        } else if (body.trim() || closes) return;
        if (closes) {
          const panels = sections.map(section => kind === 'timeline'
            ? timelineNode(this.lexer, section.title, section.body)
            : {title:section.title, tokens:this.lexer.blockTokens(section.body, [])});
          return {type:'moyeColonBlock', kind, alignment, title:opening[4] || '', raw:source.slice(0,next), panels};
        }
        title = (label[1] || '').trim();
        bodyStart = next;
      }
    },
    renderer(token) {
      if (token.kind === 'align') return '<div class="moye-align-' + token.alignment + '">' + this.parser.parse(token.tokens) + '</div>\n';
      if (token.kind === 'timeline') {
        const items = token.panels.map(node => '<li class="timeline-node state-' + node.state + '"><small>' +
          timelineStates[node.state][0] + (node.date ? ' · ' + node.date : '') + '</small><div class="timeline-title">' +
          this.parser.parseInline(node.title) + '</div>' + this.parser.parse(node.tokens) + '</li>');
        return '<section class="moye-timeline">' + (token.title ? '<strong>' + escapeHTML(token.title) + '</strong>' : '') +
          '<ol>' + items.join('') + '</ol></section>\n';
      }
      const panels = token.panels.map(panel => '<section class="moye-tab-panel" data-tab-title="' +
        escapeHTML(panel.title) + '">' + this.parser.parse(panel.tokens) + '</section>');
      return '<div class="moye-tabs' + (token.alignment ? ' panel-' + token.alignment : '') + '">' + panels.join('') + '</div>\n';
    }
  }, {
    name: 'moyeIndentedText',
    level: 'block',
    start(source) {
      const offset = source.indexOf('\n\u3000');
      return offset < 0 ? undefined : offset + 1;
    },
    tokenizer(source) {
      const line = /^(\u3000+)([^\n]*)(?:\n|$)/.exec(source);
      if (!line || MoyeListMarkers.read(source, null, nestedListDepth + line[1].length)) return;
      return {type:'moyeIndentedText', raw:line[0], depth:line[1].length, tokens:this.lexer.inlineTokens(line[2])};
    },
    renderer(token) {
      return '<p data-moye-indent="' + token.depth + '">' + this.parser.parseInline(token.tokens) + '</p>\n';
    }
  }, {
    name: 'moyeList',
    level: 'block',
    start(source) {
      const match = /\n(?=[ \u3000]{0,3}(?:[-*+]|\d{1,9}[.)]|[IVXLCDMivxlcdm]+\.|[a-zA-Z]\.|[零一二三四五六七八九十百千万]+\.)[ \t]+\S)/.exec(source);
      return match ? match.index + 1 : undefined;
    },
    tokenizer(source) {
      const prefix = /^[ \t\u3000]*/.exec(source)[0];
      if (/^ {4}|^\t/.test(prefix)) return;
      const extra = prefix.split('\u3000').length - 1 || (!nestedListDepth && prefix ? 1 : 0);
      const depth = nestedListDepth + extra;
      const first = MoyeListMarkers.read(source, null, depth);
      if (!first) return;
      const items = [];
      const lines = source.split('\n');
      let index = 0, consumed = 0;
      while (index < lines.length) {
        const marker = MoyeListMarkers.read(lines[index], first.style, depth);
        if (!marker || marker.indent !== first.indent || marker.style !== first.style) break;
        const body = [lines[index].slice(marker.length)];
        let childPadding = null;
        consumed += lines[index++].length + 1;
        while (index < lines.length) {
          const line = lines[index];
          const indent = /^[ \t\u3000]*/.exec(line)[0];
          if (line.trim() && (!indent.startsWith(prefix) || indent.length <= prefix.length)) break;
          const relative = indent.slice(prefix.length);
          if (relative.startsWith('\u3000') && !MoyeListMarkers.hasMarker(line)) break;
          const padding = /^[ \t]*/.exec(relative)[0].length;
          if (padding && padding < marker.marker.length + marker.space.length + 4 &&
              MoyeListMarkers.hasMarker(line) && (childPadding === null || padding < childPadding)) {
            childPadding = padding;
          }
          // Strip the same parent offset throughout a subtree, including grandchildren.
          const offset = childPadding ?? marker.marker.length + marker.space.length;
          body.push(line.slice(prefix.length + Math.min(padding, offset)));
          consumed += line.length + 1;
          index++;
        }
        const text = body.join('\n');
        const task = /^\[([ xX])\](?:[ \t]+|$)/.exec(text);
        const previousDepth = nestedListDepth;
        nestedListDepth = depth + 1;
        try {
          items.push({checked: task ? task[1] !== ' ' : null, tokens:this.lexer.blockTokens(task ? text.slice(task[0].length) : text, [])});
        } finally { nestedListDepth = previousDepth; }
      }
      return {type:'moyeList', raw:source.slice(0, consumed), first, items, extra};
    },
    renderer(token) {
      const tag = token.first.ordered ? 'ol' : 'ul';
      const start = token.first.ordered && token.first.value !== 1 ? ' start="' + token.first.value + '"' : '';
      const indent = token.extra ? ' data-moye-indent="' + token.extra + '"' : '';
      return '<' + tag + start + indent + ' class="moye-list" data-list-style="' + token.first.style + '">' +
        token.items.map(item => {
          const checkbox = item.checked === null ? '' : '<input type="checkbox" disabled' + (item.checked ? ' checked' : '') + '> ';
          return '<li' + (item.checked === null ? '' : ' class="task-list-item"') + '>' + checkbox + this.parser.parse(item.tokens) + '</li>';
        }).join('') + '</' + tag + '>\n';
    }
  }, {
    name: 'moyeScript',
    level: 'inline',
    start(source) { return source.indexOf('^'); },
    tokenizer(source) {
      const match = /^(\^{1,2})(?![\s^])((?:\\[^\n]|[^\\^\n])+?)\1(?!\^)/.exec(source);
      if (!match || /\s$/.test(match[2])) return;
      return {type:'moyeScript', raw:match[0], subscript:match[1] === '^^', tokens:this.lexer.inlineTokens(match[2])};
    },
    renderer(token) {
      const tag = token.subscript ? 'sub' : 'sup';
      return '<' + tag + '>' + this.parser.parseInline(token.tokens) + '</' + tag + '>';
    }
  }]});

  function markdownFragment(html) {
    const fragment = MoyeImages.fragment(html, safeFragment);
    for (const node of fragment.querySelectorAll('p[data-moye-indent], .moye-list[data-moye-indent]')) {
      const levels = Number(node.dataset.moyeIndent);
      if (Number.isSafeInteger(levels) && levels > 0) node.style.marginInlineStart = levels + 'em';
    }
    for (const group of fragment.querySelectorAll('.moye-tabs')) {
      const panels = group.querySelectorAll(':scope > .moye-tab-panel[data-tab-title]');
      const name = 'moye-tabs-' + uid();
      panels.forEach((panel, index) => {
        const label = document.createElement('label');
        label.className = 'moye-tab-label';
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = name;
        radio.defaultChecked = index === 0;
        label.append(radio, panel.dataset.tabTitle);
        panel.before(label);
        panel.removeAttribute('data-tab-title');
      });
    }
    return fragment;
  }

  function revealSection(target) {
    for (let panel = target.closest('.moye-tab-panel'); panel; panel = panel.parentElement?.closest('.moye-tab-panel')) {
      const radio = panel.previousElementSibling?.querySelector(':scope > input[type="radio"]');
      if (radio) radio.checked = true;
    }
    for (let section = target.closest('details'); section; section = section.parentElement?.closest('details')) {
      section.open = true;
    }
  }
  function documentFragment(markdown) {
    const options = {...marked.defaults, gfm: true, breaks: true};
    const tokens = marked.lexer(markdown, options);
    const lines = new WeakMap();
    let offset = 0;
    for (const token of tokens) {
      const start = markdown.indexOf(token.raw, offset);
      if (start < 0) continue;
      if (token.type === 'heading') lines.set(token, editor.cm.posFromIndex(start).line);
      offset = start + token.raw.length;
    }
    const renderer = new marked.Renderer(options);
    renderer.heading = function(token) {
      const line = lines.get(token);
      const attribute = line === undefined ? '' : ' data-moye-source-line="' + line + '"';
      return '<h' + token.depth + attribute + '>' + this.parser.parseInline(token.tokens) + '</h' + token.depth + '>\n';
    };
    const attachImages = MoyeImages.trackTokens(renderer);
    const result = markdownFragment(marked.parser(tokens, {...options, renderer}));
    attachImages(result);
    MoyeImages.attachDrawio(result);
    MoyeImages.rendered(markdown, result);
    return result;
  }

  function updateOutline(fragment) {
    const list = $('#outline-list');
    const entries = document.createDocumentFragment();
    for (const heading of fragment.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
      const line = heading.hasAttribute('data-moye-source-line') ? Number(heading.dataset.moyeSourceLine) : -1;
      heading.removeAttribute('data-moye-source-line');
      const depth = Number(heading.tagName.substring(1));
      if (depth > 5) continue;
      const button = document.createElement('button');
      button.textContent = heading.textContent.trim() || '未命名标题';
      button.style.setProperty('--depth', String(depth - 1));
      if (depth === 1) button.classList.add('outline-h1');
      button.addEventListener('click', () => {
        setOutput('preview');
        const preview = $('#markdown-preview');
        const cm = editor.cm;
        if (Number.isInteger(line) && line >= 0 && line < cm.lineCount()) {
          cm.scrollTo(null, cm.heightAtLine(line, 'local'));
          outlineScrollTop = cm.getScrollInfo().top;
        }
        revealSection(heading);
        preview.scrollTop += heading.getBoundingClientRect().top - preview.getBoundingClientRect().top - 8;
        list.querySelector('[aria-current]')?.removeAttribute('aria-current');
        button.setAttribute('aria-current', 'location');
      });
      entries.append(button);
    }
    if (!entries.childElementCount) {
      const empty = document.createElement('p');
      empty.textContent = '暂无标题';
      entries.append(empty);
    }
    list.replaceChildren(entries);
  }
  function renderMarkdown() {
    const markdown = editor.cm.getValue();
    try {
      const fragment = documentFragment(markdown);
      updateOutline(fragment);
      const slugs = new Map();
      const anchorMap = new Map();
      fragment.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((heading, index) => {
        const slug = heading.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-') || 'section-' + index;
        const count = slugs.get(slug) || 0;
        slugs.set(slug, count + 1);
        const unique = slug + (count ? '-' + count : '');
        heading.id = 'moye-heading-' + unique;
        anchorMap.set(unique, heading.id);
      });
      fragment.querySelectorAll('a[href^="#"]').forEach((link) => {
        const hash = link.getAttribute('href').slice(1);
        let decoded = hash;
        try { decoded = decodeURIComponent(hash); } catch (ignored) { /* Keep literal malformed anchors. */ }
        if (anchorMap.has(decoded)) link.setAttribute('href', '#' + anchorMap.get(decoded));
        else if (Array.from(fragment.querySelectorAll('[id]')).some((el) => el.id === 'user-content-' + decoded)) link.setAttribute('href', '#user-content-' + decoded);
      });
      htmlResult = htmlFromFragment(fragment);
      sourceEditor.setValue(htmlResult);
      const preview = $('#markdown-preview');
      displayPreview(preview, fragment, state.activeId || '');
      if (!markdown.trim()) preview.innerHTML = '<div class="preview-empty"><h2>从第一句话开始</h2><p>在编辑区输入 Markdown，预览会出现在这里。</p></div>';
      const chars = Array.from(markdown).length;
      $('#character-count').textContent = chars.toLocaleString('zh-CN') + ' 字符';
      $('#line-count').textContent = editor.cm.lineCount() + ' 行';
      $('#reading-time').textContent = '约 ' + Math.max(1, Math.ceil(chars / 400)) + ' 分钟阅读';
    } catch (error) {
      toast('文档渲染失败，请检查内容或下载原始 Markdown。', true);
    }
  }
  function syncPreview() {
    if (!syncScroll || currentView === 'html-markdown') return;
    const info = editor.cm.getScrollInfo();
    if (outlineScrollTop !== null) {
      const jumped = info.top === outlineScrollTop;
      outlineScrollTop = null;
      if (jumped) return;
    }
    const ratio = info.height > info.clientHeight ? info.top / (info.height - info.clientHeight) : 0;
    if (outputView === 'source') {
      const output = sourceEditor.getScrollInfo();
      sourceEditor.scrollTo(null, ratio * (output.height - output.clientHeight));
    } else {
      const preview = $('#markdown-preview');
      preview.scrollTop = ratio * (preview.scrollHeight - preview.clientHeight);
    }
  }
  function setOutput(view) {
    if (view !== 'preview') MoyeImages.close();
    outputView = view;
    $('#preview-tab').setAttribute('aria-selected', String(view === 'preview'));
    $('#source-tab').setAttribute('aria-selected', String(view === 'source'));
    $('#markdown-preview').hidden = view !== 'preview';
    $('#html-output').hidden = view !== 'source';
    if (view === 'source') sourceEditor.refresh();
  }
  function setView(view) {
    if (view === 'html-markdown') document.body.classList.remove('focus-mode');
    currentView = view;
    const converter = view === 'html-markdown';
    $('#editor-view').classList.toggle('active', !converter);
    $('#converter-view').classList.toggle('active', converter);
    const labels = { editor: '文档编辑', 'html-markdown': 'HTML 转 Markdown' };
    $('#view-title').textContent = labels[view];
    $$('.nav-item').forEach((button) => {
      button.classList.toggle('active', button.dataset.view === view);
      if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    if (!converter) setOutput('preview');
    refreshEditors();
  }
  function insertDrawio() {
    if (!activeDoc()) return;
    const cm = editor.cm;
    const from = cm.getCursor('from');
    const to = cm.getCursor('to');
    MoyeDrawio.open({
      title:'新建 draw.io 图表',
      onSubmit: ({xmlData, base64}) => {
        if (!MoyeDrawio.hasContent(xmlData)) {
          $('#drawio-status').textContent = '图表还是空的，请先添加图形或文字。';
          return false;
        }
        const line = cm.getLine(to.line);
        const before = from.ch > 0 ? '\n\n' : '';
        const after = to.ch < line.length ? '\n\n' : '';
        cm.replaceRange(before + MoyeDrawio.markdown(xmlData, base64) + after, from, to, 'drawio');
        cm.focus();
        return true;
      }
    });
  }
  function editDrawio(img) {
    const images = Array.from($('#markdown-preview').querySelectorAll('img[data-type="drawio"]'));
    const index = images.indexOf(img);
    const source = editor.cm.getValue();
    const range = index < 0 ? null : MoyeImages.sourceRange(img, index, source);
    const xml = MoyeDrawio.decodeXML(img.dataset.xml);
    if (!range || range.start < 0 || !xml) { toast('无法定位这张 draw.io 图表，请检查 Markdown 内容。', true); return; }
    const alt = /^!\[((?:\\.|[^\[\]\\])*)\]/.exec(range.raw)?.[1] || 'draw.io';
    MoyeDrawio.open({
      xml,
      title:'编辑 draw.io 图表',
      onSubmit: ({xmlData, base64}) => {
        if (!MoyeDrawio.hasContent(xmlData)) {
          $('#drawio-status').textContent = '图表还是空的，请先添加图形或文字。';
          return false;
        }
        if (editor.cm.getValue() !== source) {
          $('#drawio-status').textContent = '文档已发生变化，图表未覆盖，请重新打开后再编辑。';
          return false;
        }
        editor.cm.replaceRange(MoyeDrawio.markdown(xmlData, base64, alt), editor.cm.posFromIndex(range.start), editor.cm.posFromIndex(range.end), 'drawio');
        editor.cm.focus();
        return true;
      }
    });
  }
  function format(type, level) {
    if (!activeDoc()) return;
    const cm = editor.cm;
    const selected = cm.getSelection();
    if (type === 'drawio') { insertDrawio(); return; }
    cm.focus();
    if (type === 'undo' || type === 'redo') { cm[type](); return; }
    const wraps = { underline: ['<u>', '</u>', '下划线'], sup: ['^', '^', '上标'], sub: ['^^', '^^', '下标'], bold: ['**', '**', '重点内容'], italic: ['*', '*', '强调内容'], strike: ['~~', '~~', '删除内容'] };
    if (wraps[type]) {
      const [before, after, fallback] = wraps[type];
      const start = cm.indexFromPos(cm.getCursor('from'));
      if ((type === 'sup' || type === 'sub') && selected) {
        const result = selected.replace(/\S(?:[^\n]*\S)?/g, text => before + text + after);
        cm.replaceSelection(result, 'end', '+input');
        return;
      }
      cm.replaceSelection(before + (selected || fallback) + after, 'around');
      cm.setSelection(cm.posFromIndex(start + before.length), cm.posFromIndex(start + before.length + (selected || fallback).length));
      return;
    }
    if (['indent', 'outdent', 'list', 'ordered'].includes(type)) {
      MoyeListEditing.apply(cm, type);
      return;
    }
    const prefixes = { heading: type === 'heading' ? '#'.repeat(level) + ' ' : '', quote: '> ', task: '- [ ] ' };
    if (prefixes[type]) {
      const start = cm.getCursor('from').line;
      let end = cm.getCursor('to').line;
      if (end > start && cm.getCursor('to').ch === 0) end--;
      cm.operation(() => {
        for (let line = start; line <= end; line++) {
          if (type === 'heading') cm.replaceRange(prefixes.heading + cm.getLine(line).replace(/^ {0,3}#{1,6}(?:\s+|$)/, ''), { line, ch: 0 }, { line, ch: cm.getLine(line).length });
          else cm.replaceRange(prefixes[type], { line, ch: 0 });
        }
      });
      return;
    }
    if (type === 'link' || type === 'image') { showInsertDialog(type, selected); return; }
    if (type === 'code') {
      const runs = (selected.match(/`+/g) || []).map((s) => s.length);
      const fence = '`'.repeat(Math.max(3, 1 + Math.max(0, ...runs)));
      cm.replaceSelection('\n' + fence + 'javascript\n' + (selected || '// 在这里编写代码') + '\n' + fence + '\n');
      return;
    }
    const templates = {accordion:accordionTemplate, tabs:tabsTemplate, timeline:timelineTemplate, 'aligned-table':alignedTableTemplate};
    if (templates[type]) {
      const start = cm.getCursor('from');
      const end = cm.getCursor('to');
      const before = start.ch > 0 ? '\n\n' : '';
      const after = end.ch < cm.getLine(end.line).length ? '\n\n' : '';
      cm.replaceSelection(before + templates[type] + after, 'end', '+input');
      return;
    }
    if (type === 'table') cm.replaceSelection('\n| 标题一 | 标题二 |\n| --- | --- |\n| 内容 | 内容 |\n| 内容 | 内容 |\n');
    if (type === 'hr') cm.replaceSelection('\n\n---\n\n');
  }
  const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*', strongDelimiter: '**' });
  turndown.use([turndownPluginGfm.strikethrough, turndownPluginGfm.taskListItems]);
  turndown.addRule('strikethrough', { filter: ['del', 's', 'strike'], replacement: (content) => '~~' + content + '~~' });
  function isTableHeaderRow(row) {
    const cells = Array.from(row.cells);
    if (!cells.length) return false;
    if (row.parentNode.nodeName === 'THEAD' || cells.every((cell) => cell.nodeName === 'TH')) return true;
    // Spreadsheet and rich-text exports often use <td> even for headings.
    // Infer only short, recognizable column labels, keeping other first rows as data.
    const labels = /^(系统|需求描述|需求|描述|核心业务价值|业务价值|价值|进度|状态|上线时间|时间|日期|名称|姓名|编号|序号|项目|任务|负责人|部门|类别|类型|数量|单价|金额|备注|标题|内容|格式|支持|name|id|description|status|progress|date|time|system|type|owner|quantity|price|amount|notes?)$/i;
    const text = cells.map((cell) => cell.textContent.replace(/\s+/g, ' ').trim());
    return cells.every((cell) => cell.rowSpan === 1) && text.every((value) => value.length <= 40) && text.filter((value) => labels.test(value)).length >= Math.min(2, cells.length);
  }
  function normalizeConversionTables(holder) {
    const summary = { expanded: 0, inferredHeaders: 0, retained: 0 };
    const tables = Array.from(holder.querySelectorAll('table')).filter((table) => !table.parentElement.closest('table'));
    tables.forEach((table) => {
      // Markdown cannot represent nested tables. Keep those intact and report it.
      if (table.querySelector('table')) { summary.retained++; return; }
      const rows = Array.from(table.rows);
      if (!rows.length) return;
      const grid = rows.map(() => []);
      const groupEnds = [];
      for (let r = rows.length - 1; r >= 0; r--) {
        groupEnds[r] = r + 1 < rows.length && rows[r].parentNode === rows[r + 1].parentNode ? groupEnds[r + 1] : r + 1;
      }
      let slots = 0;
      let merged = false;
      for (let r = 0; r < rows.length; r++) {
        let column = 0;
        for (const cell of rows[r].cells) {
          const width = cell.colSpan;
          const height = cell.rowSpan === 0 ? groupEnds[r] - r : Math.min(cell.rowSpan, groupEnds[r] - r);
          // Cap expansion for malformed or excessively large span attributes.
          if (slots + width * height > 100000) { summary.retained++; return; }
          while (Array.from({ length: width }, (_, offset) => grid[r][column + offset]).some(Boolean)) column++;
          for (let dy = 0; dy < height; dy++) {
            for (let dx = 0; dx < width; dx++) grid[r + dy][column + dx] = cell;
          }
          slots += width * height;
          merged = merged || cell.rowSpan !== 1 || cell.colSpan !== 1;
          column += width;
        }
      }
      const columns = grid.reduce((width, row) => Math.max(width, row.length), 0);
      if (!columns) return;
      if (columns * rows.length > 100000) { summary.retained++; return; }
      const hasHeader = isTableHeaderRow(rows[0]);
      const doc = table.ownerDocument;
      const normalized = doc.createElement('table');
      const body = doc.createElement('tbody');
      grid.forEach((cells, r) => {
        const row = doc.createElement('tr');
        for (let c = 0; c < columns; c++) {
          const cell = doc.createElement(hasHeader && r === 0 ? 'th' : 'td');
          // Repeating content in covered cells retains each row's business context.
          if (cells[c]) cell.append(...Array.from(cells[c].childNodes, (child) => child.cloneNode(true)));
          row.append(cell);
        }
        if (hasHeader && r === 0) {
          const head = doc.createElement('thead'); head.append(row); normalized.append(head);
        } else body.append(row);
      });
      normalized.append(body);
      table.replaceWith(normalized);
      if (merged) summary.expanded++;
      if (hasHeader && rows[0].parentNode.nodeName !== 'THEAD' && !Array.from(rows[0].cells).every((cell) => cell.nodeName === 'TH')) summary.inferredHeaders++;
    });
    return summary;
  }
  function convertHTMLContent(source) {
    const fragment = safeFragment(source);
    // All intermediate elements live in an inert document, so pasted images
    // cannot make network requests during conversion or DOM cloning.
    const holder = document.implementation.createHTMLDocument('').createElement('div');
    holder.append(fragment);
    const hasTable = Boolean(holder.querySelector('table'));
    const tables = normalizeConversionTables(holder);
    return { markdown: turndown.turndown(holder), tables, hasTable };
  }
  function inCodeContext(cm, checkIndent = true, cursor = cm.getCursor('from')) {
    const prefix = cm.getRange({ line: 0, ch: 0 }, cursor);
    let fence = null;
    for (const line of prefix.split('\n')) {
      const match = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (!match) continue;
      if (!fence) fence = match[1];
      else if (match[1][0] === fence[0] && match[1].length >= fence.length && !match[2].trim()) fence = null;
    }
    const token = cm.getTokenAt(cursor);
    return Boolean(fence || (token.type && token.type.split(' ').includes('comment')) || (checkIndent && /^ {4}|^\t/.test(cm.getLine(cursor.line))));
  }
  function tabSeparatedTable(text) {
    if (!text.includes('\t')) return null;
    const rows = [];
    let row = [];
    let value = '';
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (quoted) {
        if (char === '"' && text[i + 1] === '"') { value += '"'; i++; }
        else if (char === '"') quoted = false;
        else value += char;
      } else if (char === '"' && value === '') quoted = true;
      else if (char === '\t') { row.push(value); value = ''; }
      else if (char === '\n' || char === '\r') {
        if (char === '\r' && text[i + 1] === '\n') i++;
        row.push(value); rows.push(row); row = []; value = '';
      } else value += char;
    }
    if (quoted) return null;
    row.push(value);
    if (row.length > 1 || value) rows.push(row);
    if (rows.length < 2 || rows[0].length < 2 || !rows.every((cells) => cells.length === rows[0].length)) return null;
    const doc = document.implementation.createHTMLDocument('');
    const table = doc.createElement('table');
    const body = doc.createElement('tbody');
    rows.forEach((cells) => {
      const tr = doc.createElement('tr');
      cells.forEach((content) => {
        const td = doc.createElement('td');
        content.split(/\r\n|\r|\n/).forEach((line, index) => {
          if (index) td.append(doc.createElement('br'));
          // Turndown emits literal text-node angle brackets as raw Markdown HTML.
          // Encode TSV text once more so a cell containing "<b>" stays text.
          td.append(doc.createTextNode(escapeHTML(line)));
        });
        tr.append(td);
      });
      body.append(tr);
    });
    table.append(body);
    return table.outerHTML;
  }
  function pasteTable(event) {
    if (!event.clipboardData || inCodeContext(editor.cm)) return;
    const text = event.clipboardData.getData('text/plain').replace(/\r\n|\r/g, '\n');
    const html = event.clipboardData.getData('text/html');
    if (text.length > MAX_FILE_SIZE || html.length > MAX_FILE_SIZE) return;
    let markdown = '';
    let converted = false;
    try {
      // Prefer genuine Markdown, including intentionally fenced code, over
      // the HTML flavor supplied by a website's Copy button.
      const tokens = text ? marked.lexer(text, { gfm: true }) : [];
      if (tokens.some((token) => token.type === 'table')) markdown = text;
      else if (tokens.some((token) => token.type === 'code')) return;
      else if (html && /<table[\s>]/i.test(html)) {
        const result = convertHTMLContent(html);
        if (result.hasTable) { markdown = result.markdown; converted = true; }
      }
      if (!markdown) {
        const table = tabSeparatedTable(text);
        if (table) { markdown = convertHTMLContent(table).markdown; converted = true; }
      }
      if (!markdown.trim()) return;
      event.preventDefault();
      event.stopPropagation();
      const cm = editor.cm;
      const content = cm.getValue();
      const from = cm.indexFromPos(cm.getCursor('from'));
      const to = cm.indexFromPos(cm.getCursor('to'));
      const before = content.slice(0, from);
      const after = content.slice(to);
      const prefix = before && !/\n[ \t]*\n$/.test(before) ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
      const suffix = after && !/^\n[ \t]*\n/.test(after) ? (after.startsWith('\n') ? '\n' : '\n\n') : '';
      cm.replaceSelection(prefix + markdown.replace(/^\n+|\n+$/g, '') + suffix, 'end', 'paste');
      if (currentView === 'editor') setOutput('preview');
      clearTimeout(renderTimer);
      renderMarkdown();
      toast(converted ? '已将表格转换为 Markdown，排版见实时预览' : '已粘贴 Markdown 表格，排版见实时预览');
    } catch (error) {
      // Keep the browser's ordinary paste behavior if recognition fails.
      toast('表格识别失败，将按原始文本粘贴。', true);
    }
  }
  // The original GFM plugin fails on empty tables and leaves headerless tables
  // as HTML. Spans are expanded before conversion; retain unsupported structures.
  turndown.addRule('portableTables', {
    filter: 'table',
    replacement: (content, table) => {
      const rows = Array.from(table.rows);
      if (!rows.length || !rows.some((row) => row.cells.length)) return '';
      const complex = table.querySelector('table') || Array.from(table.querySelectorAll('td,th')).some((cell) => cell.colSpan > 1 || cell.rowSpan > 1);
      if (complex) return '\n\n' + table.outerHTML + '\n\n';
      const width = Math.max(...rows.map((row) => row.cells.length));
      const lines = rows.map((row) => {
        const cells = Array.from(row.cells).map((cell) => turndown.turndown(cell).trim().replace(/\|/g, '\\|').replace(/\n+/g, '<br>'));
        while (cells.length < width) cells.push('');
        return '| ' + cells.join(' | ') + ' |';
      });
      const hasHeader = rows[0].parentNode.nodeName === 'THEAD' || Array.from(rows[0].cells).every((cell) => cell.nodeName === 'TH');
      if (!hasHeader) lines.unshift('| ' + Array(width).fill(' ').join(' | ') + ' |');
      lines.splice(1, 0, '| ' + Array(width).fill('---').join(' | ') + ' |');
      return '\n\n' + lines.join('\n') + '\n\n';
    }
  });
  turndown.addRule('safeFencedCode', {
    filter: (node) => node.nodeName === 'PRE' && node.firstElementChild && node.firstElementChild.nodeName === 'CODE',
    replacement: (content, node) => {
      const code = node.firstElementChild;
      const lang = (code.className.match(/language-([\w+-]+)/) || [])[1] || '';
      const text = code.textContent.replace(/\n$/, '');
      const maxRun = Math.max(0, ...(text.match(/`+/g) || []).map((run) => run.length));
      const fence = '`'.repeat(Math.max(3, maxRun + 1));
      return '\n\n' + fence + lang + '\n' + text + '\n' + fence + '\n\n';
    }
  });
  function convertHTML() {
    clearTimeout(convertTimer);
    const source = htmlInput.getValue();
    if (!source.trim()) {
      markdownOutput.setValue('');
      $('#conversion-status').textContent = '输入 HTML 后自动转换';
      updateConverterActions();
      return '';
    }
    try {
      const result = convertHTMLContent(source);
      const tables = result.tables;
      const converted = result.markdown;
      markdownOutput.setValue(converted);
      const details = [];
      if (tables.expanded) details.push('已展开合并单元格');
      if (tables.inferredHeaders) details.push('已识别首行表头');
      if (tables.retained) details.push(tables.retained + ' 张嵌套或过大表格保留为 HTML');
      $('#conversion-status').textContent = converted ? ['已转换', Array.from(converted).length.toLocaleString('zh-CN') + ' 字符', ...details].join(' · ') : '没有可转换的正文内容';
      updateConverterActions();
      return converted;
    } catch (error) {
      markdownOutput.setValue('');
      $('#conversion-status').textContent = '转换失败，请检查 HTML 内容';
      updateConverterActions();
      toast('HTML 转换失败，请检查输入内容。', true);
      return '';
    }
  }
  function updateConverterActions() {
    const empty = !markdownOutput.getValue().trim();
    $('#use-converted').disabled = empty || unreadable(activeFolder());
    ['#copy-markdown', '#download-converted'].forEach((selector) => { $(selector).disabled = empty; });
  }
  function filename(title, extension) {
    return (title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').slice(0, 100) || '未命名文档') + extension;
  }
  function download(content, name, type) {
    const url = URL.createObjectURL(new Blob([content], { type: type + ';charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = name;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    toast('已发起下载：' + name);
  }
  function saveMarkdown() {
    if (!activeDoc()) { toast('请先新建或打开一份文档。'); return; }
    if (document.activeElement === $('#document-title')) renameDocument();
    persist();
    download(editor.cm.getValue(), filename(activeDoc().title, '.md'), 'text/markdown');
  }
  function exportHTML() {
    if (!activeDoc()) { toast('请先新建或打开一份文档。'); return; }
    if (document.activeElement === $('#document-title')) renameDocument();
    clearTimeout(renderTimer);
    renderMarkdown();
    const content = '<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: https: http:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">\n<title>' + escapeHTML(activeDoc().title) + '</title>\n<style>\n' + window.MOYE_EXPORT_CSS + '\nbody{margin:0;background:#fff}main{max-width:860px;margin:0 auto;padding:50px 32px 80px}.markdown-content{overflow-wrap:anywhere}@media(max-width:600px){main{padding:28px 20px}}\n</style>\n</head>\n<body>\n<main class="markdown-content">\n' + htmlResult + '\n</main>\n</body>\n</html>\n';
    download(content, filename(activeDoc().title, '.html'), 'text/html');
  }
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
      else throw new Error('Use local fallback');
      toast('已复制到剪贴板');
    } catch (error) {
      const input = document.createElement('textarea');
      input.value = text;
      input.style.cssText = 'position:fixed;left:-10000px;top:0';
      document.body.append(input); input.focus(); input.select();
      let success = false;
      try { success = document.execCommand('copy'); } catch (ignored) { /* Manual fallback below. */ }
      input.remove();
      if (success) toast('已复制到剪贴板');
      else showDialog('复制内容', '<p class="dialog-body">浏览器限制了剪贴板访问，请选择下面的内容手动复制。</p><textarea class="dialog-input" id="manual-copy" rows="12" readonly></textarea>', () => { $('#manual-copy').value = text; $('#manual-copy').select(); });
    }
  }
  function chooseFile(accept) {
    const input = $('#file-input');
    input.accept = accept || '.md,.markdown,.txt,.html,.htm,text/markdown,text/plain,text/html';
    input.value = '';
    input.click();
  }
  async function importFile(file) {
    if (!file) return;
    if (!/\.(md|markdown|txt|html?|htm)$/i.test(file.name)) { toast('请选择 Markdown、TXT 或 HTML 文件。', true); return; }
    if (file.size > MAX_FILE_SIZE) { toast('文件超过 8 MB，请拆分后导入。', true); return; }
    try {
      const text = (await file.text()).replace(/^\uFEFF/, '');
      const name = file.name.replace(/\.(md|markdown|txt|html?|htm)$/i, '');
      if (/\.html?$/i.test(file.name)) {
        importedHTMLName = name;
        setView('html-markdown');
        htmlInput.setValue(text);
        convertHTML();
        toast('HTML 已导入，可转换后在编辑器中打开');
      } else {
        if (createDocument(text, name)) toast('已导入：' + file.name);
      }
    } catch (error) { toast('读取文件失败，请重试。', true); }
  }
  function showDialog(title, html, setup) {
    const dialog = $('#app-dialog');
    if (dialog.open) dialog.close();
    $('#dialog-title').textContent = title;
    $('#dialog-content').innerHTML = html;
    fillIcons($('#dialog-content'));
    dialog.showModal();
    if (setup) setup();
  }
  function showHelp() {
    showDialog('你好，这里是墨页。', '<div class="dialog-body"><p>一个可直接在浏览器打开的本地 Markdown 编辑器。所有资源已随项目提供，编辑与转换无需联网。</p><h3>开始书写</h3><ul><li>左侧显示 Markdown 源码，右侧「实时预览」显示表格与排版。支持直接粘贴网页、聊天界面或 Excel 中的表格。点击文档标题可以重命名。</li><li>点击「导入本地文件」，或把文件拖入页面。支持 UTF-8 编码的 .md、.markdown、.txt、.html 和 .htm 文件，单个文件最多 8 MB。</li><li>HTML 转 Markdown 支持常用文本格式、任务清单和表格，合并单元格会展开为普通行列并重复内容；无法保留网页 CSS、布局和脚本交互，嵌套或过大的表格会提示保留为 HTML。</li></ul><h3>我的文档与目录</h3><p>首次只有「默认目录」，旧草稿会自动归入其中。点击「我的文档」右侧文件夹加号新增目录；目录行提供重命名和删除操作。含文档的目录不能删除，请先移动或删除其中的文档。</p><p>点击当前文档顶部「移至其它目录」，选择目标并确认。新建、导入和转换后的文档进入当前选中目录。目录分类随当前文档库保存；手机端可点击顶部文件夹图标打开目录列表。</p><h3>保存与导出</h3><p>登录后，新增目录时可选择线上云盘或本地存储。修改目录名称时可查看它的存储位置。线上云盘按账号分配，本地目录需要浏览器授权。游客草稿保存在当前浏览器，清理浏览器数据会清除草稿。「下载md文件」可随时下载副本。</p><p>「导出 HTML」会生成含样式的完整网页，可单独打开。「复制 HTML」复制正文源码。导出的 Markdown 是纯文本，不包含页面样式。</p><h3>图片与隐私</h3><p>工具栏支持嵌入本地图片（PNG/JPEG/GIF/WebP），图片将作为数据写入文档。外部图片在预览中需点击后加载，届时会访问对应网站；导出的 HTML 会按图片地址加载。相对路径图片请重新导入。</p><h3>快捷操作</h3><p><kbd>⌘ / Ctrl + S</kbd> 下载 Markdown　<kbd>⌘ / Ctrl + B</kbd> 加粗<br><kbd>⌘ / Ctrl + I</kbd> 斜体　<kbd>⌘ / Ctrl + K</kbd> 链接<br><kbd>⌘ / Ctrl + F</kbd> 查找　<kbd>Shift + ⌘ / Ctrl + F</kbd> 替换<br><kbd>Esc</kbd> 退出专注模式</p><h3>开源致谢</h3><p>编辑内核来自 <a href="https://github.com/pandao/editor.md" target="_blank" rel="noopener noreferrer">Editor.md</a>（MIT），并使用 CodeMirror、jQuery、Marked、Turndown、GFM 插件及 DOMPurify。第三方许可证位于 vendor 目录。</p></div>');
  }
  function showFolderForm(id = null) {
    const folder = state.folders.find((item) => item.id === id);
    if (id && (!folder || unreadable(folder))) return;
    const fixedKey = destination ? destination.fixed ? destination.fixedKey : 'cloud' : 'browser';
    const canChoose = !folder && destination && !destination.fixed;
    const key = folder ? storageKey(folder) : fixedKey;
    const localFolder = folder && key !== 'cloud' && key !== 'browser';
    const canRelocate = localFolder && !destination.fixed;
    const recorded = localFolder ? destination.path(key) : '';
    let handle = null;
    const deviceHint = '<p class="folder-device-note">' + localDeviceNote + '</p>';
    const pathField = '<label class="dialog-label" for="local-full-path">完整路径（选填，仅用于显示）</label>' +
      '<input id="local-full-path" class="dialog-input" autocomplete="off" placeholder="浏览器无法读取时可留空">';
    const picker = '<button id="pick-local" class="button button-outline" type="button">' +
      (folder ? '更换本地目录' : '选择本地目录') + '</button> <span id="local-path"></span>';
    const location = canChoose ? '<fieldset class="folder-storage"><legend>存储位置</legend>' +
      '<label><input type="radio" name="storage" value="cloud" checked> 云盘</label>' +
      '<label><input type="radio" name="storage" value="local"> 本地目录</label>' +
      '<p id="folder-cloud-path"></p><div id="local-picker" hidden>' + deviceHint + picker + pathField + '</div></fieldset>' :
      '<div class="folder-storage"><strong>存储位置</strong><p class="folder-location">' + (key === 'cloud' ?
        icon('cloud') + '云盘目录' : localFolder ? icon('drive') + escapeHTML(recorded || destination.label(key) + '（尚未记录完整路径）') :
        escapeHTML(storageDescription(key))) + '</p>' + (key !== 'cloud' && key !== 'browser' ? deviceHint : '') + (canRelocate ? picker +
        '<div id="local-path-fields"' + (recorded ? ' hidden' : '') + '>' + pathField + '</div>' +
        '<fieldset id="relocate-files" hidden><legend>是否将原目录的 Markdown 文档一并移入新目录？</legend>' +
        '<label><input type="radio" name="migration" value="move"> 一并移动</label>' +
        '<label><input type="radio" name="migration" value="keep"> 保留在原目录</label></fieldset>' : localFolder && !recorded ? pathField : '') + '</div>';
    showDialog(folder ? '修改目录' : '新增目录', '<form id="folder-form"><label class="dialog-label" for="folder-name">目录名称</label><input id="folder-name" class="dialog-input" maxlength="40" autocomplete="off" placeholder="例如：工作文档、个人笔记">' + location + '<div id="folder-error" class="dialog-error" role="status"></div><div class="dialog-buttons"><button id="cancel-folder" class="button button-outline" type="button">取消</button><button id="save-folder" class="button button-primary" type="submit">' + (folder ? '保存修改' : '新增目录') + '</button></div></form>', () => {
      $('#folder-name').value = folder ? folder.name : '';
      if (canChoose) {
        $('#local-full-path').disabled = true;
        $('#folder-cloud-path').textContent = destination.label('cloud') + '（按账号分配）';
        $('.folder-storage').addEventListener('change', event => {
          if (event.target.name !== 'storage') return;
          const local = event.target.value === 'local';
          $('#folder-cloud-path').hidden = local; $('#local-picker').hidden = !local;
          $('#folder-error').textContent = '';
        });
      }
      if (canChoose || canRelocate) {
        $('#pick-local').onclick = async () => {
          try {
            if (!window.showDirectoryPicker) throw new Error('请使用桌面 Chrome 或 Edge，通过 HTTPS 或 localhost 选择本地目录。');
            const picked = await window.showDirectoryPicker({mode:'readwrite', id:'moye-documents'});
            const same = canRelocate && await destination.isCurrent(key,picked);
            const path = await destination.knownPath(picked);
            handle = same ? null : picked;
            $('#local-path').textContent = '已选择：' + picked.name;
            $('#local-full-path').disabled = false;
            $('#local-full-path').value = path;
            if (canRelocate) {
              $('#local-path-fields').hidden = false;
              $('#relocate-files').hidden = same;
              $$('#relocate-files input').forEach(input => { input.checked = false; });
            }
            $('#folder-error').textContent = '';
          } catch (e) { if (e.name !== 'AbortError') $('#folder-error').textContent = e.message; }
        };
      }
      $('#cancel-folder').addEventListener('click', () => $('#app-dialog').close());
      $('#folder-form').addEventListener('submit', async event => {
        event.preventDefault();
        if (folder && unreadable(folder)) { $('#folder-error').textContent = '本地目录读取失败，无法修改。'; return; }
        const name = $('#folder-name').value.trim().normalize('NFC');
        if (!name || name.length > 40) { $('#folder-error').textContent = '请输入 1～40 个字符的目录名称。'; $('#folder-name').focus(); return; }
        if (folder?.name !== name && state.folders.some((item) => item.id !== id && item.name.normalize('NFC').toLowerCase() === name.toLowerCase())) { $('#folder-error').textContent = '已存在同名目录，请换一个名称。'; $('#folder-name').focus(); return; }
        const save = $('#save-folder');
        if (save.disabled) return;
        save.disabled = true;
        const form = event.currentTarget;
        form.inert = true;
        try {
          const choosingLocal = canChoose && form.elements.storage.value === 'local';
          const selecting = handle && (canRelocate || choosingLocal);
          let path = $('#local-full-path')?.value.trim() || '';
          // The browser may not expose a system path for the selected directory.
          // An empty path is valid; validate only what the user actually supplied.
          if (path) {
            path = path.replace(/^"(.*)"$/, '$1').replace(/[\\/]+$/, '');
            const windows = /^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/.test(path);
            const parts = path.split(windows ? /[\\/]/ : '/');
            const leaf = parts.pop().normalize();
            const selectedName = (selecting ? handle.name : destination.label(key)).normalize();
            if ((!windows && !path.startsWith('/')) || parts.some(part => part === '..' || part === '.') ||
                (windows ? leaf.toLowerCase() !== selectedName.toLowerCase() : leaf !== selectedName)) {
              throw new Error('完整路径格式不正确，末级名称应为「' + selectedName + '」；无法读取路径时可留空。');
            }
          }
          if (canRelocate && handle) {
            const choice = form.querySelector('input[name="migration"]:checked');
            if (!choice) throw new Error('请选择将原文档一并移动，或保留在原目录。');
            await flushDirectory();
            const warning = await destination.relocate(folder, handle, path, name, choice.value === 'move', state);
            try { await MoyeAccount.reopen(); }
            catch (e) {
              $('#app-dialog').close();
              toast('新目录已绑定，请刷新页面重新读取。' + e.message, true);
              return;
            }
            $('#app-dialog').close();
            toast(warning || (choice.value === 'move' ? '已更换目录并迁移文档' : '已更换目录，原文件已保留'), Boolean(warning));
            return;
          }
          if (folder) {
            if (localFolder && path && path !== recorded) await destination.recordPath(key,path);
            folder.name = name;
            updateDocumentList(); persist();
            if (!activeDoc() && state.activeFolderId === id) document.title = name + ' · 墨页';
          } else if (choosingLocal) {
            if (!handle) throw new Error('请先选择本地目录。');
            await flushDirectory();
            const part = await destination.attach(handle, name, state.documents, path);
            state.folders.push(...part.folders); state.documents.push(...part.documents);
            selectFolder(part.folders[0].id);
          } else {
            if (destination && !destination.label(fixedKey)) throw new Error('请重新打开并授权原本地目录。');
            const created = destination ? destination.newFolder(fixedKey, name, 'folder-' + uid()) : {id:'folder-' + uid(), name, storage:'browser'};
            state.folders.push(created);
            selectFolder(created.id);
          }
          const modal = $('#app-dialog');
          modal.close();
          if (destination) await flushDirectory();
          toast(folder ? '目录已更新' : '已新增目录：' + name);
        } catch (e) {
          if ($('#app-dialog').open) $('#folder-error').textContent = e.message;
          else toast(e.message,true);
        } finally { form.inert = false; save.disabled = false; }
      });
      $('#folder-name').focus(); $('#folder-name').select();
    });
  }
  function confirmDeleteFolder(id) {
    const folder = state.folders.find((item) => item.id === id);
    if (!folder || unreadable(folder)) return;
    const count = folderDocuments(id).length;
    if (count) {
      showDialog('目录中还有文档', '<div class="dialog-body"><p>「<strong>' + escapeHTML(folder.name) + '</strong>」中有 ' + count + ' 份文档，暂时不能删除。请先将文档移至其它目录，或删除目录内的文档。</p></div><div class="dialog-buttons"><button id="folder-delete-blocked" class="button button-primary">知道了</button></div>', () => $('#folder-delete-blocked').addEventListener('click', () => $('#app-dialog').close()));
      return;
    }
    showDialog('删除这个空目录？', '<div class="dialog-body"><p>将删除空目录「<strong>' + escapeHTML(folder.name) + '</strong>」。</p></div><div class="dialog-buttons"><button id="cancel-delete-folder" class="button button-outline">保留目录</button><button id="confirm-delete-folder" class="button button-primary">删除目录</button></div>', () => {
      $('#cancel-delete-folder').addEventListener('click', () => $('#app-dialog').close());
      $('#confirm-delete-folder').addEventListener('click', () => {
        if (folderDocuments(id).length) { confirmDeleteFolder(id); return; }
        state.folders = state.folders.filter((item) => item.id !== id);
        state.collapsedFolderIds = state.collapsedFolderIds.filter((item) => item !== id);
        $('#app-dialog').close();
        if (state.activeFolderId === id) {
          if (state.folders.length) selectFolder(state.folders[0].id);
          else showEmptyFolder(null);
        } else { updateDocumentList(); persist(); }
        toast('空目录已删除');
      });
      $('#cancel-delete-folder').focus();
    });
  }
  function showMoveDocument(id) {
    const doc = state.documents.find((item) => item.id === id);
    if (!doc) return;
    const current = state.folders.find((folder) => folder.id === doc.folderId);
    showDialog('移至其它目录', '<div class="dialog-body"><p>文档：<strong>' + escapeHTML(doc.title) + '</strong><br>当前目录：' + escapeHTML(current?.name || '') + '</p></div><form id="move-form"><fieldset class="move-folder-fieldset"><legend>选择目标目录</legend><div id="move-folder-options" class="move-folder-options"></div></fieldset><p id="move-folder-hint" class="dialog-body"></p><div class="dialog-buttons"><button type="button" id="cancel-move" class="button button-outline">取消</button><button type="submit" id="confirm-move" class="button button-primary" disabled>确认移动</button></div></form>', () => {
      sortedFolders().forEach((folder) => {
        const label = document.createElement('label');
        label.className = 'move-folder-option' + (folder.id === doc.folderId ? ' current-folder' : '');
        const input = document.createElement('input');
        input.type = 'radio'; input.name = 'target-folder'; input.value = folder.id;
        input.disabled = folder.id === doc.folderId || unreadable(folder);
        const symbol = document.createElement('span'); symbol.title = storageDescription(storageKey(folder)); symbol.innerHTML = icon(folderIcon(folder));
        const name = document.createElement('span'); name.className = 'move-folder-name'; name.textContent = folder.name;
        const count = document.createElement('small'); count.textContent = unreadable(folder) ? '读取失败' : folder.id === doc.folderId ? '当前目录' : folderDocuments(folder.id).length + ' 份文档';
        input.addEventListener('change', () => { $('#confirm-move').disabled = false; });
        label.append(input, symbol, name, count);
        $('#move-folder-options').append(label);
      });
      $('#move-folder-hint').textContent = state.folders.length < 2 ? '还没有其它目录，请先在「我的文档」中新增目录。' : '移动后保留文档名称与内容。';
      $('#cancel-move').addEventListener('click', () => $('#app-dialog').close());
      $('#move-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        const id = $('#move-form input[name="target-folder"]:checked')?.value;
        const target = state.folders.find((folder) => folder.id === id);
        if (!target || unreadable(target) || target.id === doc.folderId) return;
        doc.folderId = target.id;
        expandFolder(target.id);
        if (doc.id === state.activeId) state.activeFolderId = target.id;
        updateDocumentList(); persist();
        $('#app-dialog').close();
        if (destination) {
          try { await flushDirectory(); } catch (e) { toast(e.message,true); return; }
        }
        toast('文档已移至「' + target.name + '」');
      });
    });
  }
  function setLibraryOpen(open) {
    document.body.classList.toggle('library-open', open);
    $('#mobile-library-button').setAttribute('aria-expanded', String(open));
    $('#library-backdrop').hidden = !open;
    if (open) $('#close-library').focus();
  }
  function showInsertDialog(type, selection) {
    const isImage = type === 'image';
    const bookmark = editor.cm.getCursor('from');
    const end = editor.cm.getCursor('to');
    showDialog(isImage ? '插入图片' : '插入链接', '<form id="insert-form"><label class="dialog-label" for="insert-text">' + (isImage ? '图片说明' : '链接文字') + '</label><input class="dialog-input" id="insert-text" maxlength="300"><label class="dialog-label" for="insert-url">' + (isImage ? '图片网址（http / https）' : '链接地址（http / https / mailto / #锚点）') + '</label><input class="dialog-input" id="insert-url" placeholder="https://" autocomplete="off"><div class="dialog-error" id="insert-error" role="status"></div><div class="dialog-buttons">' + (isImage ? '<button class="button button-outline" type="button" id="local-image"><span data-icon="upload"></span>从本地选择图片</button>' : '') + '<button class="button button-primary" type="submit">插入' + (isImage ? '图片' : '链接') + '</button></div></form>', () => {
      $('#insert-text').value = selection || (isImage ? '图片说明' : '链接文字');
      $('#insert-form').addEventListener('submit', (event) => {
        event.preventDefault();
        const url = $('#insert-url').value.trim();
        const valid = isImage ? /^https?:\/\/\S+$/i.test(url) : /^(https?:\/\/\S+|mailto:[^\s]+|#[^\s]*)$/i.test(url);
        if (!valid) { $('#insert-error').textContent = '请输入有效且受支持的地址。'; $('#insert-url').focus(); return; }
        const text = ($('#insert-text').value || (isImage ? '图片' : url)).replace(/[\[\]\\]/g, '\\$&');
        editor.cm.replaceRange((isImage ? '!' : '') + '[' + text + '](' + url.replace(/[()<>'"\\]/g, (s) => '%' + s.charCodeAt(0).toString(16)) + ')', bookmark, end);
        $('#app-dialog').close(); editor.cm.focus();
      });
      if (isImage) $('#local-image').addEventListener('click', () => { $('#app-dialog').close(); $('#image-input').value = ''; $('#image-input').click(); });
      $('#insert-url').focus();
    });
  }
  function confirmDelete(id) {
    const doc = state.documents.find((item) => item.id === id);
    showDialog('删除这份文档？', '<div class="dialog-body"><p>将从当前保存位置删除「<strong>' + escapeHTML(doc.title) + '</strong>」。已下载的文件不受影响。</p></div><div class="dialog-buttons"><button class="button button-outline" id="cancel-delete">保留文档</button><button class="button button-primary" id="confirm-delete">删除文档</button></div>', () => {
      $('#cancel-delete').addEventListener('click', () => $('#app-dialog').close());
      $('#confirm-delete').addEventListener('click', () => {
        state.documents = state.documents.filter((item) => item.id !== id);
        $('#app-dialog').close();
        if (state.activeId === id) {
          const next = folderDocuments(state.activeFolderId)[0];
          if (next) selectDocument(next.id);
          else showEmptyFolder(state.activeFolderId);
        }
        else { updateDocumentList(); persist(); }
        toast('文档已删除');
      });
      $('#cancel-delete').focus();
    });
  }
  function applyTheme() {
    const dark = state.theme === 'dark';
    document.body.classList.toggle('dark', dark);
    $('#theme-button').innerHTML = icon(dark ? 'sun' : 'moon');
    $('#theme-button').setAttribute('aria-label', dark ? '切换浅色外观' : '切换深色外观');
    $('#theme-button').title = dark ? '切换浅色外观' : '切换深色外观';
  }
  function bindEvents() {
    MoyeImages.bind(editor.cm, () => { clearTimeout(renderTimer); renderMarkdown(); });
    MoyeDrawio.bind();
    $('#markdown-preview').addEventListener('click', (event) => {
      const img = event.target.closest('img[data-type="drawio"]');
      if (!img || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      editDrawio(img);
    });
    $('#markdown-preview').addEventListener('keydown', (event) => {
      const img = event.target.closest('img[data-type="drawio"]');
      if (!img || !['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      editDrawio(img);
    });
    $$('.nav-item').forEach((button) => button.addEventListener('click', () => setView(button.dataset.view)));
    $('.sidebar .brand').addEventListener('click', (event) => { event.preventDefault(); setView('editor'); });
    ['#new-document', '#sidebar-new', '#empty-new-document'].forEach((selector) => $(selector).addEventListener('click', () => createDocument()));
    window.addEventListener('focus', () => checkFolderRead(activeFolder()));
    $('#retry-local-folder').addEventListener('click', async event => {
      const button = event.currentTarget;
      const folder = activeFolder();
      if (!folder || !destination?.canRetry(folder)) return;
      button.disabled = true;
      try {
        await destination.retry(folder);
        await flushDirectory();
        await MoyeAccount.reopen();
      } catch (error) { toast(error.message,true); }
      finally { button.disabled = false; }
    });
    $('#new-folder').addEventListener('click', () => showFolderForm());
    $('#move-document').addEventListener('click', () => { if (activeDoc()) showMoveDocument(activeDoc().id); });
    $('#mobile-library-button').addEventListener('click', () => setLibraryOpen(!document.body.classList.contains('library-open')));
    ['#close-library', '#library-backdrop'].forEach((selector) => $(selector).addEventListener('click', () => setLibraryOpen(false)));
    $('#open-file').addEventListener('click', () => chooseFile());
    $('#format-guide').addEventListener('click', () => {
      showDialog('欢迎使用墨页', `
        <div class="guide-panes">
          <section class="guide-pane"><label for="guide-source">Markdown 源码</label>
            <textarea id="guide-source" spellcheck="false"></textarea></section>
          <section class="guide-pane" aria-labelledby="guide-preview-title"><h3 id="guide-preview-title">HTML 实时预览</h3>
            <article class="markdown-content format-guide-content" tabindex="0"></article></section>
        </div>`, () => {
        const preview = $('.format-guide-content');
        const source = CodeMirror.fromTextArea($('#guide-source'), { mode: 'gfm', lineWrapping: true, tabSize: 2, viewportMargin: 20 });
        const sourceScroll = source.getScrollerElement();
        let syncingTo = null;
        function syncPanes(from, to) {
          const range = from.scrollHeight - from.clientHeight;
          if (range <= 0) return;
          const fraction = Math.max(0, Math.min(1, from.scrollTop / range));
          const target = to === preview ? preview : sourceScroll;
          const targetPosition = fraction * (target.scrollHeight - target.clientHeight);
          syncingTo = {element:target, position:targetPosition, frames:2};
          target.scrollTop = targetPosition;
        }
        function shouldIgnore(element) {
          if (!syncingTo || syncingTo.element !== element) return false;
          if (Math.abs(element.scrollTop - syncingTo.position) < 1) {
            if (--syncingTo.frames <= 0) syncingTo = null;
            return true;
          }
          syncingTo = null;
          return false;
        }
        source.on('scroll', () => {
          if (shouldIgnore(sourceScroll)) return;
          syncPanes(sourceScroll, preview);
        });
        preview.addEventListener('scroll', () => {
          if (shouldIgnore(preview)) return;
          syncPanes(preview, sourceScroll);
        }, {passive:true});
        const render = () => {
          const previous = sourceScroll.scrollTop / Math.max(1, sourceScroll.scrollHeight - sourceScroll.clientHeight);
          displayPreview(preview, markdownFragment(marked.parse(source.getValue(), {gfm: true, breaks: true})));
          const position = previous * (preview.scrollHeight - preview.clientHeight);
          syncingTo = {element:preview, position, frames:2};
          preview.scrollTop = position;
        };
        source.on('changes', foldImageData);
        source.on('change', render);
        source.setValue([
          welcome.replace('你的本地 Markdown 工作空间', '你的私有 Markdown 工作空间，支持云端和本地目录，同时兼顾便捷与隐私性').trimEnd(),
          '## 字体样式',
          '上标用一对 `^`，下标用一对 `^^`。例如，`x^2^` 显示为 x^2^，`H^^2^^O` 显示为 H^^2^^O。',
          '## 对齐方式',
          '在工具栏选择对齐方式，即可设置当前行或所选段落。下面四段分别演示不同的排版效果。',
          '::: left\n左对齐 · 今天的会议记录\n:::',
          '::: center\n居中 · 十二月读书会\n:::',
          '::: right\n右对齐 · 墨页编辑部\n:::',
          '::: justify\n两端对齐适合较长的正文。浏览器会随窗口宽度自动换行，让段落左右两侧的文字都贴近边缘。试着在左侧多写几句，观察右侧预览中每一行的间距如何变化。\n:::',
          '## 时间线',
          '用 `::` 开始一个节点。试着把「功能开发」前的 `[doing]` 改成 `[done]`，观察节点状态的变化。',
          timelineTemplate,
          '## 列表',
          '点击列表按钮可切换当前行或选中行的类型，再点同一种列表即可转回正文。按 Tab 增加缩进；有缩进时按删除键可减少一级。移动列表项时，子项随之移动。',
          '有序列表每三级循环使用 `1.`、`a.`、`i.`，无序列表依次使用 `-`、`+`、`*`。',
          '**说明**',
          '- 无序列表：行首使用 `-`（默认圆点）、`+`（空心圆）、`*`（实心方块）',
          '- 有序列表：行首使用阿拉伯数字、罗马数字 `I.`、字母 `a.`、汉字 `一.` 加点',
          '',
          '**示例**',
          '',
          '```markdown',
          '- 无序列表项 一 `默认`',
          '- 无序列表项 二',
          '  - 无序列表2.1',
          '  - 无序列表2.2',
          '- 无序列表项 三',
          '  + 无序列表3.1 `空心圆`',
          '  + 无序列表3.1',
          '- 无序列表四',
          '  * 无序列表4.1 `实心方块`',
          '  * 无序列表4.2',
          '',
          '1. 有序列表项 一 `阿拉伯数字`',
          '1. 有序列表项 二',
          '   I. 有序列表项 2.1 `罗马数字`',
          '   I. 有序列表项 2.2',
          '   I. 有序列表项 2.3',
          '1. 有序列表 三',
          '   a. 有序列表3.1 `希腊字母`',
          '   a. 有序列表3.2',
          '   a. 有序列表3.3',
          '1. 有序列表 四',
          '   一. 有序列表4.1 `中文数字`',
          '   一. 有序列表4.2',
          '   一. 有序列表4.3',
          '```',
          '',
          '**效果**',
          '',
          '- 无序列表项 一 `默认`',
          '- 无序列表项 二',
          '  - 无序列表2.1',
          '  - 无序列表2.2',
          '- 无序列表项 三',
          '  + 无序列表3.1 `空心圆`',
          '  + 无序列表3.1',
          '- 无序列表四',
          '  * 无序列表4.1 `实心方块`',
          '  * 无序列表4.2',
          '',
          '1. 有序列表项 一 `阿拉伯数字`',
          '1. 有序列表项 二',
          '   I. 有序列表项 2.1 `罗马数字`',
          '   I. 有序列表项 2.2',
          '   I. 有序列表项 2.3',
          '1. 有序列表 三',
          '   a. 有序列表3.1 `希腊字母`',
          '   a. 有序列表3.2',
          '   a. 有序列表3.3',
          '1. 有序列表 四',
          '   一. 有序列表4.1 `中文数字`',
          '   一. 有序列表4.2',
          '   一. 有序列表4.3',
          '---',
          '## 带对齐功能的表格',
          '**说明**',
          '- 一种比较通用的markdown表格语法',
          '',
          '**示例**',
          '',
          '```markdown',
          '|项目（居中对齐）|价格（右对齐）|数量（左对齐）|',
          '|:-:|-:|:-|',
          '|计算机|￥1600|5|',
          '|手机机|￥12|50|',
          '```',
          '',
          '**效果**',
          '',
          '|项目（居中对齐）|价格（右对齐）|数量（左对齐）|',
          '|:-:|-:|:-|',
          '|计算机|￥1600|5|',
          '|手机机|￥12|50|',
          '---',
          '## 选项卡（Tabs）',
          '每一行 `:: 标签名` 开始一个选项卡。点击右侧的「标签二」可以查看第二页。',
          tabsTemplate,
          '---',
          drawioGuide
        ].join('\n\n') + '\n');
        requestAnimationFrame(() => source.refresh());
      });
    });
    $('#converter-open').addEventListener('click', () => chooseFile('.html,.htm,text/html'));
    $('#file-input').addEventListener('change', (event) => importFile(event.target.files[0]));
    $('#document-title').addEventListener('change', renameDocument);
    $('#document-title').addEventListener('keydown', (event) => { if (event.key === 'Enter') { renameDocument(); editor.cm.focus(); } });
    $('#save-markdown').addEventListener('click', saveMarkdown);
    $('#retry-save').addEventListener('click', () => {
      if (unreadable(activeFolder()) && destination.canRetry(activeFolder())) $('#retry-local-folder').click();
      else persist();
    });
    $('#export-html').addEventListener('click', exportHTML);
    $$('.format-toolbar [data-format]').forEach((button) => {
      button.addEventListener('mousedown', (event) => event.preventDefault());
      button.addEventListener('click', () => format(button.dataset.format));
    });
    $('#alignment-mode').addEventListener('change', event => {
      const direction = event.target.value;
      event.target.value = '';
      if (!activeDoc() || !alignmentNames[direction]) return;
      const cm = editor.cm;
      const start = cm.getCursor('from').line;
      const to = cm.getCursor('to');
      const end = to.ch === 0 && to.line > start ? to.line - 1 : to.line;
      const body = cm.getRange({line:start,ch:0}, {line:end,ch:cm.getLine(end).length}) || '对齐文本';
      const previous = start > 0 && colonBlock.exec(cm.getLine(start-1));
      if (previous && previous[5] && /^\s*:::\s*$/.test(cm.getLine(end+1) || '')) {
        cm.replaceRange('::: ' + direction, {line:start-1,ch:0}, {line:start-1,ch:previous[0].length});
      } else {
        cm.replaceRange('::: ' + direction + '\n' + body + '\n:::', {line:start,ch:0}, {line:end,ch:cm.getLine(end).length});
        cm.setSelection({line:start+1,ch:0}, {line:end+1,ch:body.split('\n').pop().length});
      }
      cm.focus();
    });
    $('#heading-level').addEventListener('change', event => {
      format('heading', Number(event.target.value));
      event.target.value = '';
    });
    for (const [id, className, label] of [
      ['sidebar-toggle', 'sidebar-collapsed', '左侧导航'],
      ['output-toggle', 'output-collapsed', ' HTML 面板']
    ]) {
      const button = document.getElementById(id);
      button.addEventListener('click', () => {
        const collapsed = document.body.classList.toggle(className);
        button.setAttribute('aria-expanded', String(!collapsed));
        button.title = (collapsed ? '展开' : '收起') + label;
        button.setAttribute('aria-label', button.title);
        refreshEditors();
      });
    }
    $('#outline-toggle').addEventListener('click', event => {
      const collapsed = $('#document-outline').classList.toggle('collapsed');
      const toggle = event.currentTarget;
      toggle.setAttribute('aria-expanded', String(!collapsed));
      toggle.title = collapsed ? '展开文档目录' : '收起文档目录';
      toggle.setAttribute('aria-label', toggle.title);
      $('#outline-list').hidden = collapsed;
      refreshEditors();
    });
    $('#preview-tab').addEventListener('click', () => setOutput('preview'));
    $('#source-tab').addEventListener('click', () => setOutput('source'));
    $('.preview-tabs').addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 'preview' : event.key === 'End' ? 'source' : (outputView === 'preview' ? 'source' : 'preview');
      setOutput(next); $(next === 'preview' ? '#preview-tab' : '#source-tab').focus();
    });
    $('#copy-output').addEventListener('click', () => { renderMarkdown(); copyText(htmlResult); });
    $('#sync-button').addEventListener('click', () => { syncScroll = !syncScroll; $('#sync-button').setAttribute('aria-pressed', String(syncScroll)); toast(syncScroll ? '已开启编辑区到预览区的同步滚动' : '已关闭同步滚动'); });
    $('#focus-button').addEventListener('click', () => { const enabled = document.body.classList.toggle('focus-mode'); $('#focus-button').setAttribute('aria-pressed', String(enabled)); refreshEditors(); });
    $('#find-button').addEventListener('click', () => { editor.cm.focus(); editor.cm.execCommand('find'); });
    $('#help-button').addEventListener('click', showHelp);
    $('#theme-button').addEventListener('click', () => { state.theme = state.theme === 'dark' ? 'light' : 'dark'; applyTheme(); persist(); });
    const folderSubmitting = () => Boolean($('#app-dialog #folder-form[inert]'));
    $('#app-dialog').addEventListener('cancel', event => { if (folderSubmitting()) event.preventDefault(); });
    $('#close-dialog').addEventListener('click', () => { if (!folderSubmitting()) $('#app-dialog').close(); });
    $('#app-dialog').addEventListener('click', (event) => { if (!folderSubmitting() && event.target === $('#app-dialog')) { const rect = event.target.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) event.target.close(); } });
    $('#html-example').addEventListener('click', () => { importedHTMLName = ''; htmlInput.setValue(exampleHTML); convertHTML(); conversionDirty = false; });
    $('#clear-html').addEventListener('click', () => {
      if (!htmlInput.getValue()) return;
      showDialog('清空 HTML 输入？', '<div class="dialog-body"><p>当前转换区的输入和结果将被清空，文档编辑区不受影响。</p></div><div class="dialog-buttons"><button id="cancel-clear" class="button button-outline">保留内容</button><button id="confirm-clear" class="button button-primary">清空</button></div>', () => {
        $('#cancel-clear').addEventListener('click', () => $('#app-dialog').close());
        $('#confirm-clear').addEventListener('click', () => { importedHTMLName = ''; htmlInput.setValue(''); convertHTML(); $('#app-dialog').close(); htmlInput.focus(); });
      });
    });
    $('#convert-html').addEventListener('click', convertHTML);
    $('#copy-markdown').addEventListener('click', () => copyText(convertHTML()));
    $('#download-converted').addEventListener('click', () => { const result = convertHTML(); if (result.trim()) { download(result, filename(importedHTMLName || '转换后的文档', '.md'), 'text/markdown'); conversionDirty = false; } });
    $('#use-converted').addEventListener('click', () => { const result = convertHTML(); if (result.trim() && createDocument(result, importedHTMLName || 'HTML 转换文档')) { conversionDirty = false; toast('已作为新文档打开'); } });
    $('#image-input').addEventListener('change', (event) => {
      const file = event.target.files[0];
      if (!file) return;
      if (!/^image\/(png|jpeg|gif|webp)$/i.test(file.type) || file.size > 2 * 1024 * 1024) { toast('请选择 2 MB 以内的 PNG、JPEG、GIF 或 WebP 图片。', true); return; }
      const reader = new FileReader();
      reader.onload = () => {
        const alt = file.name.replace(/[\[\]\\]/g, '\\$&');
        editor.cm.replaceSelection('![' + alt + '](' + reader.result + ')\n');
        toast('本地图片已嵌入文档，请留意浏览器草稿空间');
      };
      reader.onerror = () => toast('读取图片失败，请重试。', true);
      reader.readAsDataURL(file);
    });
    document.addEventListener('keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's' && !event.defaultPrevented && !$('#app-dialog').open) {
        event.preventDefault();
        if (currentView === 'html-markdown') { const result = convertHTML(); if (result.trim()) { download(result, filename(importedHTMLName || '转换后的文档', '.md'), 'text/markdown'); conversionDirty = false; } }
        else saveMarkdown();
      }
      if (event.key === 'Escape' && document.body.classList.contains('focus-mode')) { document.body.classList.remove('focus-mode'); $('#focus-button').setAttribute('aria-pressed', 'false'); refreshEditors(); }
      if (event.key === 'Escape' && !$('#app-dialog').open && document.body.classList.contains('library-open')) { setLibraryOpen(false); $('#mobile-library-button').focus(); }
    });
    let dragDepth = 0;
    document.addEventListener('dragenter', (event) => { if (Array.from(event.dataTransfer.types).includes('Files')) { event.preventDefault(); dragDepth++; document.body.classList.add('drag-active'); } });
    document.addEventListener('dragover', (event) => { if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault(); });
    document.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('drag-active'); });
    document.addEventListener('drop', (event) => {
      dragDepth = 0; document.body.classList.remove('drag-active');
      if (event.dataTransfer.files.length) { event.preventDefault(); importFile(event.dataTransfer.files[0]); if (event.dataTransfer.files.length > 1) toast('每次导入一个文件，已读取第一个文件。'); }
    });
    $('#markdown-preview').addEventListener('click', (event) => {
      if (event.defaultPrevented) return;
      const link = event.target.closest('a');
      if (link && (link.getAttribute('href') || '').startsWith('#')) {
        event.preventDefault();
        const id = link.getAttribute('href').slice(1);
        const target = Array.from($('#markdown-preview').querySelectorAll('[id]')).find((el) => el.id === id || el.id === 'user-content-' + id);
        if (target) { revealSection(target); target.scrollIntoView({ block: 'start' }); }
      }
    });
    window.addEventListener('beforeunload', (event) => {
      if (dirty && !persist()) { event.preventDefault(); event.returnValue = ''; }
      if (conversionDirty) { event.preventDefault(); event.returnValue = ''; }
    });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && dirty) persist(); });
    window.addEventListener('storage', (event) => {
      if (!destination && (event.key === STORAGE_KEY || event.key === null) && event.newValue !== knownStorageValue && !storageBlocked) {
        storageBlocked = true;
        dirty = true;
        clearTimeout(saveTimer);
        setSaveStatus('其他窗口已更新，请先下载再刷新', true);
        toast('另一窗口已更新草稿。当前内容已保留在页面中，请下载保存后再刷新。', true);
      }
    });
  }
  function openWorkspace(target) {
    const loaded = loadState(target);
    destination = target;
    state = loaded;
    dirty = false;
    lastWritten = target?.workspace && !target.catalogChanged ? JSON.stringify(state) : null;
    $('#retry-save').hidden = true;
    applyTheme();
    if (!editor) {
      makeEditor();
      bindEvents();
    } else {
      isSwitching = true;
      editor.cm.setValue(activeDoc()?.content || '');
      editor.cm.clearHistory();
      isSwitching = false;
      setView('editor');
    }
    updateDocumentList();
    $('#document-title').value = activeDoc()?.title || '';
    document.title = (activeDoc()?.title || activeFolder()?.name || '我的文档') + ' · 墨页';
    updateConverterActions();
    renderMarkdown();
    persist();
    refreshEditors();
  }
  MoyeAccount.start({
    open: openWorkspace, toast,
    flush: async () => {
      if (destination) await flushDirectory();
      else if (dirty && !persist()) throw new Error('浏览器草稿保存失败。');
    },
    canLeave: () => !conversionDirty || confirm('HTML 转换输入尚未保存。确认离开吗？'),
    leaving: () => { dirty = conversionDirty = false; clearTimeout(saveTimer); }
  }).catch(error => { $('#login-error').textContent = error.message; });
}());
