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
    server_roots:{work:{path:disk, users:[adminId]}}, oauth_clients:{[adminClient.client_id]:adminClient}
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
  signedIn = false} = {}) {
  let client = registeredClient;
  if (!client) {
    const registered = await request.post(base + '/oauth/register', {data:{
      client_name:clientName, redirect_uris:[callback], token_endpoint_auth_method:method, scope:scopes,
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
