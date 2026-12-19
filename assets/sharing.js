/* Document links: the signed-in owner and the anonymous reader use separate APIs. */
const MoyeSharing = (() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const api = (id, method, body) => MoyeAccount.api('shares?document=' + encodeURIComponent(id), method, body);
  const durations = '<option value="1">1 天</option><option value="7" selected>7 天</option><option value="30">30 天</option><option value="0">永久</option>';
  let currentId, timer, generation = 0;
  function mark(id, share) {
    if (id !== currentId) return;
    const button = $('#share-document');
    clearTimeout(timer);
    button.classList.toggle('sharing', !!share);
    button.title = share ? '分享中 · 管理链接' : '分享文档';
    if (share?.expires) {
      const delay = share.expires * 1000 - Date.now();
      timer = setTimeout(() => update(id, true), Math.min(2e9, Math.max(30000, delay + 500)));
    }
  }
  function update(id, force = false) {
    if (!force && currentId === id) return;
    currentId = id;
    const seq = ++generation;
    mark(id, null);
    if (id) api(id).then(({share}) => {
      if (generation === seq) mark(id, share);
    }).catch(() => {}); // Do not interrupt writing if the status indicator is offline.
  }

  function owner({doc, cloud, folders, copy, flush, dialog, toast}) {
    const modal = $('#app-dialog');
    const expired = () => !modal.open || !$('#share-form');
    const heading = '<div class="share-doc"><span data-icon="file"></span><strong></strong><span class="share-state" hidden>分享中</span></div>';
    function form(title, html) {
      dialog(title, '<form id="share-form">' + heading + html + '<div class="share-result" role="status"></div></form>');
      $('.share-doc strong').textContent = doc.title;
      return $('#share-form');
    }
    function message(text, error = false) {
      if (expired()) return;
      const line = $('.share-result');
      line.classList.toggle('error', error);
      line.textContent = text;
    }
    function guard(root, action) {
      return async event => {
        event.preventDefault();
        if (root.inert) return;
        root.inert = true;
        try { await action(); }
        catch (e) { if (root.isConnected) message(e.message, true); else toast(e.message, true); }
        finally { root.inert = false; }
      };
    }
    async function copyLink(url, generated) {
      try {
        await navigator.clipboard.writeText(url);
        message('分享链接已复制');
        if (generated) toast('分享链接已复制');
      } catch (_) {
        const input = $('#share-url');
        if (!input) return;
        input.focus(); input.select(); input.setSelectionRange(0, url.length);
        let copied = false;
        try { copied = document.execCommand('copy'); } catch (_) { /* Manual selection remains available. */ }
        message(copied ? '分享链接已复制' : '请长按或选中上方链接，手动复制。');
      }
    }
    function settings(share) {
      generation++;
      mark(doc.id, share);
      const root = form('分享文档', (share ? `
        <label class="dialog-label" for="share-url">分享链接</label>
        <div class="share-link"><input class="dialog-input" id="share-url" readonly>
          <button class="button button-outline" type="button" id="share-copy">复制链接</button></div>
        <label class="share-row">链接权限<select name="permission"><option value="view">只查看</option><option value="edit">允许编辑</option></select></label>` :
        `<fieldset><legend>链接权限</legend>
          <label class="share-choice"><input type="radio" name="permission" value="view" checked aria-label="只查看"><span>只查看<small>获得链接的人可以查看文档</small></span></label>
          <label class="share-choice"><input type="radio" name="permission" value="edit" aria-label="允许编辑"><span>允许编辑<small>获得链接的人可以修改文档内容</small></span></label>
        </fieldset>`) + `
        <label class="share-row">有效期<select name="days">${durations}</select></label>
        <p class="share-expiry" hidden></p>
        <p class="share-note"><span data-icon="info"></span>无需登录，获得链接即可访问。</p>
        <p class="share-warning" hidden>任何获得此链接的人均可修改原文档，请谨慎分享。</p>
        <div class="dialog-buttons">
          ${share ? '<button type="button" id="share-stop">停止分享</button>' : ''}
          <button class="button button-primary" type="submit">${share ? '保存设置' : '生成并复制链接'}</button>
        </div>`);
      const fields = root.elements;
      const token = share?.url.split('#')[1];
      if (share) {
        $('.share-state').hidden = false;
        $('#share-url').value = share.url;
        $('#share-copy').onclick = () => copyLink(share.url, false);
        fields.permission.value = share.permission;
        fields.days.value = String(share.days);
        $('#share-stop').onclick = guard(root, async () => {
          if (!confirm('停止分享后，所有人将无法再通过原链接访问这篇文档。确定停止分享吗？')) return;
          await api(doc.id, 'DELETE', {token});
          mark(doc.id, null);
          modal.close();
          toast('已停止分享，原链接已失效');
        });
      } else root.querySelector('[type=submit]').classList.add('share-generate');
      if (['localhost','127.0.0.1'].includes(new URL(share?.url || location.href).hostname)) {
        root.querySelector('.share-note').append(' 本机链接仅限本机访问，跨设备分享请使用在线站点。');
      }
      function describe() {
        $('.share-warning').hidden = fields.permission.value !== 'edit';
        const expiry = $('.share-expiry');
        expiry.hidden = !share;
        if (!share) return;
        const days = Number(fields.days.value);
        const end = days === share.days ? share.expires : Date.now()/1000 + days*86400;
        expiry.textContent = days ? new Date(end*1000).toLocaleString('zh-CN', {hour12:false}) + ' 到期' : '长期有效，直到停止分享';
      }
      root.onchange = describe;
      describe();
      root.onsubmit = guard(root, async () => {
        const permission = fields.permission.value, days = Number(fields.days.value);
        if (!share) await flush();
        const result = await api(doc.id, share ? 'PUT' : 'POST', {permission, days, token});
        settings(result.share);
        if (share) message('分享设置已保存，原链接保持不变');
        else await copyLink(result.share.url, true);
      });
    }
    async function open() {
      const root = form('分享文档', '<p class="share-note">正在读取分享设置…</p>');
      try {
        const result = await api(doc.id);
        if (root.isConnected && modal.open) settings(result.share);
      } catch (e) {
        if (root.isConnected) { root.querySelector('.share-note').remove(); message(e.message, true); }
      }
    }
    if (cloud) return open();
    const root = form('分享本地文档', `
      <p>当前文档保存在本地电脑。分享前需要将文档复制到云盘。</p>
      <label class="share-row">保存目录<select name="folder"></select></label>
      <label class="dialog-label" for="share-copy-name">副本名称</label>
      <input class="dialog-input" id="share-copy-name" name="title" required maxlength="255">
      <p class="share-note">本地原文件保持不变，分享后的修改仅保存到云盘副本。</p>
      <div class="dialog-buttons"><button type="button" class="button button-outline">取消</button>
        <button class="button button-primary" type="submit">复制并继续分享</button></div>`);
    const fields = root.elements;
    fields.title.value = doc.title;
    for (const folder of folders) fields.folder.add(new Option(folder.name, folder.id, false, folder.id === 'default'));
    if (!folders.length) {
      fields.folder.add(new Option('暂无云盘目录',''));
      root.querySelector('[type=submit]').disabled = true;
      message('请先新增一个云盘目录。', true);
    }
    root.querySelector('[type=button]').onclick = () => modal.close();
    root.onsubmit = guard(root, async () => {
      doc = await copy(fields.folder.value, fields.title.value.trim());
      await open();
    });
  }

  function reader({cm, replace, refresh, download, toast, outline}) {
    const body = document.body;
    const token = location.hash.slice(1);
    const mobile = matchMedia('(max-width:680px)');
    const edit = $('#shared-edit'), save = $('#shared-save'), cancel = $('#shared-cancel');
    const note = $('#shared-message'), status = $('#shared-status');
    const bar = $('#shared-notice');
    const title = $('#shared-title');
    let last, editing = false, saving = false, stopped = false, conflict = false;
    let sequence = 0, pending = false;
    const changed = () => editing && cm.getValue() !== last.content;
    const writable = () => !stopped && last?.permission === 'edit' && !conflict;
    const drawer = open => {
      body.classList.toggle('share-drawer', open);
      $('#shared-directory').setAttribute('aria-expanded', String(open));
    };
    const preview = show => {
      body.classList.toggle('share-preview', show);
      $('#share-switch-edit').setAttribute('aria-pressed', String(!show));
      $('#share-switch-preview').setAttribute('aria-pressed', String(show));
      refresh();
    };
    function buttons() {
      edit.hidden = editing || !writable();
      cancel.hidden = save.hidden = !editing;
      cancel.disabled = saving;
      save.disabled = saving || !writable();
      const locked = !editing || saving || !writable();
      if (cm.getOption('readOnly') !== locked) cm.setOption('readOnly', locked);
      $('.format-toolbar').inert = locked;
      if (locked) MoyeImages.close();
      status.textContent = saving ? '保存中…' : changed() ? '未保存' : '';
      $('#shared-download').hidden = !changed();
    }
    function notice(text, reload = false) {
      bar.hidden = !text;
      note.textContent = text;
      $('#shared-reload').hidden = !reload;
      buttons();
    }
    function mode(value) {
      editing = value;
      body.classList.toggle('share-editing', editing);
      drawer(false);
      preview(!editing);
      buttons();
      if (editing) requestAnimationFrame(() => cm.focus());
    }
    function show(data) {
      last = data;
      conflict = false;
      title.textContent = data.title;
      document.title = data.title + ' · 墨页';
      body.classList.remove('share-loading');
      notice('');
      mode(false);
      replace(data.content);
    }
    function invalid() {
      stopped = true;
      clearInterval(poll);
      if (changed()) return notice('分享链接已失效。请复制或下载尚未保存的修改。');
      mode(false);
      body.classList.add('share-loading');
      document.title = '分享链接已失效 · 墨页';
      title.textContent = '';
      $('#share-loading-text').textContent = '分享链接已失效';
      $('#share-loading-tip').textContent = '请联系文档所有者获取新的分享链接。';
      $('#share-retry').hidden = true;
      $('#app-dialog').close();
      $('#drawio-dialog').close();
      replace('');
      last = null;
    }
    async function request(payload, version) {
      const headers = {'X-Moye-Share':token, 'X-Moye-Request':'1', 'Content-Type':'application/json'};
      if (version) headers['X-Moye-Version'] = version;
      const response = await fetch('api/shared-document', {method:payload ? 'PUT' : 'GET',
        credentials:'omit', cache:'no-store', headers, body:payload ? JSON.stringify(payload) : undefined,
        signal:window.AbortSignal?.timeout?.(30000)});
      const data = await response.json();
      if (!response.ok) throw Object.assign(new Error(data.error), {status:response.status});
      return data;
    }
    function denied() {
      last.permission = 'view';
      if (!changed()) return show(last);
      notice('编辑权限已收回。请复制或下载尚未保存的修改。', true);
    }
    function mismatch() {
      conflict = true;
      notice('文档已有新版本。请先保留当前修改，再获取最新版。', true);
    }
    async function read(force = false) {
      if (saving || stopped || (pending && !force)) return;
      if (!/^[a-zA-Z0-9_-]{43}$/.test(token)) return invalid();
      const seq = ++sequence;
      pending = true;
      try {
        const data = await request(null, force ? null : last?.version);
        if (seq !== sequence) return;
        if (editing && changed()) {
          if (data.permission !== 'edit') return denied();
          if (data.version !== last.version || conflict) return mismatch();
        }
        if (force || !last || last.version !== data.version) show(data);
        else {
          last.permission = data.permission;
          if (editing && data.permission !== 'edit') denied();
          else notice('');
        }
      } catch (error) {
        if (seq !== sequence) return;
        if (error.status === 404) return invalid();
        if (!last) {
          $('#share-loading-text').textContent = '暂时无法打开文档';
          $('#share-loading-tip').textContent = '请检查网络连接后重试。';
          $('#share-retry').hidden = false;
        } else if (!conflict) notice('暂时无法检查文档更新，请检查网络。');
      } finally { if (seq === sequence) pending = false; }
    }
    async function submit() {
      if (!editing || saving || !writable()) return;
      sequence++;
      pending = false;
      saving = true;
      buttons();
      const content = cm.getValue();
      try {
        const data = await request({content, version:last.version});
        show({...last, ...data, content});
        toast('文档已保存');
      } catch (error) {
        if (error.status === 404) invalid();
        else if (error.status === 403) denied();
        else if (error.status === 409) mismatch();
        else notice(error.status ? error.message : '保存失败，请检查网络后重试。');
      } finally { saving = false; buttons(); }
    }
    edit.onclick = () => mode(true);
    save.onclick = submit;
    cancel.onclick = () => {
      if (changed() && !confirm('放弃尚未保存的修改？')) return;
      if (stopped) { editing = false; invalid(); return; }
      show(last);
      read();
    };
    $('#shared-download').onclick = () => download(last.title);
    $('#shared-reload').onclick = () => {
      if (!changed() || confirm('获取最新版将放弃当前修改，确定继续吗？')) {
        mode(false);
        replace(last.content);
        read(true);
      }
    };
    $('#share-retry').onclick = () => read(true);
    $('#share-switch-preview').onclick = () => preview(true);
    $('#share-switch-edit').onclick = () => { preview(false); cm.focus(); };
    $('#shared-directory').onclick = () => { outline(false); drawer(true); };
    $('#share-scrim').onclick = () => drawer(false);
    $('#outline-toggle').onclick = () => { if (mobile.matches) drawer(false); };
    $('#outline-list').addEventListener('click', () => drawer(false));
    const resize = () => { drawer(false); outline(false); refresh(); };
    if (mobile.addEventListener) mobile.addEventListener('change', resize);
    else mobile.addListener(resize);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') drawer(false);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's' && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        event.stopPropagation();
        submit();
      }
    }, true);
    cm.on('change', () => { if (editing) buttons(); });
    window.addEventListener('beforeunload', event => {
      if (changed()) { event.preventDefault(); event.returnValue = ''; }
    });
    window.addEventListener('hashchange', () => location.reload());
    const check = () => { if (!document.hidden) read(); };
    const poll = setInterval(check, 15000);
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
    read();
    return {submit, preview};
  }
  return {update, owner, reader};
})();
