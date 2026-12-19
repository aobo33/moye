(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const avatarURL = n => 'assets/avatars/' + String(n).padStart(2,'0') + '.png';
  const cloudPath = () => '/moye/doc/' + (user?.account || 'default') + '/';
  let user = null, editor, panel, busy = false;
  const hasFixedSettings = () => user?.account.toLowerCase() === 'guest';
  const guestKey = 'moye.guest';
  function guestFlag(value) {
    try {
      if (value === undefined) return sessionStorage.getItem(guestKey) === '1';
      if (value) sessionStorage.setItem(guestKey,'1'); else sessionStorage.removeItem(guestKey);
    } catch (_) { /* Offline guest editing can run without session storage. */ }
  }
  const offlineMessage = '网络连接异常，恢复后自动重试';
  const changedMessage = '登录账号已变更，请重新打开编辑器。';
  const inWorkspace = () => user && !document.body.classList.contains('at-login') && !leaving;
  let verification, checking, reconnectTimer, leaving = false, disconnected = false, nextRenewal = 0;

  function networkError() {
    if (!inWorkspace()) return Object.assign(new Error('无法连接墨页服务，请检查网络后重试。'), {network:true});
    if (!disconnected) editor.toast(offlineMessage, true);
    disconnected = true;
    if (!reconnectTimer && navigator.onLine && !document.hidden) {
      reconnectTimer = setTimeout(() => { reconnectTimer = null; checkSession(false); }, 15000);
    }
    return Object.assign(new Error(offlineMessage), {network:true});
  }

  async function request(route, method = 'GET', body, uid = user?.id || '') {
    if (location.protocol === 'file:') throw new Error('账号登录需要墨页服务。请运行项目中的「启动墨页.command」，或使用已配置服务的网站地址。');
    const payload = method === 'GET' ? undefined : JSON.stringify(body || {});
    let response;
    try {
      response = await fetch(new URL('api/' + route, location.href), {
        method, credentials:'same-origin', cache:'no-store', body:payload,
        headers:{'Content-Type':'application/json','X-Moye-Request':'1','X-Moye-User':uid}
      });
    } catch (_) { throw networkError(); }
    if ([502,503,504].includes(response.status)) throw networkError();
    if (!response.headers.get('Content-Type')?.includes('application/json')) throw new Error('此地址尚未提供墨页账号服务。可以进入游客模式，或启动墨页服务后登录。');
    const data = await response.json().catch(() => { throw networkError(); });
    if (!response.ok) throw Object.assign(new Error(data.error || '请求失败，请重试。'), {status:response.status});
    if (route === 'session' && uid && inWorkspace()) {
      if (!data.user) throw Object.assign(new Error('登录已失效，请重新登录。'), {status:401});
      if (data.user.id !== uid) throw Object.assign(new Error(changedMessage), {status:403});
    }
    return data;
  }

  function needsVerification(e) {
    return e.status === 401 || e.status === 428 || (e.status === 403 && e.message === changedMessage);
  }
  async function api(route, method = 'GET', body) {
    const uid = user?.id || '';
    try { return await request(route, method, body, uid); }
    catch (e) {
      if (!inWorkspace() || !needsVerification(e) || route === 'logout' || uid !== user.id) throw e;
      // Only replay a request rejected before dispatch. Keep its original
      // account ID and workspace revision, including after a tab switch.
      if (!await verifyIdentity(e) || uid !== user?.id) throw new DOMException('已取消验证。', 'AbortError');
      return request(route, method, body, uid);
    }
  }

  function verifyIdentity(reason) {
    if (verification) {
      if (reason.status !== 428) verification.expired(reason);
      return verification.result;
    }
    const owner = user;
    const modal = document.createElement('dialog');
    modal.id = 'verify-session';
    modal.className = 'account-panel';
    modal.setAttribute('aria-labelledby', 'verify-title');
    modal.setAttribute('aria-describedby', 'verify-note');
    modal.innerHTML = '<div class="brand-mark" aria-hidden="true">m<span>•</span></div>' +
      '<h2 id="verify-title">请重新验证身份</h2><p id="verify-note"></p>' +
      '<form class="account-form"><label for="verify-account">用户账号</label>' +
      '<input id="verify-account" class="dialog-input" readonly autocomplete="username">' +
      '<div class="password-label"><label for="verify-password">登录密码</label>' +
      '<button type="button" class="text-button" id="verify-show">显示密码</button></div>' +
      '<input id="verify-password" class="dialog-input" type="password" placeholder="请输入登录密码" autocomplete="current-password" maxlength="128" required autofocus>' +
      '<p class="account-error" role="alert"></p><button class="button button-primary" type="submit"></button>' +
      '<button class="button button-plain" type="button" id="verify-cancel">取消</button>' +
      '<button class="button button-plain" type="button" id="verify-download" hidden>下载当前文档副本</button></form>';
    document.body.append(modal);
    const password = $('#verify-password'), cancel = $('#verify-cancel'), submit = modal.querySelector('[type=submit]');
    const message = modal.querySelector('.account-error');
    $('#verify-account').value = owner.account;
    $('#verify-show').onclick = event => {
      password.type = password.type === 'password' ? 'text' : 'password';
      event.currentTarget.textContent = password.type === 'password' ? '显示密码' : '隐藏密码';
    };
    $('#verify-download').onclick = editor.downloadCopy;
    let resolve;
    const current = verification = {
      result:new Promise(done => { resolve = done; }),
      admin:reason.status === 428,
      expired(error) {
        current.admin = false;
        cancel.hidden = true;
        $('#verify-note').textContent = '登录已过期，当前编辑内容已保留。';
        submit.textContent = '重新登录并继续编辑';
        $('#verify-download').hidden = !editor.hasDraft();
        if (error.status === 403) {
          $('#verify-note').textContent = '浏览器登录账号已变更。当前内容已保留，不会保存至其他账号。';
          message.textContent = '请在其他标签页切回原账号，再返回此页。';
        }
      },
      finish(ok) {
        if (verification !== current) return;
        verification = null;
        password.value = '';
        modal.close();
        modal.remove();
        resolve(ok);
      }
    };
    if (current.admin) {
      $('#verify-note').textContent = '距上次身份验证已满 12 小时，请输入密码以继续管理员操作。';
      submit.textContent = '验证并继续';
    } else current.expired(reason);
    modal.oncancel = event => { event.preventDefault(); if (current.admin && !submit.disabled) current.finish(false); };
    modal.onkeydown = event => event.stopPropagation();
    cancel.onclick = () => current.finish(false);
    modal.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = cancel.disabled = true;
      message.textContent = '';
      try {
        const pending = request('session/reauth','POST',{account:owner.account,password:password.value},owner.id);
        password.value = '';
        const result = await pending;
        if (result.user.id !== owner.id) throw new Error(changedMessage);
        nextRenewal = Date.now() + 3600000;
        current.finish(true);
        recovered();
      } catch (e) {
        if (e.status === 403 && verification === current) {
          current.expired(e);
          if (e.message !== changedMessage) message.textContent = e.message;
        }
        else message.textContent = e.network ? '网络连接异常，请恢复后重新输入密码。' : e.message;
        password.focus();
      } finally { submit.disabled = cancel.disabled = false; }
    };
    modal.showModal();
    return current.result;
  }

  function recovered() {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    if (disconnected) {
      disconnected = false;
      editor.retrySave();
    }
  }
  async function checkSession(active) {
    if (!inWorkspace() || document.hidden || checking) return;
    checking = true;
    const pending = verification;
    try {
      // Wake and connectivity probes alone must not prolong a session.
      const data = active ? await request('session/renew','POST') : await request('session');
      if (!inWorkspace()) return;
      if (active) nextRenewal = Date.now() + data.renewAfter * 1000;
      if (pending && (!pending.admin || data.verified)) pending.finish(true);
      recovered();
    } catch (e) {
      if (!inWorkspace()) return;
      if (needsVerification(e)) verifyIdentity(e);
      else if (!e.network) editor.toast(e.message,true);
    } finally { checking = false; }
  }

  function watchSession() {
    const resume = () => checkSession(true);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', resume);
    window.addEventListener('pageshow', resume);
    window.addEventListener('online', () => checkSession(false));
    window.addEventListener('offline', () => { if (inWorkspace()) networkError(); });
    const activity = () => {
      if (!verification && !disconnected && Date.now() >= nextRenewal) resume();
    };
    for (const type of ['pointerdown','keydown','input','wheel','touchstart']) {
      document.addEventListener(type, activity, {capture:true,passive:true});
    }
    // Some computers wake without firing a visibility or focus event.
    let lastTick = Date.now();
    setInterval(() => {
      const now = Date.now();
      if (now - lastTick > 90000) checkSession(false);
      lastTick = now;
    }, 60000);
  }
  async function cloud() {
    const result = await api('workspace');
    let revision = result.revision;
    return { mode:'cloud', label:cloudPath(), workspace:result.workspace, async save(workspace) {
      const next = await api('workspace','PUT',{revision, workspace}); revision = next.revision;
    }};
  }
  async function serverFolders() {
    const {folders} = await api('server-folders');
    return Promise.all(folders.map(async folder => {
      const route = 'server-folders/' + encodeURIComponent(folder.id);
      const key = 'server:' + folder.id;
      try {
        const result = await api(route);
        let revision = result.revision;
        return {key, mode:'server-local', label:folder.root, workspace:result.workspace,
          async save(workspace) { revision = (await api(route, 'PUT', {revision, workspace})).revision; },
          async remove() { await api(route, 'DELETE', {revision}); }
        };
      } catch (error) {
        if (error.status === 401 || error.status === 403) throw error;
        return {key, folder, error:error.message};
      }
    }));
  }
  async function verifySession() {
    if (!user || (await api('session')).user?.id !== user.id) throw new Error('登录已失效，请下载编辑内容并重新登录。');
  }
  async function local(handle, request, excluded) {
    const options = {mode:'readwrite'};
    let permission = await handle.queryPermission(options);
    if (permission !== 'granted' && request) permission = await handle.requestPermission(options);
    if (permission !== 'granted') throw new Error('请授权读取和保存本地目录。');
    await verifySession();
    const target = await MoyeDirectory.openLocal(handle, excluded);
    const save = target.save;
    target.save = async (...args) => { await verifySession(); await save(...args); };
    return target;
  }
  function renderIdentity() {
    $('#user-name').textContent = user?.name || '游客';
    $('#guest-avatar').hidden = !!user;
    $('#user-avatar').hidden = !user;
    if (user) $('#user-avatar').src = avatarURL(user.avatar);
    $('#user-exit').textContent = user ? '退出登录' : '返回登录';
    $('#admin-entry').hidden = $('#menu-admin').hidden = !user?.admin;
    $('#user-mcp').hidden = !user;
    MoyeKnowledge.account(user);
  }
  function dialog(title, body, wide = false) {
    if (panel.open) panel.close();
    panel.classList.toggle('wide',wide);
    panel.innerHTML = '<div class="account-heading"><h2 id="account-heading"></h2><button class="account-close" aria-label="关闭">×</button></div>' + body + '<p class="account-error" role="alert"></p>';
    $('#account-heading').textContent = title;
    panel.querySelector('.account-close').onclick = () => { if (!busy) panel.close(); };
    panel.showModal();
  }
  function error(e) {
    const message = e.name === 'NotAllowedError' ? '浏览器未授予目录权限，请重新选择并允许读写。' : e.message;
    if (panel.open) panel.querySelector('.account-error').textContent = message;
    else if (document.body.classList.contains('at-login')) $('#login-error').textContent = message;
    else editor.toast(message,true);
  }
  function guarded(fn) {
    return async event => {
      event?.preventDefault();
      if (busy) return;
      busy = true;
      try { await fn(event); }
      catch (e) { if (e.name !== 'AbortError') error(e); }
      finally { busy = false; }
    };
  }
  function setMenu(open) {
    $('#user-menu').hidden = !open;
    $('#user-button').setAttribute('aria-expanded',String(open));
  }
  function guestMessage() { editor.toast('游客模式不支持',true); }
  async function mcpConnections() {
    if (!user) return guestMessage();
    const {connections} = await api('mcp-connections');
    dialog('MCP 授权', '<p>连接地址 <code>' + esc(new URL('mcp', location.href).href) + '</code></p><ul id="mcp-connections-list"></ul>');
    const list = $('#mcp-connections-list');
    if (!connections.length) {
      list.textContent = '暂未连接 Agent。';
      return;
    }
    for (const {client_id, client_name} of connections) {
      const item = document.createElement('li');
      item.textContent = (client_name || client_id) + ' ';
      const revoke = document.createElement('button');
      revoke.textContent = '撤销授权';
      revoke.className = 'button button-outline';
      revoke.onclick = guarded(async () => {
        await api('mcp-revoke','POST',{client_id});
        await mcpConnections();
      });
      item.append(revoke);
      list.append(item);
    }
  }
  async function profile() {
    if (!user) return guestMessage();
    const current = (await api('session')).user;
    if (current?.id !== user.id) throw new Error('登录已失效，请重新登录。');
    user = current;
    renderIdentity();
    const readOnly = hasFixedSettings();
    const fields = [
      ['name','真实名称','text',80], ['email','邮箱','email',254], ['phone','手机号码','tel',32]
    ];
    const inputs = fields.map(([key,label,type,max]) =>
      '<label for="profile-' + key + '">' + label + '</label><input class="dialog-input" id="profile-' + key +
      '" name="' + key + '" type="' + type + '" maxlength="' + max + '" value="' + esc(user[key] || '') + '"' +
      (key === 'name' ? ' required' : '') + (readOnly ? ' readonly' : '') + '>');
    dialog('用户信息','<img class="profile-avatar" alt="用户头像" src="' + avatarURL(user.avatar) +
      '"><dl class="profile-data"><dt>用户账号</dt><dd>' + esc(user.account) + '</dd></dl>' +
      '<form id="profile-form" class="account-form">' + inputs.join('') +
      (readOnly ? '<p>guest 账号的用户信息仅供查看。</p>' :
        '<div class="dialog-buttons"><button class="button button-primary" type="submit">保存修改</button></div>') + '</form>');
    $('#profile-form').onsubmit = guarded(async () => {
      if (readOnly) return;
      const changes = {};
      for (const [key,value] of new FormData($('#profile-form'))) {
        if (value.trim() !== (current[key] || '')) changes[key] = value.trim();
      }
      user = (await api('profile','PUT',changes)).user;
      renderIdentity();
      panel.close();
      editor.toast('用户信息已保存');
    });
  }
  function password() {
    if (!user) return guestMessage();
    if (hasFixedSettings()) return editor.toast('guest 账号不能自行修改密码。', true);
    dialog('修改密码','<form id="password-form" class="account-form"><label for="new-password">新密码</label><input class="dialog-input" id="new-password" type="password" autocomplete="new-password" minlength="8" maxlength="128" required><label for="repeat-password">确认新密码</label><input class="dialog-input" id="repeat-password" type="password" autocomplete="new-password" required><div class="dialog-buttons"><button class="button button-primary">保存密码</button></div></form>');
    $('#password-form').onsubmit = guarded(async () => {
      if ($('#repeat-password').value !== $('#new-password').value) throw new Error('两次输入的密码不一致。');
      await api('password','PUT',{password:$('#new-password').value});
      panel.close(); editor.toast('密码已修改');
    });
  }
  async function admin() {
    if (!user?.admin) return;
    const {users} = await api('users');
    const self = users.find(u => u.id === user.id);
    if (self) { user = self; renderIdentity(); }
    dialog('后台管理','<div class="admin-tools"><strong>用户管理</strong><button id="add-user" class="button button-primary">新增用户</button></div><div class="user-table-scroll"><table class="user-table"><thead><tr>' + ['头像','用户账号','真实名称','邮箱','手机号','操作'].map(h => '<th>' + h + '</th>').join('') + '</tr></thead><tbody></tbody></table></div>',true);
    $('#add-user').onclick = () => userForm(null);
    for (const item of users) {
      const row = $('.user-table tbody').insertRow();
      row.innerHTML = '<td><img class="table-avatar" alt="" src="' + avatarURL(item.avatar) + '"></td>' + [item.account,item.name,item.email,item.phone].map(v => '<td>' + esc(v || '—') + '</td>').join('') + '<td><button class="text-button edit-user">修改</button>' + (item.admin ? '' : '<button class="text-button delete-user">删除</button>') + '</td>';
      row.querySelector('.edit-user').onclick = () => userForm(item);
      if (!item.admin) row.querySelector('.delete-user').onclick = () => {
        dialog('删除用户','<p>确认删除「' + esc(item.name) + '」（' + esc(item.account) + '）？该用户将退出登录。服务器保留其文档归档。</p><div class="dialog-buttons"><button class="button button-outline" id="cancel-user">取消</button><button class="button button-primary" id="confirm-user-delete">删除用户</button></div>');
        $('#cancel-user').onclick = guarded(admin);
        $('#confirm-user-delete').onclick = guarded(async () => { await api('users/'+item.id,'DELETE'); await admin(); });
      };
    }
  }
  function userForm(item, registering = false) {
    const info = item || {account:'',name:'',email:'',phone:'',avatar:1};
    const fields = [['account','用户账号','text',48],['name','真实名称','text',80],['email','邮箱','email',254],['phone','手机号','tel',32],['password',item ? '新密码（留空保留原密码）':'密码','password',128]];
    const back = registering ? '' : '<button id="back-users" class="account-back">‹ 返回用户列表</button>';
    dialog(registering ? '用户注册' : item ? '修改用户' : '新增用户',back + '<form class="account-form" id="user-form"><div class="account-grid">' + fields.map(([key,label,type,max]) => '<div><label for="field-' + key + '">' + label + '</label><input id="field-' + key + '" name="' + key + '" class="dialog-input" type="' + type + '" maxlength="' + max + '" value="' + esc(info[key] || '') + '" ' + (key === 'password' ? 'minlength="8" autocomplete="new-password"' : 'autocomplete="off"') + (['account','name'].includes(key) || (registering && key === 'email') || (!item && key === 'password') ? ' required' : '') + (item?.admin && key === 'account' ? ' readonly' : '') + '></div>').join('') + '</div><label>选择头像</label><div class="avatar-list" role="group" aria-label="选择头像"></div><div class="dialog-buttons"><button class="button button-primary">' + (registering ? '注册账号' : '保存用户') + '</button></div></form>');
    let avatar = info.avatar;
    const kinds = ['人物','动物','花草','山水','星空'];
    for (let i=1; i<=50; i++) {
      const button = document.createElement('button');
      button.type = 'button'; button.setAttribute('aria-label', kinds[Math.floor((i-1)/10)] + '头像 ' + i);
      button.setAttribute('aria-pressed',String(i === avatar));
      button.innerHTML = '<img alt="" src="' + avatarURL(i) + '">';
      button.onclick = () => { $('.avatar-list [aria-pressed="true"]').setAttribute('aria-pressed','false'); avatar=i; button.setAttribute('aria-pressed','true'); };
      $('.avatar-list').append(button);
    }
    if (!registering) $('#back-users').onclick = guarded(admin);
    $('#user-form').onsubmit = guarded(async () => {
      const values = Object.fromEntries(new FormData($('#user-form')));
      if (registering) {
        await api('register','POST',{...values,avatar});
        finishLoginForm(values.account, '注册成功，请使用新账号登录。');
        return;
      }
      await api(item ? 'users/'+item.id : 'users',item ? 'PUT' : 'POST',{...values,avatar});
      await admin();
    });
  }

  function finishLoginForm(account, message) {
    panel.close();
    $('#login-account').value = account;
    $('#login-password').value = '';
    $('#login-error').textContent = message;
    $('#login-password').focus();
  }
  function recoverPassword() {
    dialog('找回密码', '<form id="recover-form" class="account-form"><label for="recover-account">账号</label><input id="recover-account" class="dialog-input" autocomplete="username" maxlength="48" required><label for="recover-email">注册邮箱</label><input type="email" id="recover-email" class="dialog-input" autocomplete="email" maxlength="254" required><div class="dialog-buttons"><button class="button button-primary">发送新密码</button></div></form>');
    $('#recover-account').value = $('#login-account').value;
    $('#recover-form').onsubmit = guarded(async () => {
      const account = $('#recover-account').value.trim();
      await api('recover', 'POST', {account, email:$('#recover-email').value.trim()});
      finishLoginForm(account, '如账号与邮箱匹配，新密码将发送至注册邮箱，请查收。');
    });
  }

  async function signedIn() {
    let pref;
    try { pref = await MoyeDirectory.preference(user.id); } catch (_) { /* Cloud works without IndexedDB. */ }
    const [cloudTarget, serverTargets] = await Promise.all([cloud(), serverFolders()]);
    const library = await MoyeFolderStorage.open({userId:user.id, cloud:cloudTarget, serverTargets, local, pref, fixed:hasFixedSettings()});
    editor.open(library);
    document.body.classList.remove('at-login');
    renderIdentity();
    checkSession(true);
  }
  async function exit() {
    if (!editor.canLeave()) return;
    try { await editor.flush(); }
    catch (e) { if (!confirm(e.message + '\n仍要退出并放弃未保存的更改吗？')) return; }
    if (user) {
      try { await api('logout','POST'); } catch (e) { if (e.status !== 401 && e.status !== 403) throw e; }
    }
    leaving = true;
    guestFlag(false);
    editor.leaving();
    location.reload();
  }
  function guest() {
    user = null;
    guestFlag(true);
    document.body.classList.remove('at-login');
    editor.open(null); renderIdentity();
  }
  async function start(callbacks) {
    editor = callbacks;
    watchSession();
    panel = document.createElement('dialog');
    panel.className = 'account-panel'; panel.setAttribute('aria-labelledby','account-heading'); document.body.append(panel);
    panel.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
    $('#register-link').onclick = guarded(() => userForm(null, true));
    $('#recover-link').onclick = guarded(recoverPassword);
    $('#login-form').onsubmit = guarded(async () => {
      $('#login-error').textContent = '';
      const result = await api('login','POST',{account:$('#login-account').value.trim(),password:$('#login-password').value});
      $('#login-password').value = ''; user = result.user; guestFlag(false); await signedIn();
    });
    $('#guest-login').onclick = guarded(async () => { if (user) await api('logout','POST'); guest(); });
    $('#user-button').onclick = () => setMenu($('#user-menu').hidden);
    document.addEventListener('click',event => { if (!event.target.closest('.user-controls')) setMenu(false); });
    document.addEventListener('keydown',event => { if (event.key === 'Escape' && !$('#user-menu').hidden) { setMenu(false); $('#user-button').focus(); } });
    const actions = {'#menu-help':() => $('#help-button').click(),'#user-info':profile,'#user-password':password,'#user-mcp':mcpConnections,'#admin-entry':admin,'#menu-admin':admin,'#user-exit':exit};
    for (const [selector,fn] of Object.entries(actions)) $(selector).onclick = guarded(async () => { setMenu(false); await fn(); });
    if (guestFlag()) return guest();
    if (location.protocol === 'file:') return;
    // On launch, retry only the cookie lookup, never a submitted password.
    async function restoreLogin(retrying = false) {
      if (retrying && (busy || panel.open || !document.body.classList.contains('at-login') ||
          $('#login-account').value || $('#login-password').value)) return;
      busy = true;
      $('#login-form button[type=submit]').disabled = $('#guest-login').disabled = true;
      try {
        user = (await api('session')).user;
        if (user) await signedIn();
        $('#login-error').textContent = '';
      } catch (e) {
        if (!e.network) return error(e);
        $('#login-error').textContent = offlineMessage;
        const retry = () => restoreLogin(true);
        if (navigator.onLine) setTimeout(retry, 15000);
        else window.addEventListener('online', retry, {once:true});
      }
      finally { busy = false; $('#login-form button[type=submit]').disabled = $('#guest-login').disabled = false; }
    }
    await restoreLogin();
  }
  window.MoyeAccount = {start, reopen:signedIn, api};
})();
