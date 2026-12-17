(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const kindName = {personal:'个人', enterprise:'企业', industry:'行业'};
  const roles = {owner:'所有者', reviewer:'审核员', editor:'投稿者', reader:'读者', remove:'移除成员'};
  const statusName = {active:'有效', superseded:'历史版本', expired:'已过期', scheduled:'待生效', archived:'已归档',
    pending:'待审核', draft:'草稿', rejected:'已退回', withdrawn:'已撤回', published:'已发布'};
  const outcomes = {accepted:'采纳', adjusted:'调整后采纳', rejected:'驳回', counterexample:'反例'};
  const fields = {
    title:['知识标题',160], scenario:['适用场景',100], summary:['解决的问题',800],
    conditions:['适用条件',4000], rule:['判断方法（Markdown）',16000], exceptions:['例外与人工复核条件',4000],
    questions:['待确认问题',4000], cases:['验证案例',6000], rule_key:['规则标识（用于识别可能冲突）',100],
  };
  const typeName = card => card.content_type === 'document' ? '经验资料' : '正式规则';
  const option = (value, label) => `<option value="${escape(value)}">${escape(label)}</option>`;
  const button = (name, label, primary = false) =>
    `<button type="button" class="button ${primary ? 'button-primary' : 'button-outline'}" data-action="${name}">${label}</button>`;
  const actions = (list) => `<div class="kb-actions">${list.join('')}</div>`;
  const link = (url, label) => {
    const parsed = new URL(url, location.href);
    return parsed.origin === location.origin && parsed.pathname === location.pathname
      ? `<a href="${escape(parsed.href)}">${escape(label)}</a>` : '';
  };
  const api = (route, query) => MoyeAccount.api('knowledge/' + route + (query ? '?' + new URLSearchParams(query) : ''));
  const post = (route, data) => MoyeAccount.api('knowledge/' + route, 'POST', data);
  const select = (name, label, items) => `<label>${label}<select name="${name}" required>${items.join('')}</select></label>`;
  const textField = (name, label, limit, value = '', required = false, area = false) => {
    const attrs = `name="${name}" maxlength="${limit}" ${required ? 'required' : ''}`;
    return `<label>${label}${area ? `<textarea ${attrs}>${escape(value)}</textarea>`
      : `<input ${attrs} value="${escape(value)}">`}</label>`;
  };
  let identity, ui, spaces = [], selected = '', generation = 0;
  let mode = 'spaces';
  let query = '', scenario = '';

  function setup(callbacks) {
    ui = callbacks;
    $('#kb-search').addEventListener('submit', event => {
      event.preventDefault();
      query = $('#kb-query').value;
      scenario = $('#kb-scenario').value;
      safe(render);
    });
    $('#kb-space').addEventListener('change', event => {
      selected = event.target.value;
      safe(render);
    });
    $('#kb-new-space').onclick = newSpace;
    $('#kb-import').onclick = importPackage;
  }

  function account(user) {
    identity = user;
    spaces = [];
    selected = query = scenario = '';
    for (const element of document.querySelectorAll('[data-knowledge-account]')) element.hidden = !user;
    const params = new URLSearchParams(location.search);
    if (user && params.has('knowledge')) {
      ui.navigate('knowledge');
      safe(() => openCard(params.get('knowledge'), params.get('version'), params.get('passage')));
    }
  }

  function show(view) {
    mode = view === 'knowledge-inbox' ? 'inbox' : 'spaces';
    safe(render);
  }

  async function safe(fn) {
    try { await fn(); }
    catch (error) { ui.toast(error.message, true); }
  }

  function bind(root, name, fn) {
    root.querySelector(`[data-action="${name}"]`)?.addEventListener('click', () => safe(fn));
  }

  function form(title, content, submit, submitLabel = '保存') {
    ui.dialog(title, `<form class="kb-form"><div class="kb-fields">${content}</div>
      <p role="alert" class="kb-error"></p><div class="kb-actions">
      <button type="submit" class="button button-primary">${submitLabel}</button></div></form>`, () => {
      const form = $('#dialog-content .kb-form');
      form.onsubmit = async event => {
        event.preventDefault();
        const submitButtons = form.querySelectorAll('button[type=submit]');
        if (form.dataset.saving) return;
        form.dataset.saving = 'true';
        submitButtons.forEach(button => button.disabled = true);
        form.querySelector('.kb-error').textContent = '';
        try { await submit(Object.fromEntries(new FormData(form)), form, event.submitter?.value); }
        catch (error) { form.querySelector('.kb-error').textContent = error.message; }
        finally { delete form.dataset.saving; submitButtons.forEach(button => button.disabled = false); }
      };
    });
  }

  function finish(message) {
    $('#app-dialog').close();
    ui.toast(message);
    safe(render);
  }

  function newSpace() {
    const choices = [option('enterprise', '企业知识库')];
    if (identity.admin) choices.push(option('industry', '行业发布空间'));
    form('新建知识空间', select('kind', '空间类型', choices) + textField('name', '空间名称', 100, '', true), async data => {
      selected = (await post('spaces', data)).id;
      finish('知识空间已创建');
    }, '新建空间');
  }

  async function render() {
    if (!identity) return;
    const turn = ++generation;
    const data = await api('spaces');
    if (turn !== generation) return;
    spaces = data.spaces;
    $('#kb-heading').textContent = mode === 'inbox' ? '待我处理' : '知识库';
    $('#kb-controls').hidden = mode === 'inbox';
    const list = $('#kb-list');
    if (mode === 'inbox') {
      const inbox = await api('inbox');
      if (turn !== generation) return;
      renderInbox(list, inbox);
      return;
    }
    const space = spaces.find(item => item.id === selected);
    if (!space) selected = '';
    $('#kb-space').innerHTML = option('', '全部知识空间') +
      spaces.map(item => option(item.id, item.name + ' · ' + kindName[item.kind])).join('');
    $('#kb-space').value = selected;
    $('#kb-query').value = query;
    $('#kb-scenario').value = scenario;
    const commands = $('#kb-space-actions');
    commands.innerHTML = actions([
      button('new', '添加内容', true), button('connect', '连接 AI'),
      ...(space && space.kind !== 'personal' ? [button('clients', 'Agent 授权')] : []),
      ...(space?.role === 'owner' && space.kind !== 'personal' ? [button('members', '空间成员')] : []),
      ...(space?.kind === 'industry' && !space.package_id && ['owner','reviewer'].includes(space.role) ? [button('export', '导出知识包')] : []),
    ]);
    if (!writable().length) commands.querySelector('[data-action=new]').hidden = true;
    bind(commands, 'new', () => addContent(space?.id));
    bind(commands, 'connect', connectAI);
    bind(commands, 'clients', () => manageClients(space));
    bind(commands, 'members', () => manageMembers(space));
    bind(commands, 'export', () => exportPackage(space));
    const response = await api('cards', {q:query, scenario, ...(selected ? {space:selected} : {})});
    if (turn !== generation) return;
    list.replaceChildren();
    appendCards(list, [...(response.drafts || []), ...response.results], query ? '没有找到匹配的内容。' : '可从已有文档收录内容，也可以直接写下一段经验。');
  }

  function appendCards(container, cards, empty) {
    if (!cards.length) {
      container.insertAdjacentHTML('beforeend', `<p class="kb-empty">${escape(empty)}</p>`);
      return;
    }
    for (const card of cards) {
      const tile = document.createElement('article');
      tile.className = 'kb-card';
      tile.innerHTML = `<p class="kb-meta">${escape(card.space_name)} · ${typeName(card)}${card.scenario ? ' · ' + escape(card.scenario) : ''} · V${card.version}
        · ${statusName[card.availability] || ''}</p><h3><button type="button">${escape(card.title)}</button></h3>
        <p>${escape(card.citation?.excerpt || card.summary || '')}</p>`;
      if (card.potential_conflicts?.length) tile.insertAdjacentHTML('beforeend', '<p class="kb-meta">有同一规则标识的其他知识，请核对适用范围。</p>');
      tile.querySelector('button').onclick = () => safe(() => openCard(card.id, card.version, query && card.citation?.passage));
      container.append(tile);
    }
  }

  function renderInbox(list, data) {
    list.innerHTML = '<h2>草稿和审核</h2><div class="kb-inbox-group"></div><h2>来源变更</h2><div class="kb-inbox-group"></div><h2>应用反馈</h2><div class="kb-inbox-group"></div>';
    const [drafts, sources, feedback] = list.querySelectorAll('.kb-inbox-group');
    appendCards(drafts, data.drafts, '没有待处理的草稿。');
    appendCards(sources, data.sources, '没有变化的来源。');
    if (!data.feedback.length) feedback.innerHTML = '<p class="kb-empty">暂无反馈。</p>';
    for (const item of data.feedback) {
      const tile = document.createElement('article');
      tile.className = 'kb-card';
      tile.innerHTML = `<p class="kb-meta">${outcomes[item.outcome]} · V${item.version} · ${item.resolution ? '已处理' : '待处理'}</p>
        <h3><button type="button">${escape(item.title)}</button></h3><p>${escape(item.note)}</p>
        ${item.result ? `<p>业务结果　${escape(item.result)}</p>` : ''}
        ${item.resolution ? `<p>处理结果　${escape(item.resolution)}</p>` : ''}
        ${item.can_resolve && !item.resolution ? button('resolve', '记录处理结论') : ''}`;
      tile.querySelector('h3 button').onclick = () => safe(() => openCard(item.card_id, item.version));
      bind(tile, 'resolve', () => form('处理知识反馈', textField('resolution', '处理结论', 4000, '', true, true), async data => {
        await post('resolve', {...data, id:item.id});
        finish('反馈已处理');
      }));
      feedback.append(tile);
    }
  }

  const writable = () => spaces.filter(space => !space.package_id && ['owner','reviewer','editor'].includes(space.role));

  function addContent(target) {
    const docs = ui.documents();
    ui.dialog('添加内容', '<div class="kb-fields">' + button('write', '写下或粘贴经验', true) +
      (docs.length ? select('document','从我的文档选择', docs.map(d => option(d.id, d.folder + ' / ' + d.title))) +
      button('import-doc', '收录所选文档') : '<p>当前没有可收录的文档。</p>') + '</div>', () => {
      const root = $('#dialog-content');
      bind(root, 'write', () => editCard({content_type:'document'}, target));
      bind(root, 'import-doc', () => ui.collect(root.querySelector('[name=document]').value, target));
    });
  }

  async function fromDocument(source, content, target) {
    spaces = (await api('spaces')).spaces;
    if (source.document_id) {
      source.document_version = (await api('source', {document_id:source.document_id})).version;
    }
    editCard({content_type:'document',title:source.title,rule:content,sources:[source]}, target);
  }

  async function openCard(id, version, passage) {
    if (!spaces.length) spaces = (await api('spaces')).spaces;
    const [card, history] = await Promise.all([
      api('card', {id, ...(version ? {version} : {}), ...(passage ? {passage} : {})}), api('history', {id})]);
    const space = spaces.find(item => item.id === card.space_id);
    const reviewer = ['owner','reviewer'].includes(space?.role) && !space?.package_id;
    const latest = history.versions[0]?.version;
    const canEdit = !space?.package_id && card.availability !== 'archived' &&
      (reviewer || space?.role === 'editor' && card.can_edit);
    const canReview = reviewer && ['draft','pending'].includes(card.status);
    const availableTargets = writable().filter(target =>
      (reviewer && card.status === 'published') && (
        card.space_kind === 'personal' && target.kind === 'enterprise' ||
        card.space_kind === 'enterprise' && target.kind === 'industry'));
    const body = `<div class="kb-detail"><p class="kb-meta">${escape(card.space_name)} · ${typeName(card)}${card.scenario ? ' · ' + escape(card.scenario) : ''}
      · V${card.version} · ${statusName[card.availability] || ''}</p>` +
      (card.citation ? '<blockquote class="kb-citation"><strong>' + escape(card.citation.section) +
        '</strong><p>' + escape(card.citation.excerpt) + '</p></blockquote>' : '') +
      '<div class="markdown-content kb-body"></div>' +
      Object.entries(fields).slice(2).filter(([key]) => key !== 'rule' && card[key]).map(([key,[label]]) =>
        `<h3>${label}</h3><div class="kb-text">${escape(card[key])}</div>`).join('') +
      `<h3>生效范围</h3><p>${escape(card.effective_on || '发布后')} 至 ${escape(card.expires_on || '长期有效')}</p>` +
      (card.package ? `<p>行业知识包 V${card.package.version} · 发布方卡片 V${card.package.card_version}</p>` : '') +
      `<h3>来源证据</h3><ul>${card.sources.map(item => `<li><strong>${escape(item.title)}</strong>
        ${escape(item.locator)} ${item.changed ? '<span class="kb-note">原文已变化或无法读取</span>' : ''}
        ${item.url ? link(item.url, '查看原文') : ''}<div class="kb-text">${escape(item.excerpt)}</div></li>`).join('')}</ul>
        ${card.related.length ? `<h3>关联知识</h3><ul>${card.related.map(item => `<li>${link(item.url, item.title + ' · V' + item.version)}</li>`).join('')}</ul>` : ''}
        ${card.review_note ? `<h3>审核意见</h3><p class="kb-text">${escape(card.review_note)}</p>` : ''}
        <div class="kb-fields">${select('version','版本记录',history.versions.map(item =>
          option(item.version, `V${item.version} · ${statusName[item.status] || item.status}`)))}</div>
        ${actions([
          ...(canEdit ? [button('edit', card.status === 'published' ? '编辑新版本' : '继续编辑', true)] : []),
          ...(canReview ? [button('publish', card.space_kind === 'personal' ? '发布到个人库' : '审核发布', true),button('reject', '退回')] : []),
          ...(card.status === 'published' ? [button('feedback', '提交反馈'), button('cite', '复制版本链接')] : []),
          ...(availableTargets.length ? [button('contribute', '贡献到上一级')] : []),
          ...(reviewer && ['active','expired','scheduled'].includes(card.availability) ? [button('archive', '归档')] : []),
        ])}</div>`;
    ui.dialog(card.title, body, () => {
      const root = $('#dialog-content');
      root.querySelector('.kb-body').append(ui.markdown(card.rule));
      const selectVersion = root.querySelector('[name=version]');
      selectVersion.value = card.version;
      selectVersion.onchange = () => safe(() => openCard(id, selectVersion.value));
      bind(root, 'edit', async () => {
        if (latest !== card.version && !confirm('此卡片已有更新的版本。要以最新内容为基础编辑吗？')) return;
        const source = latest === card.version ? card : await api('card', {id, version:latest});
        editCard({...source, base_version:latest}, source.space_id);
      });
      bind(root, 'cite', async () => {
        await navigator.clipboard.writeText(card.url);
        ui.toast('已复制知识版本链接');
      });
      bind(root, 'publish', () => reviewCard(card, 'publish'));
      bind(root, 'reject', () => reviewCard(card, 'reject'));
      bind(root, 'feedback', () => sendFeedback(card));
      bind(root, 'contribute', () => contributeCard(card, availableTargets));
      bind(root, 'archive', async () => {
        if (!confirm('归档后，Agent 将从当前知识检索中移除此卡片。确认归档？')) return;
        await post('archive', {card_id:id,version:card.version});
        finish('知识卡已归档');
      });
    });
  }

  function sourcesHTML(sources, list) {
    list.innerHTML = sources.map((source, i) => `<fieldset data-evidence class="kb-evidence"><legend>证据 ${i + 1}</legend>
      ${textField('source_title', '来源标题', 255, source.title, true)}
      ${textField('source_locator', '章节或位置', 200, source.locator)}
      ${textField('source_excerpt', '原文摘录', 4000, source.excerpt, true, true)}
      <input name="source_doc" type="hidden" data-version="${escape(source.document_version || '')}" value="${escape(source.document_id)}">
      ${button('remove-source', '移除这条证据')}</fieldset>`).join('');
    for (const item of list.querySelectorAll('[data-evidence]')) bind(item, 'remove-source', () => {
      item.remove();
    });
  }

  function readSources(form) {
    return [...form.querySelectorAll('[data-evidence]')].map(item => ({
      title:item.querySelector('[name=source_title]').value,
      locator:item.querySelector('[name=source_locator]').value,
      excerpt:item.querySelector('[name=source_excerpt]').value,
      document_id:item.querySelector('[name=source_doc]').value,
      document_version:item.querySelector('[name=source_doc]').dataset.version,
    }));
  }

  function editCard(card, target, transfer) {
    const targets = transfer?.targets || writable().filter(space => !card.id || space.id === card.space_id);
    if (!targets.length) { ui.toast('暂无可投稿的知识空间。', true); return; }
    const sanitized = transfer?.original.space_kind === 'enterprise';
    const dates = ['effective_on','expires_on'].map((key, index) =>
      `<label>${index ? '失效日期' : '生效日期'}<input type="date" name="${key}" value="${escape(card[key])}"></label>`).join('');
    const evidenceChoices = transfer && !sanitized ? `<fieldset class="kb-evidence"><legend>同时共享选中的原证据摘录</legend>
      ${transfer.original.sources.map((item, index) => `<label class="kb-check"><input type="checkbox" name="evidence_choice" value="${index}">
        <span>${escape(item.title)}<small>${escape(item.excerpt.slice(0,160))}</small></span></label>`).join('')}</fieldset>` : '';
    const related = (card.related || []).map(item => item.id + ':' + item.version).join('\n');
    const relatedField = transfer ? '' : textField('related', '关联卡片（每行一个知识版本链接，或 卡片ID:版本号）', 600, related, false, true);
    const content = select('space_id','目标知识空间',targets.map(item => option(item.id,item.name))) +
      textField('rule','正文（Markdown）',8*1024*1024,card.rule,true,true) +
      textField('title','标题（可选）',160,card.title) +
      (card.sources?.length ? '<p class="kb-meta">来源 · ' + escape(card.sources[0].title) + ' ' +
        escape(card.sources[0].locator) + '</p>' : '') +
      '<details class="kb-options"><summary>发布设置与来源</summary><div class="kb-fields">' +
      select('content_type','内容类型',[option('document','经验或参考资料'),option('rule','正式规则')]) +
      Object.entries(fields).filter(([key]) => !['rule','title'].includes(key)).map(([key,[label,len]]) =>
        textField(key,label,len,card[key],false,len > 400)).join('') + dates + relatedField +
      evidenceChoices + '<div class="kb-source-fields"></div>' + button('add-source','添加证据') + '</div></details>' +
      (sanitized ? '<label class="kb-check"><input type="checkbox" name="sanitized" required>已复核卡片与证据，适合跨企业共享</label>' : '') +
      (!transfer ? '<label class="kb-check" data-sharing><input type="checkbox" name="share_confirm">已核对正文和来源，适合共享到所选知识库</label>' : '');
    form(transfer ? '贡献知识草稿' : card.id ? '编辑知识版本' : '加入知识库', content, async (data, form, action) => {
      const related = (data.related || '').split(/\n/).map(line => line.trim()).filter(Boolean).map(line => {
        if (line.includes('?')) {
          const params = new URL(line, location.href).searchParams;
          return {id:params.get('knowledge'), version:Number(params.get('version'))};
        }
        const [id, version] = line.split(':');
        return {id, version:Number(version)};
      });
      const sources = readSources(form);
      const space = spaces.find(item => item.id === data.space_id);
      if (space?.kind !== 'personal' && !transfer &&
          !form.querySelector('[name=share_confirm]').checked) {
        throw new Error('请确认卡片和证据适合向该共享空间发布。');
      }
      const result = transfer
        ? await post('contribute', {...data, sources, card_id:transfer.original.id, version:transfer.original.version,
          evidence_indexes:new FormData(form).getAll('evidence_choice').map(Number), sanitized:data.sanitized === 'on'})
        : await post('submit', {...data, sources, related, card_id:card.id, base_version:card.base_version,
          submit_for_review:action === 'review', publish_now:action === 'publish'});
      selected = data.space_id;
      ui.navigate('knowledge');
      await openCard(result.id, result.version);
    }, transfer ? '提交审核' : '保存草稿');
    const root = $('#dialog-content');
    const list = root.querySelector('.kb-source-fields');
    const spaceInput = root.querySelector('[name=space_id]');
    if (target && targets.some(item => item.id === target)) spaceInput.value = target;
    const share = root.querySelector('[data-sharing]');
    if (share) {
      const submitAction = document.createElement('button');
      submitAction.type = 'submit';
      submitAction.className = 'button button-outline';
      root.querySelector('.kb-form .kb-actions').append(submitAction);
      function reflectTarget() {
        share.hidden = spaces.find(item => item.id === spaceInput.value)?.kind === 'personal';
        share.querySelector('input').checked = false;
        submitAction.value = share.hidden ? 'publish' : 'review';
        submitAction.textContent = share.hidden ? '发布到个人库' : '提交审核';
      }
      spaceInput.onchange = reflectTarget;
      reflectTarget();
    }
    root.querySelector('[name=content_type]').value = card.content_type || 'rule';
    sourcesHTML(card.sources || [], list);
    bind(root, 'add-source', () => {
      const saved = readSources(root);
      if (saved.length >= 12) return ui.toast('最多添加 12 条证据。', true);
      sourcesHTML([...saved, {}], list);
      list.lastElementChild.querySelector('input').focus();
    });
  }

  function contributeCard(original, targets) {
    const draft = original.space_kind === 'enterprise' ? {} : Object.fromEntries(
      Object.keys(fields).map(key => [key, original[key]]));
    draft.content_type = original.content_type;
    editCard(draft, null, {original, targets});
  }

  async function reviewCard(card, action) {
    if (action === 'publish' && card.space_kind === 'personal') {
      await post('review', {action,card_id:card.id,version:card.version});
      await openCard(card.id, card.version);
      await render();
      return;
    }
    if (action === 'publish' && card.space_kind !== 'personal' && card.content_type === 'rule') {
      const missing = ['conditions','exceptions','cases'].filter(key => !card[key]).map(key => fields[key][0]);
      if (!card.sources.length) missing.push('来源证据');
      if (missing.length) {
        ui.toast('请在发布设置中补充' + missing.join('、'), true);
        editCard({...card,base_version:card.version},card.space_id);
        $('#dialog-content .kb-options').open = true;
        return;
      }
    }
    form(action === 'publish' ? '审核发布' : '退回知识版本',
      textField('note','审核意见',2000,'',action === 'reject' || card.space_kind !== 'personal',true), async data => {
        await post('review', {...data,action,card_id:card.id,version:card.version});
        ui.toast(action === 'publish' ? '知识版本已发布' : '知识版本已退回');
        await openCard(card.id, card.version);
        safe(render);
      }, action === 'publish' ? '确认发布' : '确认退回');
  }

  function sendFeedback(card) {
    form('提交知识反馈', select('outcome','处理结果',Object.entries(outcomes).map(([id,name]) => option(id,name))) +
      textField('note','判断或调整原因',4000,'',true,true) + textField('result','实际业务结果',4000,'',false,true),
    async data => { await post('feedback', {...data,card_id:card.id,version:card.version}); finish('反馈已记录'); }, '提交反馈');
  }

  async function manageMembers(space) {
    const {members} = await api('members', {space:space.id});
    const list = members.map(member => `<li>${escape(member.name)}（${escape(member.account)}） · ${roles[member.role]}</li>`).join('');
    form('空间成员', (list ? `<ul>${list}</ul>` : '<p>空间目前由你管理。</p>') +
      textField('account','墨页账号',48,'',true) +
      select('role','角色',Object.entries(roles).filter(([key]) => key !== 'owner').map(([key,name]) => option(key,name))),
    async data => {
      if (data.role === 'remove' && !confirm('确认移除此成员的空间访问权限？')) return;
      await post('members', {...data,space_id:space.id});
      await manageMembers(space);
    });
  }

  async function connectAI() {
    const personal = spaces.find(space => space.kind === 'personal');
    const {clients} = await api('connections', {space:personal.id});
    const endpoint = new URL('mcp', location.href).href;
    const available = clients.filter(client => client.can_read);
    ui.dialog('连接 AI', '<div class="kb-fields"><p>在 PrivSeek 或其他 Agent 中添加远程 MCP 服务，选择 Streamable HTTP 和 OAuth 登录。</p>' +
      '<a class="button button-outline" href="connectors/privseek.zip" download>下载 PrivSeek 连接器</a>' +
      (['localhost','127.0.0.1','[::1]'].includes(location.hostname) ? '<p>当前是本机地址。云端 PrivSeek 请使用其可访问的 HTTPS 墨页站点下载连接器。</p>' : '') +
      '<label>MCP 服务地址<input readonly value="' + escape(endpoint) + '"></label>' +
      '<p>选择「只读知识库」，勾选可读取的库。连接后可在这里试问，核对 Agent 能引用的原文。</p>' +
      (clients.length ? select('space','管理知识库授权',spaces.map(s => option(s.id,s.name))) +
        button('manage','查看或修改授权') : '<p class="kb-empty">当前没有获得知识权限的连接。</p>') +
      (available.length ? '<form class="kb-fields" id="kb-trial">' +
        select('client','试问使用的连接',available.map(c => option(c.id,c.name))) +
        textField('question','业务问题',400,'',true) + '<button class="button button-primary">试问</button>' +
        '</form><div id="kb-trial-results" aria-live="polite"></div>' : '') + '</div>', () => {
      const root = $('#dialog-content');
      bind(root, 'manage', () => manageClients(spaces.find(s => s.id === root.querySelector('[name=space]').value)));
      const trial = root.querySelector('#kb-trial');
      if (!trial) return;
      trial.onsubmit = async event => {
        event.preventDefault();
        const results = root.querySelector('#kb-trial-results');
        const btn = trial.querySelector('button');
        btn.disabled = true;
        results.textContent = '正在检索…';
        try {
          const {results:items, empty_reason} = await api('trial',{client:trial.elements.client.value,q:trial.elements.question.value});
          const reasons = {no_spaces:'此连接尚未获准读取任何知识库。',no_active_content:'获准的知识库暂无生效内容。',no_match:'没有找到能支持此问题的依据。'};
          results.innerHTML = items.length ? items.map(item => '<article class="kb-card"><strong>' +
            link(item.citation.url, item.title + ' · V' + item.version) + '</strong><p>' + escape(item.citation.section) +
            '</p><blockquote>' + escape(item.citation.excerpt) + '</blockquote></article>').join('') : escape(reasons[empty_reason]);
        } catch (error) { results.textContent = error.message; }
        finally { btn.disabled = false; }
      };
    });
  }

  async function manageClients(space) {
    const {clients} = await api('connections', {space:space.id});
    ui.dialog('Agent 授权', `<div class="kb-detail"><p>${escape(space.name)}</p>
      ${clients.length ? '<ul></ul>' : '<p>请先在 Agent 连接墨页并授权知识权限。</p>'}</div>`, () => {
      const list = $('#dialog-content ul');
      for (const client of clients) {
        const row = document.createElement('li');
        row.innerHTML = `<label class="kb-check"><input type="checkbox" ${client.allowed ? 'checked' : ''}>
          ${escape(client.name)}</label>`;
        const input = row.querySelector('input');
        input.onchange = async () => {
          input.disabled = true;
          try { await post('connections',{space_id:space.id,client_id:client.id,allowed:input.checked}); }
          catch (error) { input.checked = !input.checked; ui.toast(error.message, true); }
          finally { input.disabled = false; }
        };
        list.append(row);
      }
    });
  }

  function exportPackage(space) {
    form('导出行业知识包', textField('changes','版本说明',3000,'',true,true) +
      '<label class="kb-check"><input type="checkbox" required>已复核已发布卡片及证据，适合跨企业共享</label>', async data => {
        const result = await post('packages/export', {...data,space_id:space.id});
        const bytes = Uint8Array.from(atob(result.archive), char => char.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes],{type:'application/zip'}));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = result.filename;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        finish('行业知识包已导出');
      }, '下载 ZIP');
  }

  function importPackage() {
    form('导入行业知识包', '<label>选择知识包 ZIP<input name="package" type="file" accept=".zip" required></label>', async data => {
      if (data.package.size > 8 * 1024 * 1024) throw new Error('知识包最多 8 MiB。');
      const bytes = new Uint8Array(await data.package.arrayBuffer());
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 16384) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
      }
      const archive = btoa(binary);
      const info = await post('packages/preview', {archive});
      const changes = {added:'新增',restored:'恢复',updated:'更新',withdrawn:'撤回'};
      const labels = {...Object.fromEntries(Object.entries(fields).map(([key,[label]]) => [key,label])),
        effective_on:'生效日期', expires_on:'失效日期', related:'关联知识', sources:'来源证据'};
      const list = info.differences.map(item => {
        const details = (item.fields || []).map(key => labels[key]).filter(Boolean).join('、');
        return `<li>${changes[item.change]} · ${escape(item.title)}${details ? '（' + escape(details) + '）' : ''}</li>`;
      }).join('');
      form('确认安装知识包', `<p>${escape(info.name)} · V${info.version}
        ${info.previous ? `（已安装 V${info.previous}）` : ''}</p><p class="kb-text">${escape(info.changes)}</p>
        ${list ? `<ul>${list}</ul>` : '<p>卡片内容无变化。</p>'}`, async () => {
        selected = (await post('packages/import',{archive,preview:info.preview})).id;
        finish('行业知识包已安装');
      }, '确认安装');
    }, '预览差异');
  }

  window.MoyeKnowledge = {setup, account, show, fromDocument};
})();
