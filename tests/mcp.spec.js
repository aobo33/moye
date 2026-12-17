const {test, expect} = require('@playwright/test');
const {spawn, execFileSync} = require('node:child_process');
const {randomBytes, createHash, randomUUID} = require('node:crypto');
const {once} = require('node:events');
const {mkdtemp, mkdir, writeFile, readFile, rm, symlink, rename, unlink} = require('node:fs/promises');
const {findPython} = require('../scripts/start-moye.cjs');
const path = require('node:path');
const os = require('node:os');

const cwd = path.resolve(__dirname, '..');
const adminPassword = randomUUID();
const initialPassword = randomUUID();
const callback = 'http://127.0.0.1:9753/oauth/callback';
const ordinaryScopes = 'workspace:read workspace:write profile:read profile:write convert';
const adminScopes = ordinaryScopes + ' admin:password';
const adminClient = {
  client_id:'moye-admin-test', client_secret:randomUUID(), client_name:'改密测试客户端',
  redirect_uris:[callback], token_endpoint_auth_method:'client_secret_basic', scope:adminScopes,
  grant_types:['authorization_code','refresh_token'], response_types:['code']
};
let root, disk, data, server, base, origin, adminId;

test.beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'moye-mcp-'));
  data = path.join(root, 'data');
  disk = path.join(root, 'library');
  await mkdir(disk);
  const env = {...process.env, MOYE_PUBLIC_BASE_URL:'', MOYE_INITIAL_ADMIN_PASSWORD:adminPassword};
  adminId = execFileSync(findPython(), ['-c',
    'import sys,server\nfrom pathlib import Path\nserver.DATA=Path(sys.argv[1])\nserver.initialize()\n' +
    'with server.database() as db: print(db.execute("SELECT id FROM users WHERE admin=1").fetchone()[0])', data
  ], {cwd, env, encoding:'utf8'}).trim();
  await writeFile(path.join(data, 'mcp.json'), JSON.stringify({
    server_roots:{work:{path:disk, users:[adminId]}}, oauth_clients:{[adminClient.client_id]:adminClient},
    skill_admin_client:adminClient.client_id
  }));
  server = spawn('node', ['scripts/start-moye.cjs', '--port', '0', '--data', data], {cwd, env});
  let stderr = '';
  server.stderr.on('data', chunk => { stderr += chunk; });
  const [output] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => { throw new Error(stderr || 'Moye service did not start.'); })
  ]);
  base = output.toString().match(/http:\/\/[^\s]+/)[0].replace(/\/$/, '');
  origin = new URL(base).origin;
});

test.afterAll(async () => {
  if (server?.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  if (root) await rm(root, {recursive:true, force:true});
});

async function authorize(request, {account = 'admin', password = adminPassword, scopes = ordinaryScopes,
  legacyAdminField = false, method = 'none', expectDenied = false, clientName = 'MCP 测试客户端', page,
  registeredClient,
  signedIn = false, selectLibrary, omitScope = false} = {}) {
  let client = registeredClient;
  if (!client) {
    const registered = await request.post(base + '/oauth/register', {data:{
      client_name:clientName, redirect_uris:[callback], token_endpoint_auth_method:method, ...(omitScope ? {} : {scope:scopes}),
      grant_types:['authorization_code', 'refresh_token'], response_types:['code']
    }});
    expect(registered.status()).toBe(201);
    client = await registered.json();
  }
  const verifier = randomBytes(32).toString('base64url');
  const state = randomUUID();
  const query = new URLSearchParams({client_id:client.client_id, response_type:'code', redirect_uri:callback,
    resource:base + '/mcp', scope:scopes, state, code_challenge_method:'S256',
    code_challenge:createHash('sha256').update(verifier).digest('base64url')});
  if (omitScope) query.delete('scope');
  let response;
  if (page) {
    let returned = false;
    await page.route(callback + '**', route => {
      returned = true;
      return route.fulfill({body:'OAuth callback received.'});
    });
    await page.goto(base + '/oauth/authorize?' + query);
    await expect(page.locator('#login-page .login-intro')).toContainText('欢迎使用墨页文档');
    await expect(page.locator('#workspace')).toHaveCount(0);
    await expect(page.locator('#login-form input[name="admin"]')).toHaveCount(0);
    if (!registeredClient) await expect(page.locator('.mcp-permissions')).not.toContainText('管理员重置账号密码');
    if (signedIn) {
      await expect(page.locator('#login-form')).toContainText('授权账号：' + account);
      await expect(page.locator('#login-password')).toHaveCount(0);
    } else {
      await page.getByLabel('用户账号').fill(account);
      await page.getByLabel('密码', {exact:true}).fill('an-incorrect-password');
      await page.getByRole('button',{name:'登录并授权',exact:true}).click();
      await expect(page.locator('#login-error')).toHaveText('账号或密码错误。');
      await expect(page.locator('#mcp-return')).toHaveCount(0);
      await page.getByLabel('用户账号').fill(account);
      await page.getByLabel('密码', {exact:true}).fill(password);
    }
    await page.getByRole('button',{name:signedIn ? '确认授权' : '登录并授权',exact:true}).click();
    if (selectLibrary) {
      await page.getByRole('checkbox',{name:selectLibrary, exact:true}).check();
      await page.getByRole('button',{name:'确认授权',exact:true}).click();
    }
    await expect(page.getByRole('heading',{name:'授权成功',exact:true})).toBeVisible();
    await expect(page).toHaveURL(base + '/oauth/consent');
    await expect(page.locator('#workspace')).toHaveCount(0);
    expect((await page.context().cookies(base + '/')).some(cookie => cookie.name === 'moye_session')).toBe(signedIn);
    expect(returned).toBe(false);
    await page.getByRole('link',{name:'返回客户端',exact:true}).click();
    await expect(page.getByText('OAuth callback received.')).toBeVisible();
    response = new URL(page.url());
  } else {
    const initiation = await request.get(base + '/oauth/authorize?' + query, {maxRedirects:0});
    expect(initiation.status()).toBe(302);
    const consent = await request.get(initiation.headers().location);
    const form = {flow:new URL(consent.url()).searchParams.get('flow'),
      csrf:(await consent.text()).match(/name="csrf" value="([^"]+)"/)[1], decision:'approve', username:account, password};
    if (legacyAdminField) form.admin = 'yes';
    const accepted = await request.post(base + '/oauth/consent', {form, headers:{origin}, maxRedirects:0});
    expect(accepted.status()).toBe(200);
    const confirmation = await accepted.text();
    if (expectDenied) {
      expect(confirmation).not.toContain('id="mcp-return"');
      return {accepted};
    }
    expect(confirmation).toContain('<h2>授权成功</h2>');
    response = new URL(confirmation.match(/id="mcp-return" href="([^"]+)"/)[1].replaceAll('&amp;', '&'));
  }
  expect(response.searchParams.get('state')).toBe(state);
  expect(response.searchParams.get('iss')).toBe(base);
  const headers = client.token_endpoint_auth_method === 'client_secret_basic'
    ? {Authorization:'Basic ' + Buffer.from(client.client_id + ':' + client.client_secret).toString('base64')} : {};
  const identity = client.token_endpoint_auth_method === 'client_secret_basic' ? {} : {client_id:client.client_id};
  const exchange = (extra = {}) => request.post(base + '/oauth/token', {headers, form:{...identity,
    grant_type:'authorization_code', code:response.searchParams.get('code'), redirect_uri:callback,
    code_verifier:verifier, resource:base+'/mcp', ...extra}});
  const issued = await exchange();
  expect(issued.ok(), issued.ok() ? undefined : await issued.text()).toBe(true);
  return {tokens:await issued.json(), client, exchange,
    refresh:value => request.post(base + '/oauth/token', {headers, form:{...identity, grant_type:'refresh_token', refresh_token:value, resource:base+'/mcp'}})};
}

async function mcp(request, access, {modern = false} = {}) {
  let id = 0;
  const version = modern ? '2026-07-28' : '2025-11-25';
  const clientInfo = {name:'moye-test', version:'1.0'};
  const headers = {Authorization:'Bearer ' + access, Accept:'application/json, text/event-stream'};
  async function rpc(method, params, notification = false) {
    const specific = modern ? {'MCP-Protocol-Version':version, 'Mcp-Method':method,
      ...(params.name ? {'Mcp-Name':params.name} : {})} : {};
    const requestParams = modern ? {...params, _meta:{
      'io.modelcontextprotocol/protocolVersion':version, 'io.modelcontextprotocol/clientInfo':clientInfo,
      'io.modelcontextprotocol/clientCapabilities':{}
    }} : params;
    const reply = await request.post(base + '/mcp', {headers:{...headers, ...specific}, data:{
      jsonrpc:'2.0', ...(notification ? {} : {id:++id}), method, params:requestParams
    }});
    if (notification) {
      expect(reply.status()).toBe(202);
      return {};
    }
    expect(reply.status(), await reply.text()).toBe(200);
    return {body:await reply.json(), headers:reply.headers()};
  }
  if (!modern) {
    const init = await rpc('initialize', {protocolVersion:version, capabilities:{}, clientInfo});
    expect(init.body.result.protocolVersion).toBe(version);
    headers['Mcp-Session-Id'] = init.headers['mcp-session-id'];
    headers['MCP-Protocol-Version'] = version;
    await rpc('notifications/initialized', {}, true);
  }
  return {async list() { return (await rpc('tools/list', {})).body.result.tools; },
    async call(name, args = {}, {error} = {}) {
      const {body} = await rpc('tools/call', {name, arguments:args});
      expect(body.error, JSON.stringify(body.error)).toBeUndefined();
      const text = body.result.content[0].text;
      if (error) {
        expect(body.result.isError).toBe(true);
        expect(text).toContain(error);
        return text;
      }
      expect(body.result.isError, body.result.isError ? text : undefined).toBe(false);
      return JSON.parse(text);
    }};
}

async function browserLogin(page) {
  await page.goto(base + '/');
  await page.locator('#login-account').fill('admin');
  await page.locator('#login-password').fill(adminPassword);
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.locator('#user-name')).toHaveText('系统管理员');
}

test('OAuth discovery, one-time code, refresh rotation and both MCP protocol versions', async ({request}) => {
  const resource = await request.get(base + '/mcp');
  expect(resource.status()).toBe(401);
  const metadataUrl = resource.headers()['www-authenticate'].match(/resource_metadata="([^"]+)"/)[1];
  expect(await (await request.get(metadataUrl)).json()).toMatchObject({resource:base + '/mcp', authorization_servers:[base]});
  const discovery = await request.get(origin + '/.well-known/oauth-authorization-server/moye');
  expect(await discovery.json()).toMatchObject({issuer:base, code_challenge_methods_supported:['S256']});

  const grant = await authorize(request, {method:'client_secret_basic'});
  expect((await grant.exchange()).status()).toBe(400);
  const legacy = await mcp(request, grant.tokens.access_token);
  const modern = await mcp(request, grant.tokens.access_token, {modern:true});
  expect((await legacy.list()).map(tool => tool.name)).toEqual((await modern.list()).map(tool => tool.name));
  expect((await legacy.list()).some(tool => tool.name.includes('delete'))).toBe(false);
  expect(await modern.call('get_profile')).toEqual({account:'admin', name:'系统管理员', email:'', phone:''});
  const next = await grant.refresh(grant.tokens.refresh_token);
  expect(next.status()).toBe(200);
  expect((await grant.refresh(grant.tokens.refresh_token)).status()).toBe(400);
  expect((await request.get(base+'/mcp',{headers:{Authorization:'Bearer '+grant.tokens.access_token}})).status()).toBe(401);
  const nextToken = (await next.json()).refresh_token;
  const revoked = await request.post(base+'/oauth/revoke',{headers:{
    Authorization:'Basic '+Buffer.from(grant.client.client_id+':'+grant.client.client_secret).toString('base64')
  }, form:{token:nextToken}});
  expect(revoked.ok()).toBe(true);
  expect((await grant.refresh(nextToken)).status()).toBe(400);
});

test('OAuth respects the resource, scopes, browser consent and admin-only reset', async ({request}) => {
  const registered = await request.post(base + '/api/register', {headers:{'X-Moye-Request':'1'}, data:{
    account:'mcp_reader', name:'独立账号', email:'mcp-reader@example.test', avatar:1, password:initialPassword
  }});
  expect(registered.ok()).toBe(true);
  const readerOptions = {account:'mcp_reader', password:initialPassword};
  const denied = await authorize(request, {...readerOptions, scopes:'admin:password', registeredClient:adminClient, expectDenied:true});
  expect(await denied.accepted.text()).toContain('仅系统管理员');
  const {tokens:ordinary} = await authorize(request, readerOptions);
  const reader = await mcp(request, ordinary.access_token);
  expect(await reader.call('get_profile')).toMatchObject({account:'mcp_reader', name:'独立账号'});
  await reader.call('update_profile',{name:'新名称', phone:'13810002000'});
  expect(await reader.call('get_profile')).toMatchObject({name:'新名称',phone:'13810002000'});
  await reader.call('admin_reset_password',{account:'admin', new_password:randomUUID()}, {error:'FORBIDDEN'});
  await reader.call('create_folder',{name:'越权目录', storage_type:'server-local',root:'work'},{error:'没有获准'});
  const {tokens:generalAdmin} = await authorize(request, {scopes:adminScopes, legacyAdminField:true});
  expect(generalAdmin.scope).not.toContain('admin:password');
  await (await mcp(request, generalAdmin.access_token)).call('admin_reset_password',
    {account:'mcp_reader', new_password:randomUUID()}, {error:'FORBIDDEN'});
  const grant = await authorize(request, {scopes:adminScopes, registeredClient:adminClient});
  expect(grant.tokens.scope).toContain('admin:password');
  const admin = await mcp(request, grant.tokens.access_token);
  const password = randomUUID();
  expect(await admin.call('admin_reset_password',{account:'mcp_reader', new_password:password})).toEqual({account:'mcp_reader',updated:true});
  expect((await request.get(base+'/mcp',{headers:{Authorization:'Bearer '+ordinary.access_token}})).status()).toBe(401);
  expect((await request.post(base+'/oauth/token',{form:{grant_type:'refresh_token',
    resource:'https://different.example/mcp', refresh_token:grant.tokens.refresh_token}})).status()).toBe(400);
  const signed = await request.post(base+'/api/login',{headers:{'X-Moye-Request':'1'},data:{account:'mcp_reader',password}});
  expect(signed.ok()).toBe(true);
});

test('cloud and server local documents share revisions and render in the browser', async ({request, page}) => {
  const {tokens} = await authorize(request, {clientName:'目录管理客户端'});
  const agent = await mcp(request, tokens.access_token);
  const cloud = await agent.call('create_folder', {name:'云端项目'});
  const local = await agent.call('create_folder', {name:'服务器项目',storage_type:'server-local',root:'work'});
  expect(local).toMatchObject({storage:'server-local', root:'work'});
  await agent.call('create_folder', {name:'无效',storage_type:'server-local',root:'../../secret'}, {error:'FORBIDDEN'});

  const cloudDoc = await agent.call('create_document',{folder_id:cloud.id,title:'共同标题',content:'# 云盘正文'});
  const localDoc = await agent.call('create_document',{folder:'服务器项目',title:'共同标题',content:'# 服务器正文'});
  await agent.call('create_document',{folder_id:local.id,title:'共同标题'},{error:'CONFLICT'});
  await agent.call('get_document',{title:'共同标题'},{error:'AMBIGUOUS_DOCUMENT'});
  await agent.call('get_document',{title:'找不到'},{error:'NOT_FOUND'});
  expect((await agent.call('list_documents',{title:'共同',limit:1})).next_offset).toBe(1);
  const localVersion = await agent.call('get_document',{document_id:localDoc.id});
  const cloudVersion = await agent.call('get_document',{document_id:cloudDoc.id});
  await agent.call('update_document',{document_id:cloudDoc.id,version:cloudVersion.version,content:'# 新云盘正文'});
  await agent.call('update_document',{document_id:cloudDoc.id,version:cloudVersion.version,content:'覆盖'},{error:'CONFLICT'});
  await agent.call('update_document',{document_id:localDoc.id,version:localVersion.version,mode:'append',content:'\n\n追加'});
  const found = await agent.call('search',{query:'共同'});
  expect(found.results.map(item => item.id)).toContain(localDoc.id);
  expect(await agent.call('fetch',{id:localDoc.id})).toMatchObject({text:'# 服务器正文\n\n追加'});
  const physical = path.join(disk, adminId, local.id);
  expect(await readFile(path.join(physical, 'current', '共同标题.md'),'utf8')).toBe('# 服务器正文\n\n追加');

  await browserLogin(page);
  await page.goto(localVersion.url);
  await expect(page.locator('#document-title')).toHaveValue('共同标题');
  await expect(page.locator('#markdown-preview h1')).toHaveText('服务器正文');
  await page.getByRole('button',{name:'修改目录：服务器项目',exact:true}).click();
  await expect(page.locator('.folder-location')).toHaveText('服务器本地目录 · work');
  await expect(page.locator('#pick-local')).toHaveCount(0);
  await page.locator('#cancel-folder').click();
  await page.locator('#markdown-editor .CodeMirror').evaluate(node => node.CodeMirror.setValue('# 网页保存'));
  await expect.poll(async () => (await agent.call('get_document',{document_id:localDoc.id})).content).toBe('# 网页保存');

  const moving = path.join(physical, 'current');
  const original = path.join(physical, 'saved-link');
  await rename(moving, original);
  await symlink(root, moving, 'dir');
  try {
    await agent.call('get_document',{document_id:localDoc.id,folder_id:local.id},{error:'存储索引的位置无效'});
    await agent.call('update_document',{document_id:localDoc.id,folder_id:local.id,version:localVersion.version,
      content:'不应写入'},{error:'存储索引的位置无效'});
    expect((await agent.call('list_documents',{title:'共同'})).unavailable_folders).toEqual([local]);
    expect((await agent.call('get_document',{document_id:cloudDoc.id})).content).toBe('# 新云盘正文');
  } finally {
    await unlink(moving);
    await rename(original, moving);
  }
  expect(await readFile(path.join(physical, 'current', '共同标题.md'),'utf8')).toBe('# 网页保存');

  const otherPassword = randomUUID();
  const registered = await request.post(base + '/api/register', {headers:{'X-Moye-Request':'1'}, data:{
    account:'mcp_other', name:'其他账号', email:'mcp-other@example.test', avatar:1, password:otherPassword
  }});
  expect(registered.ok()).toBe(true);
  const other = await authorize(request, {account:'mcp_other', password:otherPassword});
  const otherAgent = await mcp(request, other.tokens.access_token);
  expect((await otherAgent.call('list_documents', {title:'共同标题'})).documents).toEqual([]);
  await otherAgent.call('get_document', {document_id:localDoc.id, folder_id:local.id}, {error:'NOT_FOUND'});
  await otherAgent.call('get_document', {document_id:cloudDoc.id}, {error:'NOT_FOUND'});

  await page.locator('#user-button').click();
  await page.locator('#user-mcp').click();
  const connection = page.locator('#mcp-connections-list li').filter({hasText:'目录管理客户端'});
  await connection.getByRole('button',{name:'撤销授权'}).click();
  await expect.poll(async () => (await request.get(base+'/mcp',{headers:{
    Authorization:'Bearer '+tokens.access_token
  }})).status()).toBe(401);
});

test('the browser and MCP convert the same HTML and show the connection guide', async ({request, page}) => {
  const {tokens} = await authorize(request, {page, clientName:'浏览器授权客户端'});
  const agent = await mcp(request, tokens.access_token);
  const html = '<h2>测试</h2><table><tr><th>甲</th><th>乙</th></tr><tr><td colspan="2">合并</td></tr></table>' +
    '<ul><li><input type="checkbox" checked> 完成</li></ul><pre><code class="language-js">a`b</code></pre><script>throw 1</script>';
  const converted = await agent.call('html_to_markdown',{html});
  expect(converted.tables.expanded).toBe(1);
  await browserLogin(page);
  await page.locator('#help-button').click();
  const headings = await page.locator('#dialog-content h3').allTextContents();
  expect(headings.indexOf('MCP服务') + 1).toBe(headings.indexOf('快捷操作'));
  await expect(page.locator('#dialog-content')).toContainText(base+'/mcp');
  await page.locator('#close-dialog').click();
  await page.locator('#new-document').click();
  await page.locator('#format-guide').click();
  await expect(page.locator('.format-guide-content')).toContainText('MCP 服务');
  await page.locator('#close-dialog').click();
  await page.locator('[data-view="html-markdown"]').click();
  await page.locator('#html-input .CodeMirror').evaluate((node, value) => node.CodeMirror.setValue(value), html);
  await page.locator('#convert-html').click();
  expect(await page.locator('#converted-markdown .CodeMirror').evaluate(node => node.CodeMirror.getValue())).toBe(converted.markdown);
});

test('an existing website session confirms MCP authorization in the same login layout', async ({request, page}) => {
  await browserLogin(page);
  await page.setViewportSize({width:390, height:760});
  const {tokens} = await authorize(request, {page, signedIn:true, scopes:adminScopes, clientName:'已登录测试客户端'});
  expect(tokens.scope).not.toContain('admin:password');
  const agent = await mcp(request, tokens.access_token);
  expect(await agent.call('get_profile')).toMatchObject({account:'admin'});
});

const skillClient = 'moye-knowledge-skill';
const deviceGrant = 'urn:ietf:params:oauth:grant-type:device_code';

async function skillLogin(page, url, account, password) {
  await page.goto(url);
  await page.locator('#login-account').fill(account);
  await page.locator('#login-password').fill(password);
  await page.getByRole('button', {name:'登录并授权'}).click();
}

test('standalone Skill uses a single login and calls tools with an isolated session', async ({request, page}) => {
  const session = await mkdtemp(path.join(root, 'skill-session-'));
  function cli(args, input = '', site = base) {
    try {
      return JSON.parse(execFileSync('python3', ['skills/moye/scripts/moye.py', '--site', site,
        '--session-dir', session, ...args], {cwd, input, encoding:'utf8'}));
    } catch (error) {
      if (!error.stdout) throw error;
      return JSON.parse(error.stdout);
    }
  }

  const metadata = await (await request.get(origin + '/.well-known/oauth-authorization-server/moye')).json();
  expect(metadata.device_authorization_endpoint).toBe(base + '/oauth/device_authorization');
  expect(metadata.grant_types_supported).toContain(deviceGrant);
  expect(cli(['call', 'list_folders'], '{}').error).toBe('authorization_required');
  const pending = cli(['login', ...ordinaryScopes.split(' '), 'skill:password-request', 'knowledge:read']);
  expect(pending.status).toBe('authorization_pending');
  expect(pending.verification_uri).toContain(base + '/oauth/device?');
  expect(pending.device_code).toBeUndefined();
  await skillLogin(page, pending.verification_uri, 'admin', randomUUID());
  await expect(page.getByRole('alert')).toContainText('账号或密码错误');
  await expect(page.getByText(pending.user_code)).toBeVisible();
  await page.locator('#login-password').fill(adminPassword);
  await page.getByRole('button', {name:'登录并授权'}).click();
  await expect(page.getByRole('heading', {name:'授权成功'})).toBeVisible();
  expect(cli(['poll']).status).toBe('authorized');
  expect(cli(['call', 'list_folders'], '{}', base.replace('127.0.0.1', 'localhost')).error)
    .toBe('authorization_required');

  const call = (name, args = {}) => {
    const result = cli(['call', name], JSON.stringify(args));
    expect(result.error, JSON.stringify(result)).toBeUndefined();
    return JSON.parse(result.content[0].text);
  };
  const folder = call('create_folder', {name:'独立技能测试'});
  expect(call('list_knowledge_spaces').spaces).toMatchObject([{kind:'personal'}]);
  expect(call('list_folders').folders.some(item => item.id === folder.id)).toBe(true);
  const html = call('html_to_markdown', {html:'<h1>独立技能</h1>'});
  const document = call('create_document', {title:'独立技能周报', folder_id:folder.id, content:html.markdown});
  expect(call('list_documents', {title:'独立技能周报'}).documents.length).toBe(1);
  const read = call('get_document', {document_id:document.id});
  call('update_document', {document_id:document.id, version:read.version, content:'\n进展', mode:'append'});
  expect(call('search', {query:'独立技能周报'}).results[0].id).toBe(document.id);
  expect(call('fetch', {id:document.id}).text).toContain('进展');
  const profile = call('get_profile');
  expect(call('update_profile', {name:profile.name}).account).toBe('admin');

  const target = 'skill_reset_target';
  const registered = await request.post(base + '/api/register', {headers:{'X-Moye-Request':'1'}, data:{
    account:target, name:'技能改密测试', email:'skill-reset@sample.test', avatar:1, password:randomUUID()
  }});
  expect(registered.ok()).toBe(true);
  const reset = cli(['reset-password', target]);
  expect(reset.status).toBe('confirmation_pending');
  expect(reset.status_code).toBeUndefined();
  expect(cli(['reset-status']).status).toBe('pending');
  await page.goto(reset.verification_uri);
  await expect(page.getByText(target)).toBeVisible();
  await page.locator('#login-password').fill(adminPassword);
  const replacement = randomUUID();
  await page.locator('#new-password').fill(replacement);
  await page.getByRole('button', {name:'确认重置'}).click();
  await expect(page.getByRole('heading', {name:'密码重置成功'})).toBeVisible();
  expect(cli(['reset-status']).status).toBe('updated');
  expect((await page.goto(reset.verification_uri)).status()).toBe(400);
  const targetLogin = await request.post(base + '/api/login', {headers:{'X-Moye-Request':'1'},
    data:{account:target,password:replacement}});
  expect(targetLogin.ok()).toBe(true);

  await browserLogin(page);
  await page.locator('#user-button').click();
  await page.locator('#user-mcp').click();
  const revoked = page.waitForResponse(response => response.url().endsWith('/api/mcp-revoke'));
  await page.locator('#mcp-connections-list li').filter({hasText:'墨页知识'}).getByRole('button',{name:'撤销授权'}).click();
  expect((await revoked).ok()).toBe(true);
  expect(cli(['call', 'list_folders'], '{}').error).toBe('authorization_required');
});

test('device authorization validates scopes, expiry, replay and administrator permissions', async ({request, page}) => {
  const start = scope => request.post(base + '/oauth/device_authorization', {form:{
    client_id:skillClient, scope, resource:base + '/mcp'
  }});
  const exchange = code => request.post(base + '/oauth/token', {form:{
    grant_type:deviceGrant, client_id:skillClient, device_code:code, resource:base + '/mcp'
  }});
  expect((await (await start('admin:password')).json()).error).toBe('invalid_scope');
  const wrongResource = await request.post(base + '/oauth/device_authorization', {form:{
    client_id:skillClient, scope:'workspace:read', resource:'https://other.example/moye/mcp'
  }});
  expect((await wrongResource.json()).error).toBe('invalid_target');
  const issued = await (await start('workspace:read')).json();
  expect((await (await exchange(issued.device_code)).json()).error).toBe('authorization_pending');
  expect((await (await exchange(issued.device_code)).json()).error).toBe('slow_down');
  await skillLogin(page, issued.verification_uri_complete, 'admin', adminPassword);
  await expect(page.getByRole('heading', {name:'授权成功'})).toBeVisible();
  const result = await exchange(issued.device_code);
  expect(result.ok(), await result.text()).toBe(true);
  const token = await result.json();
  expect((await (await exchange(issued.device_code)).json()).error).toBe('expired_token');
  expect((await request.post(base + '/oauth/skill/password-reset', {
    headers:{Authorization:'Bearer ' + token.access_token}, form:{account:'admin'}
  })).status()).toBe(403);
  const refreshed = await request.post(base + '/oauth/token', {form:{
    grant_type:'refresh_token', client_id:skillClient, refresh_token:token.refresh_token, resource:base + '/mcp'
  }});
  expect(refreshed.ok(), await refreshed.text()).toBe(true);

  const denied = await (await start('workspace:read')).json();
  await page.goto(denied.verification_uri_complete);
  await page.getByRole('button', {name:'取消'}).click();
  expect((await (await exchange(denied.device_code)).json()).error).toBe('access_denied');

  const expired = await (await start('workspace:read')).json();
  execFileSync('python3', ['-c',
    'import hashlib,sqlite3,sys\nwith sqlite3.connect(sys.argv[1]) as db: db.execute("UPDATE skill_device_grants SET expires=0 WHERE device_key=?", (hashlib.sha256(sys.argv[2].encode()).hexdigest(),))',
    path.join(data, 'accounts.sqlite3'), expired.device_code], {cwd});
  expect((await (await exchange(expired.device_code)).json()).error).toBe('expired_token');

  const password = randomUUID();
  const registered = await request.post(base + '/api/register', {headers:{'X-Moye-Request':'1'}, data:{
    account:'skill_ordinary', name:'普通用户', email:'skill-ordinary@sample.test', avatar:1, password
  }});
  expect(registered.ok()).toBe(true);
  const ordinary = await (await start('skill:password-request')).json();
  await skillLogin(page, ordinary.verification_uri_complete, 'skill_ordinary', password);
  await expect(page.getByRole('alert')).toContainText('仅管理员可以申请重置密码');
});

const knowledgeScopes = ordinaryScopes + ' knowledge:read knowledge:submit knowledge:feedback';
const purchaseCard = {
  title:'销量突增时判断是否调整补货', scenario:'采购补货', summary:'识别一次性大单与持续需求增长。',
  conditions:'已有订单性质和历史销量', rule:'识别需求来源后再考虑补货。', rule_key:'异常需求复核',
  exceptions:'缺少订单性质时请求人工复核。', cases:'一次性团购先复核，重复订单核查增长是否持续。',
};

async function knowledgeWeb(context, account, password, site = base) {
  const request = context.request ?? context;
  const login = await request.post(site + '/api/login', {headers:{'X-Moye-Request':'1'}, data:{account,password}});
  expect(login.ok()).toBe(true);
  const {user} = await login.json();
  return async (route, data, status = 200) => {
    const result = await request.fetch(site + '/api/knowledge/' + route, {
      method:data === undefined ? 'GET' : 'POST',
      headers:{'X-Moye-Request':'1','X-Moye-User':user.id,'Content-Type':'application/json'}, data,
    });
    const json = await result.json();
    expect(result.status(), JSON.stringify(json)).toBe(status);
    return json;
  };
}

test('knowledge pilot shares approved revisions, isolates spaces, and records feedback', async ({request, page, playwright}) => {
  const web = await knowledgeWeb(page, 'admin', adminPassword);
  const owner = await authorize(request, {scopes:knowledgeScopes,clientName:'采购试点 Agent'});
  const agent = await mcp(request, owner.tokens.access_token);
  const {spaces:[personal]} = await agent.call('list_knowledge_spaces');
  const company = await web('spaces', {kind:'enterprise',name:'采购试点'});
  await agent.call('search_knowledge',{query:'销量',space_id:company.id},{error:'NOT_FOUND'});
  await web('connections', {space_id:company.id,client_id:owner.client.client_id,allowed:true});
  const doc = await agent.call('create_document', {
    title:'采购异常复盘试点', content:'# 异常复盘\n\n一次性团购引起销量突增。',
  });
  const {version:document_version} = await agent.call('get_document',{document_id:doc.id});
  const privateDraft = await agent.call('submit_knowledge', {...purchaseCard, space_id:personal.id,
    sources:[{document_id:doc.id,document_version,locator:'异常复盘',excerpt:'一次性团购引起销量突增。'}]});
  await agent.call('get_knowledge',{card_id:privateDraft.id,version:1},{error:'NOT_FOUND'});
  await web('review',{card_id:privateDraft.id,version:1,action:'publish'});
  await agent.call('update_document',{document_id:doc.id,version:document_version,mode:'append',content:'\n补充实际结果。'});
  expect((await web('inbox')).sources).toMatchObject([{id:privateDraft.id, sources:[{changed:true}]}]);
  const draft = await web('contribute',{...purchaseCard,card_id:privateDraft.id,version:1,space_id:company.id,evidence_indexes:[0]});
  await agent.call('get_knowledge',{card_id:draft.id,version:1},{error:'NOT_FOUND'});
  await page.goto(base + '/?doc='+doc.id);
  await page.getByRole('button',{name:'加入知识库',exact:true}).click();
  await expect(page.getByLabel('正文（Markdown）')).toContainText('一次性团购引起销量突增');
  await expect(page.locator('.kb-options')).not.toHaveAttribute('open','');
  await page.locator('#close-dialog').click();
  await page.locator('#markdown-editor .CodeMirror').evaluate(node => {
    const cm = node.CodeMirror;
    cm.setSelection({line:2,ch:0},{line:2,ch:cm.getLine(2).length});
  });
  await page.getByRole('button',{name:'加入知识库',exact:true}).click();
  await expect(page.getByLabel('正文（Markdown）')).toHaveValue('一次性团购引起销量突增。');
  await page.getByRole('button',{name:'发布到个人库'}).click();
  await expect(page.locator('.kb-detail')).toContainText('有效');
  const collected = (await web('cards?space='+personal.id)).results.find(card => card.title === '采购异常复盘试点');
  const source = (await web('card?id='+collected.id)).sources[0];
  expect(source).toMatchObject({document_id:doc.id,excerpt:'一次性团购引起销量突增。',locator:'选段 · 第 3 行'});
  expect(source.document_version).toBeTruthy();
  await page.locator('#close-dialog').click();
  await page.getByRole('button',{name:'待我处理',exact:true}).click();
  await page.locator('#kb-list .kb-card').filter({hasText:company.name})
    .getByRole('button',{name:purchaseCard.title,exact:true}).click();
  await page.getByRole('button',{name:'审核发布',exact:true}).click();
  await page.getByLabel('审核意见').fill('采购负责人已复核两类订单。');
  await page.getByRole('button',{name:'确认发布',exact:true}).click();
  await expect(page.locator('.kb-detail')).toContainText('有效');
  await page.locator('#close-dialog').click();
  await page.setViewportSize({width:320,height:780});
  await expect.poll(() => page.locator('.app-header').evaluate(header => header.scrollWidth <= header.clientWidth))
    .toBe(true);
  const found = await agent.call('search_knowledge',{query:'这周销量突增是否提高补货量',space_id:company.id});
  expect(found.results).toMatchObject([{id:draft.id,version:1}]);
  expect((await agent.call('search_knowledge',{query:'单独评估采购需求',scenario:'销售',space_id:company.id})).results).toEqual([]);
  const expired = await web('submit',{...purchaseCard,space_id:company.id,title:'过期复核',expires_on:'2020-01-01',
    sources:[{title:'旧案例',excerpt:'旧流程'}]});
  await web('review',{card_id:expired.id,version:1,action:'publish',note:'旧版历史案例。'});
  expect(await agent.call('search_knowledge',{query:'过期复核',space_id:company.id})).toMatchObject({inactive_matches:['expired']});
  const alternate = await web('submit',{...purchaseCard,space_id:company.id,title:'专项复核方式',scenario:'专项补货',
    sources:[{title:'专项案例',excerpt:'专项流程'}]});
  await web('review',{card_id:alternate.id,version:1,action:'publish',note:'核对专项规则。'});
  expect((await agent.call('search_knowledge',{query:'销量突增',space_id:company.id})).results
    .find(item => item.id === draft.id).potential_conflicts).toMatchObject([{id:alternate.id}]);
  const published = await agent.call('get_knowledge',{card_id:draft.id});
  expect(published.sources[0]).toEqual({title:'采购异常复盘试点',locator:'异常复盘',excerpt:'一次性团购引起销量突增。'});

  const password = randomUUID();
  const account = 'pilot_reviewer';
  expect((await request.post(base + '/api/register', {headers:{'X-Moye-Request':'1'},data:{
    account,password,name:'采购同事',email:'pilot@example.test',avatar:1,
  }})).ok()).toBe(true);
  const peer = await authorize(request,{account,password,scopes:knowledgeScopes});
  const peerAgent = await mcp(request, peer.tokens.access_token);
  await peerAgent.call('get_knowledge',{card_id:draft.id},{error:'NOT_FOUND'});
  const peerContext = await playwright.request.newContext();
  try {
    const peerWeb = await knowledgeWeb(peerContext, account, password);
    await web('members',{space_id:company.id,account,role:'reader'});
    await peerWeb('connections',{space_id:company.id,client_id:peer.client.client_id,allowed:true});
    const cited = await peerAgent.call('get_knowledge',{card_id:draft.id});
    expect(cited.url).toBe(published.url);
    await peerAgent.call('get_knowledge',{card_id:privateDraft.id},{error:'NOT_FOUND'});
    await peerAgent.call('submit_knowledge',{...purchaseCard,space_id:company.id,sources:published.sources},{error:'FORBIDDEN'});
    const feedback = await peerAgent.call('submit_feedback',{
      card_id:draft.id,version:1,outcome:'counterexample',note:'同一客户重复订货时需区分长期合同。',
    });
    const revised = await agent.call('submit_knowledge',{...purchaseCard, space_id:company.id,
      card_id:draft.id,base_version:1,rule:'核对长期合同时，再按持续需求处理。',sources:published.sources});
    await web('review',{card_id:draft.id,version:revised.version,action:'publish',note:'已补充长期合同反例。'});
    await web('resolve',{id:feedback.id,resolution:'规则已修订。'});
    expect((await peerAgent.call('get_knowledge',{card_id:draft.id})).version).toBe(2);
    expect(await peerAgent.call('get_knowledge',{card_id:draft.id,version:1})).toMatchObject({availability:'superseded',rule:purchaseCard.rule});
    await web('members',{space_id:company.id,account,role:'remove'});
    await peerAgent.call('get_knowledge',{card_id:draft.id},{error:'NOT_FOUND'});
  } finally {
    await peerContext.dispose();
  }
});

test('industry packages preview upgrades and keep published citations and enterprise references', async ({request, playwright}) => {
  const web = await knowledgeWeb(request,'admin',adminPassword);
  const industry = await web('spaces',{kind:'industry',name:'流通采购方法'});
  const company = await web('spaces',{kind:'enterprise',name:'企业复核办法'});
  const sources = [{title:'脱敏验证案例',excerpt:'某单位一次性团购，复核后保持常规补货量。'}];
  const original = await web('submit',{...purchaseCard,space_id:industry.id,sources});
  await web('review',{card_id:original.id,version:1,action:'publish',note:'已核验并脱敏。'});
  const first = await web('packages/export',{space_id:industry.id,changes:'发布复核方法'});
  const preview = await web('packages/preview',{archive:first.archive});
  expect(preview.differences[0].change).toBe('added');
  await web('packages/import',{archive:first.archive,preview:'stale'},409);
  const installed = await web('packages/import',{archive:first.archive,preview:preview.preview});
  const {results:[imported]} = await web('cards?space='+installed.id);
  const companyDraft = await web('submit',{...purchaseCard,title:'企业专用复核方法',space_id:company.id,sources,
    related:[{id:imported.id,version:imported.version}]});
  await web('review',{card_id:companyDraft.id,version:1,action:'publish',note:'已核对企业流程。'});
  const draft = await web('submit',{...purchaseCard,space_id:industry.id,card_id:original.id,base_version:1,sources,
    rule:'同时核对长期供货合同。'});
  await web('review',{card_id:original.id,version:draft.version,action:'publish',note:'复核长期合同反例。'});
  const second = await web('packages/export',{space_id:industry.id,changes:'增加长期合同复核'});
  const upgrade = await web('packages/preview',{archive:second.archive});
  expect(upgrade).toMatchObject({previous:1,version:2,differences:[{change:'updated'}]});
  await web('packages/import',{archive:second.archive,preview:upgrade.preview});
  expect(await web('card?id='+imported.id)).toMatchObject({version:2,package:{version:2}});
  expect(await web('card?id='+imported.id+'&version=1')).toMatchObject({availability:'superseded',package:{version:1}});
  expect(await web('card?id='+companyDraft.id)).toMatchObject({title:'企业专用复核方法',related:[{id:imported.id,version:1}]});
  await web('packages/preview',{archive:first.archive},409);
  const otherInstance = spawn('node', ['scripts/start-moye.cjs', '--port', '0', '--data', path.join(root,'industry-recipient')], {
    cwd, env:{...process.env,MOYE_PUBLIC_BASE_URL:'',MOYE_INITIAL_ADMIN_PASSWORD:adminPassword},
  });
  let stderr = '';
  otherInstance.stderr.on('data', chunk => { stderr += chunk; });
  const secondContext = await playwright.request.newContext();
  try {
    const [output] = await Promise.race([
      once(otherInstance.stdout, 'data'),
      once(otherInstance, 'exit').then(() => { throw new Error(stderr || 'Second Moye service failed.'); }),
    ]);
    const otherSite = output.toString().match(/http:\/\/[^\s]+/)[0].replace(/\/$/, '');
    const recipient = await knowledgeWeb(secondContext,'admin',adminPassword,otherSite);
    const diff = await recipient('packages/preview',{archive:second.archive});
    expect(diff.previous).toBe(0);
    const received = await recipient('packages/import',{archive:second.archive,preview:diff.preview});
    const {results:[card]} = await recipient('cards?space='+received.id);
    expect(await recipient('card?id='+card.id)).toMatchObject({rule:'同时核对长期供货合同。',package:{version:2}});
    await recipient('card?id='+companyDraft.id,undefined,404);
  } finally {
    await secondContext.dispose();
    if (otherInstance.exitCode === null) {
      const exited = once(otherInstance,'exit');
      otherInstance.kill();
      await exited;
    }
  }
});


test('document collection and a read-only PrivSeek-style connection return the same pinned passage', async ({request,page}) => {
  const web = await knowledgeWeb(page,'admin',adminPassword);
  const connector = await request.get(base + '/connectors/privseek.zip');
  expect(connector.ok()).toBe(true);
  const [meta,config] = JSON.parse(execFileSync('python3',['-c',
    'import io,json,sys,zipfile; z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); ' +
    'print(json.dumps([json.loads(z.read("moye-knowledge/"+n)) for n in ["connector-meta.json","mcp.json"]]))'
  ],{input:await connector.body(),encoding:'utf8'}));
  expect(meta.server_auth.data.mcp_oauth.server_url).toBe(base + '/mcp');
  expect(config.mcpServers.moye).toMatchObject({type:'streamableHttp',url:base + '/mcp'});
  const company = await web('spaces',{kind:'enterprise',name:'采购经验试用库'});
  const {spaces} = await web('spaces');
  const personal = spaces.find(space => space.kind === 'personal');
  const privateDraft = await web('submit',{space_id:personal.id,content_type:'document',rule:'仅个人可见的采购笔记'});
  await web('review',{card_id:privateDraft.id,version:1,action:'publish'});
  await page.goto(base + '/');
  await page.getByRole('button',{name:'知识库',exact:true}).click();
  await page.getByRole('button',{name:'添加内容'}).click();
  await page.getByRole('button',{name:'写下或粘贴经验'}).click();
  const sentence = '销量翻倍时先核查订单性质，一次性团购单独复核。';
  await page.getByLabel('目标知识空间').selectOption(company.id);
  await page.getByLabel('正文（Markdown）').fill('# 十二月复盘\n\n## 采购例外\n' + sentence);
  await page.locator('[name=share_confirm]').check();
  await page.getByRole('button',{name:'保存草稿'}).click();
  await expect(page.locator('#dialog-title')).toHaveText('十二月复盘');
  await expect(page.locator('.kb-body h2')).toHaveText('采购例外');
  await page.locator('#close-dialog').click();
  await expect(page.locator('#kb-list')).toContainText('草稿');
  const draft = (await web('cards?space='+company.id)).drafts[0];

  const grant = await authorize(request,{page,signedIn:true,omitScope:true,selectLibrary:company.name,clientName:'PrivSeek 联调'});
  expect(grant.tokens.scope).toBe('knowledge:read');
  const agent = await mcp(request,grant.tokens.access_token);
  expect((await agent.call('list_knowledge_spaces')).spaces.map(s => s.id)).toEqual([company.id]);
  expect(await agent.call('search_knowledge',{query:'销量翻倍'})).toMatchObject({empty_reason:'no_active_content',results:[]});
  await agent.call('get_knowledge',{card_id:privateDraft.id},{error:'NOT_FOUND'});
  await agent.call('get_knowledge',{card_id:draft.id,version:1},{error:'NOT_FOUND'});
  await agent.call('create_document',{title:'不应写入'},{error:'FORBIDDEN'});
  await web('review',{card_id:draft.id,version:1,action:'publish',note:'复盘资料已核实'});
  const question = '这周销量翻倍，要提高补货量吗？';
  const {results:[hit]} = await agent.call('search_knowledge',{query:question});
  expect(hit).toMatchObject({id:draft.id,content_type:'document',citation:{excerpt:sentence,section:'采购例外'}});
  const generic = await agent.call('search',{query:question});
  expect(generic.results[0].url).toBe(hit.citation.url);
  expect(await agent.call('fetch',{id:generic.results[0].id})).toMatchObject({text:sentence,url:hit.citation.url});
  await page.goto(hit.citation.url);
  await expect(page.locator('.kb-citation')).toContainText(sentence);
  await page.locator('#close-dialog').click();
  await page.getByRole('button',{name:'连接 AI',exact:true}).click();
  await page.getByLabel('试问使用的连接').selectOption(grant.client.client_id);
  await page.getByLabel('业务问题',{exact:true}).last().fill(question);
  await page.getByRole('button',{name:'试问',exact:true}).click();
  await expect(page.locator('#kb-trial-results a')).toHaveAttribute('href',hit.citation.url);

  const updated = await web('submit',{space_id:company.id,card_id:draft.id,base_version:1,content_type:'document',
    rule:'销量翻倍时先区分临时订单与长期合同。'});
  await web('review',{card_id:updated.id,version:2,action:'publish',note:'复核长期合同'});
  expect((await agent.call('search_knowledge',{query:question})).results[0].version).toBe(2);
  await page.goto(hit.citation.url);
  await expect(page.locator('.kb-citation')).toContainText(sentence);
  await web('connections',{space_id:company.id,client_id:grant.client.client_id,allowed:false});
  expect((await agent.call('search_knowledge',{query:question})).empty_reason).toBe('no_spaces');
  await agent.call('get_knowledge',{card_id:draft.id,version:1},{error:'NOT_FOUND'});
});
