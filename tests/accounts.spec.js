const { test, expect } = require('@playwright/test');
const { spawn } = require('node:child_process');
const { mkdtemp, rm, readFile, readdir } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
let root, server, url;
const adminPass = require('node:crypto').randomUUID();
test.beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(),'moye-accounts-'));
  server = spawn('node',['scripts/start-moye.cjs','--port','0','--data',root],{cwd:path.resolve(__dirname,'..'),env:{...process.env,MOYE_PUBLIC_BASE_URL:'',MOYE_INITIAL_ADMIN_PASSWORD:adminPass}});
  let log = '';
  server.stderr.on('data', chunk => { log += chunk; });
  const output = await Promise.race([once(server.stdout,'data'), once(server,'exit').then(() => { throw new Error(log || 'Server closed'); })]);
  [url] = output[0].toString().match(/http:\/\/[^\s]+/);
});
test.afterAll(async () => {
  if (server?.exitCode === null) { const done=once(server,'exit'); server.kill(); await done; }
  if(root) await rm(root,{recursive:true,force:true});
});
async function login(page, account='admin', pwd=adminPass) {
  await page.goto(url);
  await page.locator('#login-account').fill(account);
  await page.locator('#login-password').fill(pwd);
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.locator('#user-name')).toBeVisible();
}
async function menu(page, action) { await page.locator('#user-button').click(); await page.locator(action).click(); }
async function addLocalFolder(page, name) {
  await page.locator('#new-folder').click();
  await page.locator('#folder-name').fill(name);
  await page.getByRole('radio',{name:'本地目录'}).check();
  await page.locator('#pick-local').click();
  await expect(page.locator('#local-path')).toContainText('已选择：');
  const selected = await page.locator('#local-path').textContent();
  await page.locator('#local-full-path').fill('/测试/' + selected.replace('已选择：',''));
  await page.locator('#save-folder').click();
  await expect(page.locator('#app-dialog')).toBeHidden();
}
async function checkFolderLocation(page, name, location) {
  await page.getByRole('button',{name:'修改目录：' + name,exact:true}).click();
  await expect(page.locator('.folder-storage')).toContainText(location);
  if (location === '云盘目录') {
    await expect(page.locator('.folder-location')).toHaveText('云盘目录');
    await expect(page.locator('.folder-location svg')).toBeVisible();
    await expect(page.locator('#folder-form')).not.toContainText('/moye/doc/');
    await expect(page.locator('#pick-local')).toHaveCount(0);
  }
  await page.locator('#cancel-folder').click();
}
async function createUser(request, name) {
  const signed=await request.post(url+'api/login',{headers:{'X-Moye-Request':'1'},data:{account:'admin',password:adminPass}});
  const {user}=await signed.json();
  const response=await request.post(url+'api/users',{headers:{'X-Moye-Request':'1','X-Moye-User':user.id},data:{account:name,name,email:'',phone:'',avatar:11,password:'test-password'}});
  expect(response.status()).toBe(200);
}
async function value(page, text) {
  await page.locator('#markdown-editor .CodeMirror').evaluate((el,t) => el.CodeMirror.setValue(t),text);
}
test('compact workspace navigation leaves room for documents and keeps all four views accessible', async ({page}) => {
  await login(page);
  const nav = page.locator('.main-nav');
  const buttons = nav.getByRole('button');
  await expect(buttons).toHaveText(['编辑','转换','知识库','待办']);
  for (const width of [1536, 1440, 1024, 681, 390, 320]) {
    await page.setViewportSize({width,height:800});
    const bounds = await buttons.evaluateAll(items => items.map(item => {
      const {top, left, right} = item.getBoundingClientRect();
      return {top, left, right, fits:item.scrollWidth <= item.clientWidth};
    }));
    expect(bounds.every((b,i) => b.top === bounds[0].top && b.fits && b.right <= width &&
      (!i || b.left >= bounds[i-1].right))).toBe(true);
    if (width > 680) {
      const top = (await nav.boundingBox()).y;
      const heading = await page.locator('.document-heading').boundingBox();
      expect(heading.y - top).toBeLessThanOrEqual(70);
      await expect(nav.locator('.icon:visible')).toHaveCount(4);
    }
  }
  await page.setViewportSize({width:1440,height:800});
  await page.locator('#sidebar-toggle').click();
  await expect(nav.locator('.nav-label:visible')).toHaveCount(0);
  await expect(nav.locator('.icon:visible')).toHaveCount(4);
  for (const title of ['HTML 转 Markdown','知识库','待我处理','Markdown 文档编辑']) {
    const entry = nav.getByTitle(title, {exact:true});
    await entry.click();
    await expect(entry).toHaveAttribute('aria-current','page');
    await expect(nav.locator('.active')).toHaveCount(1);
  }
  await page.locator('#sidebar-toggle').click();
  await expect(page.locator('#document-list')).toBeVisible();
});
test('tourist login and profile controls respect the guest boundary',async({page}) => {
  await page.goto(url);
  await expect(page.getByRole('heading',{name:'欢迎使用墨页文档'})).toBeVisible();
  await page.locator('#guest-login').click();
  await expect(page.locator('#user-name')).toHaveText('游客');
  await expect(page.locator('.main-nav').getByRole('button')).toHaveText(['编辑','转换']);
  for(const action of ['#user-info','#user-password']) {
    await menu(page,action); await expect(page.locator('#toast')).toHaveText('游客模式不支持');
  }
  await expect(page.getByRole('link',{name:/Built with Editor/})).toHaveCount(0);
  await page.locator('#user-button').click();
  await expect(page.locator('#menu-storage')).toHaveCount(0);
  await page.locator('#user-button').click();
  await checkFolderLocation(page, '默认目录', '当前浏览器');
  await expect(page.locator('#share-document')).toBeHidden();
  await expect(page.locator('#admin-entry')).toBeHidden();
  expect((await page.request.get(url+'api/workspace')).status()).toBe(401);
  expect((await page.request.get(url+'doc/default/')).status()).toBe(404);
  await expect.poll(async()=>readdir(path.join(root,'doc'))).not.toContain('default');
});
test('named guest keeps its storage location and cannot change or recover its password', async ({page, request}) => {
  await createUser(request, 'Guest');
  await login(page, 'guest', 'test-password');
  const {user} = await (await page.request.get(url + 'api/session')).json();
  await menu(page, '#user-password');
  await expect(page.locator('#toast')).toContainText('不能自行修改密码');
  await expect(page.locator('#password-form')).toHaveCount(0);
  const headers = {'X-Moye-Request':'1', 'X-Moye-User':user.id};
  await menu(page, '#user-info');
  await expect(page.locator('#profile-form input[readonly]')).toHaveCount(3);
  await expect(page.locator('#profile-form button')).toHaveCount(0);
  expect((await page.request.put(url + 'api/profile', {headers, data:{name:'新名称'}})).status()).toBe(403);
  await page.locator('.account-close').click();
  expect((await page.request.put(url + 'api/password', {headers, data:{password:'another-password'}})).status()).toBe(403);
  expect((await request.post(url + 'api/recover', {headers, data:{account:' GUEST ',email:'guest@example.com'}})).status()).toBe(403);
  await checkFolderLocation(page,'默认目录','云盘目录');
  await page.locator('#new-folder').click();
  await expect(page.locator('#folder-form input[type=radio]')).toHaveCount(0);
  await page.locator('#cancel-folder').click();

  // Simulate a legacy account whose entire library was stored locally.
  const {revision} = await (await page.request.get(url + 'api/workspace', {headers})).json();
  const cleared = await page.request.put(url + 'api/workspace', {headers, data:{
    revision, workspace:{version:1, folders:[], documents:[]}
  }});
  expect(cleared.ok()).toBe(true);
  await page.evaluate(async id => {
    const handle = await (await navigator.storage.getDirectory()).getDirectoryHandle('已有目录', {create:true});
    await MoyeDirectory.preference(id, {handle});
  }, user.id);
  await page.reload();
  await expect(page.locator('#user-name')).toBeVisible();
  await checkFolderLocation(page,'默认目录','已有目录');
  await page.locator('#new-folder').click();
  await expect(page.locator('.folder-storage')).toContainText('已有目录');
  await expect(page.locator('#folder-form input[type=radio]')).toHaveCount(0);
});

test('administrator manages profiles, avatars, login credentials and deletion',async({page,browser}) => {
  await login(page);
  await page.locator('#admin-entry').click();
  await page.locator('#add-user').click();
  await expect(page.locator('.avatar-list img')).toHaveCount(50);
  await expect.poll(()=>page.locator('.avatar-list img').evaluateAll(img=>img.filter(i=>i.complete && i.naturalWidth>0).length)).toBe(50);
  await page.getByRole('button',{name:'山水头像 34'}).click();
  for(const [field,text] of Object.entries({account:'reader',name:'测试用户',email:'reader@example.com',phone:'13800000000',password:'test-password'})) await page.locator('#field-'+field).fill(text);
  await page.locator('#user-form button[type=submit], #user-form .dialog-buttons button').click();
  const row=page.locator('tr').filter({hasText:'测试用户'});
  await expect(row).toContainText('reader@example.com');
  expect(await readFile(path.join(root,'doc','reader','欢迎来到墨页.md'),'utf8')).toContain('## draw.io 图形');
  const ctx=await browser.newContext();
  const other=await ctx.newPage();
  try {
    await login(other,'reader','test-password');
    await expect(other.locator('#document-title')).toHaveValue('欢迎来到墨页');
    await expect(other.locator('#document-folder')).toHaveText('默认目录');
    await expect(other.locator('#admin-entry')).toBeHidden();
    await menu(other,'#user-info'); await expect(other.getByLabel('手机号码')).toHaveValue('13800000000');
    await expect(other.locator('.profile-avatar')).toHaveAttribute('src','assets/avatars/34.png');
    await other.locator('.account-close').click();
    const {user}=await (await other.request.get(url+'api/session')).json();
    expect((await other.request.get(url+'api/users',{headers:{'X-Moye-User':user.id}})).status()).toBe(403);
    await menu(other,'#user-password'); await other.locator('#new-password').fill('changed-secret'); await other.locator('#repeat-password').fill('changed-secret'); await other.locator('#password-form button').click();
    await menu(other,'#user-exit');
    await other.locator('#login-account').fill('reader'); await other.locator('#login-password').fill('test-password'); await other.locator('#login-form button[type=submit]').click();
    await expect(other.locator('#login-error')).toContainText('账号或密码错误');
    await login(other,'reader','changed-secret');
    await row.locator('.edit-user').click(); await page.locator('#field-name').fill('新名称'); await page.locator('#field-account').fill('reader2'); await page.locator('#field-password').fill('reset-password');
    await page.locator('#user-form .dialog-buttons button').click();
    await expect(page.locator('.user-table')).toContainText('reader2');
    await login(other,'reader2','reset-password'); await expect(other.locator('#user-name')).toHaveText('新名称');
    await page.locator('tr').filter({hasText:'reader2'}).locator('.delete-user').click();
    await page.locator('#confirm-user-delete').click(); await expect(page.locator('tr').filter({hasText:'reader2'})).toHaveCount(0);
    expect((await (await other.request.get(url+'api/session')).json()).user).toBeNull();
  } finally { await ctx.close(); }
});
test('cloud Markdown files survive re-login, are private and reject stale updates',async({page,request,browser})=>{
  await createUser(request,'cloud_user'); await createUser(request,'separate_user');
  await login(page,'cloud_user','test-password');
  await page.locator('#new-document').click();
  await page.locator('#document-title').fill('工作笔记'); await page.locator('#document-title').press('Enter'); await value(page,'# 我的云盘');
  await expect(page.locator('#save-status')).toHaveText('已保存到线上云盘');
  expect(await readFile(path.join(root,'doc','cloud_user','工作笔记.md'),'utf8')).toBe('# 我的云盘');
  expect((await page.request.get(url+'doc/cloud_user/%E5%B7%A5%E4%BD%9C%E7%AC%94%E8%AE%B0.md')).status()).toBe(404);
  const other=await browser.newContext();
  try {
    const p=await other.newPage();
    await login(p,'separate_user','test-password');
    await expect(p.locator('.document-name')).toHaveText(['欢迎来到墨页']);
    await menu(p,'#user-exit'); await expect(p.locator('#login-account')).toBeVisible();
    await login(p,'cloud_user','test-password');
    await expect(p.locator('#markdown-preview h1')).toHaveText('我的云盘');
    await value(p,'# 新版本'); await expect(p.locator('#save-status')).toHaveText('已保存到线上云盘');
    await value(page,'# 本页草稿'); await expect(page.locator('#save-status')).toContainText('其他窗口更新');
    expect(await readFile(path.join(root,'doc','cloud_user','工作笔记.md'),'utf8')).toBe('# 新版本');
  } finally {await other.close();}
});
test('local directory reads and writes files, remembers handle and keeps cloud separate',async({page,request})=>{
  await createUser(request,'local_user');
  // Supply a browser-backed directory handle in place of the native OS picker.
  await page.addInitScript(()=>{ window.showDirectoryPicker=async()=> (await navigator.storage.getDirectory()).getDirectoryHandle('本地笔记',{create:true}); });
  await login(page,'local_user','test-password');
  await page.evaluate(async()=>{const dir=await window.showDirectoryPicker();const f=await dir.getFileHandle('已有文件.md',{create:true});const w=await f.createWritable();await w.write('# 来自目录');await w.close();});
  await addLocalFolder(page, '本地资料');
  await expect(page.locator('#markdown-preview h1')).toHaveText('来自目录');
  await value(page,'# 本地修改'); await expect(page.locator('#save-status')).toHaveText('已保存到本地目录');
  async function disk(){return page.evaluate(async()=> (await (await (await window.showDirectoryPicker()).getFileHandle('已有文件.md')).getFile()).text());}
  expect(await disk()).toBe('# 本地修改');
  await page.reload(); await expect(page.locator('#markdown-preview h1')).toHaveText('本地修改');
  await page.evaluate(async()=>{const f=await (await window.showDirectoryPicker()).getFileHandle('已有文件.md');const w=await f.createWritable();await w.write('# 外部更新');await w.close();});
  await page.reload(); await expect(page.locator('#markdown-preview h1')).toHaveText('外部更新');
  await checkFolderLocation(page,'本地资料','本地笔记');
  await checkFolderLocation(page,'默认目录','云盘目录');
  const {user} = await (await page.request.get(url+'api/session')).json();
  const cloudDocs = async () => {
    const result = await page.request.get(url+'api/workspace', {headers:{'X-Moye-User':user.id}});
    expect(result.ok()).toBe(true);
    return (await result.json()).workspace?.documents || [];
  };
  const welcomeDocs = await cloudDocs();
  expect(welcomeDocs.map(d => d.title)).toEqual(['欢迎来到墨页']);
  async function moveTo(name) {
    await page.locator('#move-document').click();
    await page.locator('.move-folder-option').filter({hasText:name}).locator('input').check();
    await page.locator('#confirm-move').click();
  }
  await moveTo('默认目录');
  await expect.poll(async () => (await cloudDocs()).map(d => d.content)).toEqual([welcomeDocs[0].content, '# 外部更新']);
  await expect.poll(() => page.evaluate(async () => {
    const dir = await window.showDirectoryPicker();
    for await (const name of dir.keys()) if (name.endsWith('.md')) return name;
    return null;
  })).toBeNull();
  await moveTo('本地资料');
  await expect.poll(cloudDocs).toEqual(welcomeDocs);
  expect(await disk()).toBe('# 外部更新');
  await page.reload();
  await expect(page.locator('#markdown-preview h1')).toHaveText('外部更新');
});
test('local edits preserve an externally changed file and stay available to download',async({page,request})=>{
  await createUser(request,'conflict_user');
  await page.addInitScript(()=>{ window.showDirectoryPicker=async()=> (await navigator.storage.getDirectory()).getDirectoryHandle('手稿',{create:true}); });
  await login(page,'conflict_user','test-password');
  await addLocalFolder(page, '手稿本');
  await checkFolderLocation(page, '手稿本', '手稿');
  await page.locator('#new-document').click();
  await page.locator('#document-title').fill('现场记录'); await page.locator('#document-title').press('Enter');
  await value(page,'原稿'); await expect(page.locator('#save-status')).toHaveText('已保存到本地目录');
  async function filenames(){ return page.evaluate(async()=>{const files=[];for await(const name of (await window.showDirectoryPicker()).keys()) if(name.endsWith('.md')) files.push(name);return files;}); }
  expect(await filenames()).toEqual(['现场记录.md']);
  await page.evaluate(async()=>{const f=await (await window.showDirectoryPicker()).getFileHandle('现场记录.md'); const w=await f.createWritable();await w.write('外部修改');await w.close();});
  await value(page,'尚未保存的本页修改');await expect(page.locator('#save-status')).toContainText('其他位置修改');
  expect(await page.evaluate(async()=> (await (await (await window.showDirectoryPicker()).getFileHandle('现场记录.md')).getFile()).text())).toBe('外部修改');
  const pending=page.waitForEvent('download'); await page.locator('#save-markdown').click();
  expect(await readFile(await (await pending).path(),'utf8')).toBe('尚未保存的本页修改');
});

test('registration creates the welcome guide and saves new documents in the default cloud folder', async ({page, request}) => {
  const account = 'signup_cloud';
  const password = 'test-password';
  const registered = await request.post(url+'api/register', {headers:{'X-Moye-Request':'1'},
    data:{account,name:'云盘测试',email:'signup-cloud@example.test',password,avatar:1}});
  expect(registered.ok()).toBe(true);
  const savedGuide = await readFile(path.join(root,'doc',account,'欢迎来到墨页.md'),'utf8');
  await login(page,account,password);
  await expect(page.locator('.folder-name')).toHaveText(['默认目录']);
  await expect(page.locator('.document-name')).toHaveText(['欢迎来到墨页']);
  await expect(page.locator('#document-title')).toHaveValue('欢迎来到墨页');
  await expect(page.locator('#markdown-preview img[data-type="drawio"]').first()).toBeVisible();
  expect(await page.locator('#markdown-editor .CodeMirror').evaluate(el => el.CodeMirror.getValue())).toBe(savedGuide);
  await page.locator('#format-guide').click();
  expect(await page.locator('.guide-pane .CodeMirror').evaluate(el => el.CodeMirror.getValue())).toBe(savedGuide);
  await page.locator('#close-dialog').click();
  await checkFolderLocation(page,'默认目录','云盘目录');
  await page.locator('#new-document').click();
  await value(page,'# 首份云盘文档');
  await expect(page.locator('#document-folder')).toHaveText('默认目录');
  await expect(page.locator('#save-status')).toHaveText('已保存到线上云盘');
  expect(await readFile(path.join(root,'doc',account,'未命名文档.md'),'utf8')).toBe('# 首份云盘文档');
  await page.getByRole('button', {name:'删除文档：欢迎来到墨页', exact:true}).click();
  await page.locator('#confirm-delete').click();
  await expect(page.locator('#save-status')).toHaveText('已保存到线上云盘');
  await page.reload();
  await expect(page.locator('.document-name')).toHaveText(['未命名文档']);
});

test('registration and password recovery deliver a usable password only to the matching mailbox', async ({page,request}) => {
  const net = require('node:net');
  const {writeFile} = require('node:fs/promises');
  const messages = [];
  let rejectMail = false;
  const mailbox = net.createServer(socket => {
    socket.setEncoding('utf8');
    socket.write('220 localhost test mailbox\r\n');
    let buffer = '', data = null;
    socket.on('data', chunk => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0,end);
        buffer = buffer.slice(end + 2);
        if (data !== null) {
          if (line !== '.') { data.push(line); continue; }
          messages.push(data.join('\r\n'));
          data = null;
        } else if (line.toUpperCase() === 'DATA') {
          if (rejectMail) { socket.write('451 Temporary failure\r\n'); continue; }
          data = []; socket.write('354 Send message\r\n'); continue;
        } else if (line.toUpperCase() === 'QUIT') {
          socket.end('221 Bye\r\n'); return;
        }
        socket.write('250 OK\r\n');
      }
    });
  });
  mailbox.listen(0,'127.0.0.1');
  await once(mailbox,'listening');
  const post = (route,data) => request.post(url+'api/'+route,{headers:{'X-Moye-Request':'1'},data});
  const account='self_service', email='writer@example.test', password='original-pass';
  try {
    await page.goto(url);
    await page.locator('#register-link').click();
    await expect(page.locator('.avatar-list button')).toHaveCount(50);
    await page.locator('.avatar-list button').nth(7).click();
    for (const [field,text] of Object.entries({account,name:'林墨',email,phone:'13800000000',password})) await page.locator('#field-'+field).fill(text);
    await page.locator('#user-form .button-primary').click();
    await expect(page.locator('#login-error')).toContainText('注册成功');
    const original = await post('login',{account,password});
    expect((await original.json()).user).toMatchObject({admin:0,avatar:8});
    expect((await post('recover',{account,email})).status()).toBe(503);
    const config={host:'127.0.0.1',mode:'local',port:mailbox.address().port,sender:'moye@example.test'};
    await writeFile(path.join(root,'smtp.json'), JSON.stringify(config));
    await post('recover',{account,email:'other@example.test'});
    expect(messages).toHaveLength(0);
    await page.locator('#recover-link').click();
    await page.locator('#recover-email').fill(email);
    await page.locator('#recover-form button').click();
    await expect(page.locator('#login-error')).toContainText('请查收');
    expect(messages).toHaveLength(1);
    const decoded = require('node:child_process').execFileSync(require('../scripts/start-moye.cjs').findPython(),['-c',
      'import sys,email,json; from email.policy import default; m=email.message_from_bytes(sys.stdin.buffer.read(),policy=default); print(json.dumps([str(m["To"]),str(m["Subject"]),m.get_content()]))'
    ],{input:messages[0],encoding:'utf8'});
    const [to,subject,body] = JSON.parse(decoded);
    expect(to).toBe(email);
    expect(subject).toContain('墨页文档');
    expect(body).toContain('用户账号：'+account);
    expect(body).toContain('用户名称：林墨');
    const generated = body.match(/登录密码：([^\s]+)/)[1];
    expect((await post('login',{account,password})).status()).toBe(401);
    await login(page,account,generated);
    await page.locator('#new-document').click();
    await page.getByRole('button',{name:'Markdown格式说明'}).click();
    await expect(page.getByRole('dialog',{name:'欢迎使用墨页'}).locator('table')).toBeVisible();
    await page.locator('#close-dialog').click();
    await expect(page.locator('#document-title')).toHaveValue('未命名文档');
    const fallback = {account:'delivery_failure', name:'沈宁', email:'mail@example.test', avatar:2, password};
    expect((await post('register',fallback)).status()).toBe(200);
    rejectMail = true;
    expect((await post('recover',fallback)).status()).toBe(503);
    expect((await post('login',fallback)).status()).toBe(200);
  } finally {
    await new Promise(resolve => mailbox.close(resolve));
    await rm(path.join(root,'smtp.json'),{force:true});
  }
});

test('profile edits persist and reject contacts already used by another account', async ({page, request}) => {
  const registration = {account:'contact_owner',name:'示例',avatar:1,password:'test-password',email:'owner@example.test',phone:'138-1111-2222'};
  const register = data => request.post(url+'api/register',{headers:{'X-Moye-Request':'1'},data});
  expect((await register(registration)).status()).toBe(200);
  await createUser(request,'profile_writer');
  await login(page,'profile_writer','test-password');
  await menu(page,'#user-info');
  const form = page.locator('#profile-form');
  const save = form.getByRole('button',{name:'保存修改'});
  await form.getByLabel('真实名称').fill('林舟');
  await form.getByLabel('邮箱').fill('OWNER@example.test');
  await save.click();
  await expect(page.locator('.account-error')).toContainText('邮箱已被其他账号使用');
  await form.getByLabel('邮箱').fill('lin@example.test');
  await form.getByLabel('手机号码').fill('13811112222');
  await save.click();
  await expect(page.locator('.account-error')).toContainText('手机号码已被其他账号使用');
  expect((await (await page.request.get(url+'api/session')).json()).user).toMatchObject({name:'profile_writer',email:'',phone:''});
  await form.getByLabel('手机号码').fill('13811113333');
  await save.click();
  await expect(page.locator('#user-name')).toHaveText('林舟');
  await page.reload();
  await menu(page,'#user-info');
  await expect(form.getByLabel('真实名称')).toHaveValue('林舟');
  await expect(form.getByLabel('邮箱')).toHaveValue('lin@example.test');
  await expect(form.getByLabel('手机号码')).toHaveValue('13811113333');
  await save.click();
  await expect(form).toBeHidden();
  expect((await register({...registration,account:'new_candidate',email:'LIN@example.test',phone:''})).status()).toBe(409);
});

test('existing cloud and legacy local classifications keep their names, files and storage', async ({page, request}) => {
  await createUser(request,'migrate_folders');
  await login(page,'migrate_folders','test-password');
  const {user} = await (await page.request.get(url + 'api/session')).json();
  const headers = {'X-Moye-User':user.id,'X-Moye-Request':'1'};
  const {revision} = await (await page.request.get(url+'api/workspace',{headers})).json();
  const result = await page.request.put(url+'api/workspace',{headers,data:{revision, workspace:{
    version:1, folders:[{id:'default',name:'云端原目录'}],
    documents:[{id:'cloud-old',folderId:'default',title:'原云端文档',content:'旧云盘正文'}]
  }}});
  expect(result.ok()).toBe(true);
  await page.evaluate(async id => {
    const handle = await (await navigator.storage.getDirectory()).getDirectoryHandle('原电脑目录',{create:true});
    async function put(file,text) {
      const stream = await (await handle.getFileHandle(file,{create:true})).createWritable();
      await stream.write(text); await stream.close();
    }
    await put('.moye-workspace.json',JSON.stringify({
      version:1, folders:[{id:'default',name:'资料2'},{id:'old-b',name:'资料10'}],
      documents:[{id:'old-a',file:'a.md',title:'本地甲',folderId:'default'},{id:'old-doc-b',file:'b.md',title:'本地乙',folderId:'old-b'}],
      activeFolderId:'old-b', activeId:'old-doc-b'
    }));
    await put('a.md','甲正文'); await put('b.md','乙正文');
    await MoyeDirectory.preference(id,{handle});
  },user.id);
  await page.reload();
  await expect(page.locator('#document-title')).toHaveValue('本地乙');
  await expect(page.locator('.folder-name')).toHaveText(['云端原目录','资料2','资料10']);
  await checkFolderLocation(page,'资料2','原电脑目录');
  await checkFolderLocation(page,'云端原目录','云盘目录');
  await page.getByRole('button',{name:'修改目录：资料10'}).click();
  await page.locator('#folder-name').fill('本地归档');
  await page.locator('#save-folder').click();
  await expect(page.locator('#save-status')).toHaveText('已保存到本地目录');
  await page.reload();
  await expect(page.locator('#document-folder')).toHaveText('本地归档');
  const {workspace} = await (await page.request.get(url+'api/workspace',{headers})).json();
  expect(workspace.documents.map(d => d.content)).toEqual(['旧云盘正文']);
  expect(workspace.folders.map(f => f.name)).toEqual(['云端原目录']);
  expect(await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('原电脑目录');
    const files = [];
    for await (const name of dir.keys()) if (name.endsWith('.md')) files.push(name);
    return files.sort();
  })).toEqual(['a.md','b.md']);
});

test('local bindings are independent and a failed transfer keeps the source file',async ({page,request}) => {
  await createUser(request,'local_bindings');
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(window.pickedName || 'A',{create:true});
  });
  await login(page,'local_bindings','test-password');
  await addLocalFolder(page,'A资料');
  await page.locator('#new-document').click();
  await value(page,'保留原稿');
  await expect(page.locator('#save-status')).toHaveText('已保存到本地目录');
  await page.evaluate(() => { window.pickedName='B'; });
  await addLocalFolder(page,'B资料');
  await page.locator('#new-folder').click();
  await page.locator('#folder-name').fill('重复绑定');
  await page.getByRole('radio',{name:'本地目录'}).check();
  await page.locator('#pick-local').click();
  await page.locator('#local-full-path').fill('/测试/B');
  await page.locator('#save-folder').click();
  await expect(page.locator('#folder-error')).toContainText('已在');
  await page.locator('#cancel-folder').click();
  await page.getByRole('button',{name:'打开目录：A资料'}).click();
  await expect(page.locator('#save-status')).toHaveText('已保存到本地目录');
  // A concurrent change to the destination manifest must prevent source deletion.
  await page.evaluate(async () => {
    const dir = await window.showDirectoryPicker();
    const f = await dir.getFileHandle('.moye-workspace.json');
    const text = await (await f.getFile()).text();
    const stream = await f.createWritable(); await stream.write(text+'\n'); await stream.close();
  });
  await page.locator('#move-document').click();
  await page.locator('.move-folder-option').filter({hasText:'B资料'}).locator('input').check();
  await page.locator('#confirm-move').click();
  await expect(page.locator('#save-status')).toContainText('其他位置修改');
  expect(await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('A');
    return (await (await dir.getFileHandle('未命名文档.md')).getFile()).text();
  })).toBe('保留原稿');
});

test('new cloud folder is account-assigned and an empty local binding can be removed and reused', async ({page,request}) => {
  await createUser(request,'folder_creation');
  await page.addInitScript(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('可复用目录',{create:true}); });
  await login(page,'folder_creation','test-password');
  await page.locator('#new-folder').click();
  await expect(page.getByRole('radio',{name:'云盘'})).toBeChecked();
  await expect(page.locator('#folder-cloud-path')).toContainText('/moye/doc/folder_creation/');
  await page.locator('#folder-name').fill('云端项目');
  await page.locator('#save-folder').click();
  await checkFolderLocation(page,'云端项目','云盘目录');
  await addLocalFolder(page,'本地项目');
  await page.getByRole('button',{name:'删除目录：本地项目',exact:true}).click();
  await page.locator('#confirm-delete-folder').click();
  await expect(page.locator('#save-status')).toHaveText('已保存到线上云盘');
  await page.reload();
  await expect(page.locator('.folder-name')).toHaveText(['默认目录','云端项目']);
  await addLocalFolder(page,'新的本地项目');
  await checkFolderLocation(page,'新的本地项目','可复用目录');
});

test('changing a local binding can move Markdown byte-for-byte or keep the originals',async ({page,request}) => {
  await createUser(request,'rebind_user');
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(window.pickedName || '原位置',{create:true});
  });
  await login(page,'rebind_user','test-password');
  await page.evaluate(async () => {
    const dir = await window.showDirectoryPicker();
    for (const [name, bytes] of [['原文件.markdown',new Uint8Array([239,187,191,65,13,10])],['附件.txt','留在原处']]) {
      const w = await (await dir.getFileHandle(name,{create:true})).createWritable();
      await w.write(bytes); await w.close();
    }
  });
  await addLocalFolder(page,'手稿');
  await checkFolderLocation(page,'手稿','/测试/原位置');
  async function choose(name) {
    await page.getByRole('button',{name:'修改目录：手稿'}).click();
    await page.evaluate(name => { window.pickedName = name; },name);
    await page.locator('#pick-local').click();
    await page.locator('#local-full-path').fill('/测试/' + name);
  }
  async function names(dirName) {
    return page.evaluate(async name => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
      const entries = [];
      for await (const key of dir.keys()) if (!key.startsWith('.moye-')) entries.push(key);
      return entries.sort();
    },dirName);
  }
  await choose('新位置');
  await page.locator('#save-folder').click();
  await expect(page.locator('#folder-error')).toContainText('请选择将原文档');
  await page.getByRole('radio',{name:'一并移动',exact:true}).check();
  await page.evaluate(async () => {
    const dir = await window.showDirectoryPicker();
    const w = await (await dir.getFileHandle('原文件.markdown',{create:true})).createWritable();
    await w.write('已有文件'); await w.close();
  });
  await page.locator('#save-folder').click();
  await expect(page.locator('#folder-error')).toContainText('同名文件');
  expect(await names('原位置')).toEqual(['原文件.markdown','附件.txt']);
  await page.evaluate(async () => (await window.showDirectoryPicker()).removeEntry('原文件.markdown'));
  await page.locator('#save-folder').click();
  await expect(page.locator('#app-dialog')).toBeHidden();
  expect(await names('原位置')).toEqual(['附件.txt']);
  expect(await names('新位置')).toEqual(['原文件.markdown']);
  expect(await page.evaluate(async () => {
    const file = await (await (await window.showDirectoryPicker()).getFileHandle('原文件.markdown')).getFile();
    return Array.from(new Uint8Array(await file.arrayBuffer()));
  })).toEqual([239,187,191,65,13,10]);
  await page.reload();
  await checkFolderLocation(page,'手稿','/测试/新位置');
  await choose('仅切换');
  await page.getByRole('radio',{name:'保留在原目录'}).check();
  await page.locator('#save-folder').click();
  await expect(page.locator('#app-dialog')).toBeHidden();
  await expect(page.locator('.document-name')).toHaveText(['欢迎来到墨页']);
  expect(await names('新位置')).toEqual(['原文件.markdown']);
  expect(await names('仅切换')).toEqual([]);
  await page.reload();
  await checkFolderLocation(page,'手稿','/测试/仅切换');
});

for (const migrate of [true, false]) {
test('rebinding one legacy folder preserves its siblings when ' + (migrate ? 'moving files' : 'retaining files'), async ({page,request}) => {
  const account = migrate ? 'legacy_move' : 'legacy_keep';
  await createUser(request,account);
  await login(page,account,'test-password');
  const {user} = await (await page.request.get(url+'api/session')).json();
  await page.evaluate(async id => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('共享原位置',{create:true});
    const docs = ['甲','乙'].map(name => ({id:name, title:name, file:name+'.md',folderId:name}));
    for (const [name, content] of [['甲.md','甲'],['乙.md','乙'],['.moye-workspace.json',JSON.stringify({
      version:1, folders:docs.map(d => ({id:d.id,name:d.title})), documents:docs
    })]]) {
      const w = await (await dir.getFileHandle(name,{create:true})).createWritable();
      await w.write(content); await w.close();
    }
    await MoyeDirectory.preference(id,{handle:dir});
  },user.id);
  await page.reload();
  await page.getByRole('button',{name:'修改目录：乙'}).click();
  await page.locator('#local-full-path').fill('/测试/共享原位置');
  await page.locator('#save-folder').click();
  await expect(page.locator('#app-dialog')).toBeHidden();
  await page.evaluate(() => { window.showDirectoryPicker=async () => (await navigator.storage.getDirectory()).getDirectoryHandle('甲的新位置',{create:true}); });
  await page.getByRole('button',{name:'修改目录：甲'}).click();
  await expect(page.locator('.folder-location')).toContainText('/测试/共享原位置');
  await page.locator('#pick-local').click();
  await page.locator('#local-full-path').fill('/测试/甲的新位置');
  await page.getByRole('radio',{name:migrate ? '一并移动' : '保留在原目录',exact:true}).check();
  await page.locator('#save-folder').click();
  await expect(page.locator('#app-dialog')).toBeHidden();
  await page.reload();
  await checkFolderLocation(page,'甲','/测试/甲的新位置');
  await checkFolderLocation(page,'乙','/测试/共享原位置');
  expect((await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const result = [];
    for (const name of ['共享原位置','甲的新位置']) {
      const dir = await root.getDirectoryHandle(name);
      for await (const file of dir.keys()) if (file.endsWith('.md')) result.push([name,file]);
    }
    return result;
  })).sort()).toEqual((migrate ? [['共享原位置','乙.md'],['甲的新位置','甲.md']] : [['共享原位置','乙.md'],['共享原位置','甲.md']]).sort());
  await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('共享原位置');
    const stream = await (await dir.getFileHandle('外部新增.md',{create:true})).createWritable();
    await stream.write('新文件'); await stream.close();
  });
  await page.reload();
  const sibling = page.locator('.folder-section').filter({has:page.getByRole('button',{name:'打开目录：乙',exact:true})});
  await expect(sibling.locator('.document-name')).toHaveText(['乙','外部新增']);
});
}

test('an unreadable local folder retains its name, blocks document creation and recovers after retry', async ({page,request,browser}) => {
  const account = 'unavailable_local';
  await createUser(request,account);
  await page.addInitScript(() => { window.showDirectoryPicker = async () =>
    (await navigator.storage.getDirectory()).getDirectoryHandle('本机实际目录',{create:true}); });
  await login(page,account,'test-password');
  await page.locator('#new-folder').click();
  await page.getByRole('radio',{name:'本地目录'}).check();
  await expect(page.locator('.folder-device-note')).toHaveText('本地目录仅适合当前设备使用，MCP服务和跨设备无法读取和使用');
  await page.locator('#cancel-folder').click();
  await addLocalFolder(page,'我的本地手稿');
  await page.locator('#new-document').click();
  await value(page,'# 私有手稿');
  await expect(page.locator('#save-status')).toHaveText('已保存到本地目录');

  async function checkBlocked(p) {
    const row = p.locator('.folder-unreadable').filter({hasText:'我的本地手稿'});
    const open = row.getByRole('button',{name:'打开目录：我的本地手稿'});
    await expect(open).toHaveAccessibleDescription('本地目录读取失败');
    await expect(row.getByRole('button',{name:'修改目录：我的本地手稿'})).toBeDisabled();
    await open.click();
    await expect(p.locator('#empty-folder-title')).toHaveText('本地目录读取失败');
    await expect(p.locator('#unreadable-folder')).toHaveText('我的本地手稿');
    await expect(p.locator('#empty-new-document')).toBeHidden();
    const recovery = p.locator('.empty-folder-view button:visible');
    await expect(recovery).toHaveCount(1);
    await expect(recovery).toHaveClass(/button-primary/);
    await expect(recovery).toBeEnabled();
    for (const id of ['new-document','sidebar-new','empty-new-document','open-file']) await expect(p.locator('#'+id)).toBeDisabled();
    await p.locator('[data-view="html-markdown"]').click();
    await p.locator('#html-example').click();
    await expect(p.locator('#use-converted')).toBeDisabled();
    await p.getByRole('button',{name:'打开目录：默认目录'}).click();
    await expect(p.locator('#new-document')).toBeEnabled();
  }

  // Another profile has the same account, but no directory handle or local Markdown.
  const other = await browser.newContext();
  try {
    const remote = await other.newPage();
    await login(remote,account,'test-password');
    await checkBlocked(remote);
    await expect(remote.locator('.document-name')).toHaveText(['欢迎来到墨页']);
    const {user} = await (await remote.request.get(url+'api/session')).json();
    const {workspace} = await (await remote.request.get(url+'api/workspace',{headers:{'X-Moye-User':user.id}})).json();
    expect(JSON.stringify(workspace)).not.toContain('本机实际目录');
    expect(JSON.stringify(workspace)).not.toContain('私有手稿');
    await expect(remote.locator('#retry-local-folder')).toBeHidden();
    await remote.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('本机实际目录',{create:true});
      const file = await dir.getFileHandle('现有文档.md',{create:true});
      const stream = await file.createWritable();
      await stream.write('# 当前设备的文档');
      await stream.close();
      window.showDirectoryPicker = async () => dir;
    });
    await remote.getByRole('button',{name:'打开目录：我的本地手稿',exact:true}).click();
    await remote.getByRole('button',{name:'重新选择本机文件夹'}).click();
    await expect(remote.locator('.folder-unreadable')).toHaveCount(0);
    await expect(remote.getByRole('button',{name:'打开目录：我的本地手稿',exact:true})).toHaveCount(1);
    await expect(remote.locator('#markdown-preview h1')).toHaveText('当前设备的文档');
    await remote.reload();
    await expect(remote.locator('#markdown-preview h1')).toHaveText('当前设备的文档');
    await expect(page.locator('#markdown-preview h1')).toHaveText('私有手稿');
  } finally { await other.close(); }

  const manifest = await page.evaluate(async () => {
    const dir = await window.showDirectoryPicker();
    const f = await dir.getFileHandle('.moye-workspace.json');
    const original = await (await f.getFile()).text();
    const stream = await f.createWritable(); await stream.write('invalid'); await stream.close();
    return original;
  });
  await page.reload();
  await checkBlocked(page);
  await page.locator('#new-document').click();
  await page.locator('#move-document').click();
  await expect(page.locator('.move-folder-option').filter({hasText:'我的本地手稿'}).locator('input')).toBeDisabled();
  await page.locator('#cancel-move').click();
  await page.getByRole('button',{name:'打开目录：我的本地手稿'}).click();
  await page.evaluate(async original => {
    const f = await (await window.showDirectoryPicker()).getFileHandle('.moye-workspace.json');
    const stream = await f.createWritable(); await stream.write(original); await stream.close();
  },manifest);
  const retry = page.getByRole('button',{name:'重新授权并读取'});
  await expect(retry).toBeVisible();
  await expect(retry).toHaveAccessibleDescription(/我的本地手稿.*目录索引无法读取/);
  await retry.click();
  await expect(page.locator('.folder-unreadable')).toHaveCount(0);
  await expect(page.locator('#new-document')).toBeEnabled();
  await expect(page.locator('#markdown-preview h1')).toHaveText('私有手稿');

  // Losing this browser's saved handle must also keep the catalog entry visible.
  const {user} = await (await page.request.get(url+'api/session')).json();
  await page.evaluate(id => MoyeDirectory.preference(id,{mounts:[]}),user.id);
  await page.reload();
  await checkBlocked(page);
  await page.getByRole('button',{name:'打开目录：我的本地手稿'}).click();
  await expect(page.locator('#empty-folder-description')).toContainText('没有此目录的授权记录');
  await page.getByRole('button',{name:'重新选择本机文件夹'}).click();
  await expect(page.locator('#markdown-preview h1')).toHaveText('私有手稿');
  await expect(page.getByRole('button',{name:'打开目录：我的本地手稿',exact:true})).toHaveCount(1);
});

test('local folder paths are optional and are filled only when the browser can resolve them', async ({page,request}) => {
  await createUser(request,'optional_local_path');
  await page.addInitScript(() => {
    window.pickedName = '无路径目录';
    window.showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle(window.pickedName,{create:true});
  });
  await login(page,'optional_local_path','test-password');

  // A browser handle without a resolvable system path can still be bound and saved.
  await page.locator('#new-folder').click();
  await page.locator('#folder-name').fill('路径可为空');
  await page.getByRole('radio',{name:'本地目录'}).check();
  await expect(page.locator('label[for="local-full-path"]')).toContainText('选填');
  await page.locator('#pick-local').click();
  await expect(page.locator('#local-path')).toHaveText('已选择：无路径目录');
  await expect(page.locator('#local-full-path')).toHaveValue('');
  await page.locator('#save-folder').click();
  await expect(page.locator('#app-dialog')).toBeHidden();
  await expect(page.getByRole('button',{name:'打开目录：路径可为空',exact:true})).toBeVisible();

  // Rebinding also accepts an unresolved path.
  await page.getByRole('button',{name:'修改目录：路径可为空',exact:true}).click();
  await page.evaluate(() => { window.pickedName = '无路径新位置'; });
  await page.locator('#pick-local').click();
  await expect(page.locator('#local-full-path')).toHaveValue('');
  await page.getByRole('radio',{name:'保留在原目录',exact:true}).check();
  await page.locator('#save-folder').click();
  await expect(page.locator('#app-dialog')).toBeHidden();
  await page.reload();
  await expect(page.getByRole('button',{name:'打开目录：路径可为空',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'修改目录：路径可为空',exact:true}).click();
  await expect(page.locator('.folder-location')).toContainText('尚未记录完整路径');
  await page.locator('#cancel-folder').click();
});

test('draw.io adapter is embeddable from the local service without relaxing other pages', async ({request}) => {
  const adapter = await request.get(url+'vendor/drawio/drawio.html');
  expect(adapter.status()).toBe(200);
  expect(adapter.headers()['x-frame-options']).toBe('SAMEORIGIN');
  expect(adapter.headers()['content-security-policy']).toBeUndefined();
  expect(adapter.headers()['content-type']).toContain('text/html');
  const editor = await request.get(url+'vendor/drawio/editor/Editor.js');
  expect(editor.status()).toBe(200);
  expect(editor.headers()['x-frame-options']).toBe('DENY');
  const font = await request.get(url+'vendor/drawio/editor/font/graph.iconfont.eot');
  expect(font.status()).toBe(200);
  expect(font.headers()['content-type']).toBe('application/vnd.ms-fontobject');
});

async function shareLink(page, permission = 'view') {
  await page.locator('#share-document').click();
  await expect(page.getByRole('radio',{name:'只查看'})).toBeChecked();
  await expect(page.locator('#share-form select[name=days]')).toHaveValue('7');
  if (permission === 'edit') {
    await page.getByRole('radio',{name:'允许编辑'}).check();
    await expect(page.locator('.share-warning')).toBeVisible();
  }
  await page.getByRole('button',{name:'生成并复制链接'}).click();
  await expect(page.locator('#share-url')).toBeVisible();
  return page.locator('#share-url').inputValue();
}
test('sharing: anonymous reading, permissions, mobile editing and immediate revocation', async ({page, browser, request}) => {
  await createUser(request,'share_owner');
  await login(page,'share_owner','test-password');
  await page.locator('#new-document').click();
  await value(page,'# 采购周报\n\n'+'正文\n\n'.repeat(60)+'## 采购进度\n\n'+'内容\n\n'.repeat(60));
  const link = await shareLink(page);
  expect(link.startsWith(url+'share#')).toBe(true);
  const token = link.split('#')[1];
  const headers = {'X-Moye-Share':token,'X-Moye-Request':'1'};
  const api = url+'api/shared-document';
  const doc = await (await request.get(api,{headers})).json();
  expect(Object.keys(doc).sort()).toEqual(['content','expires','permission','title','version']);
  expect((await request.put(api,{headers,data:{content:'禁止',version:doc.version}})).status()).toBe(403);
  const visitor = await browser.newPage();
  const errors = [], requests = [];
  visitor.on('pageerror',e=>errors.push(e.message));
  visitor.on('request',r=>requests.push(r.url()));
  try {
    await visitor.goto(link);
    await expect(visitor.locator('#markdown-preview h1')).toHaveText('采购周报');
    for (const id of ['login-page','main-sidebar','shared-edit','markdown-pane','share-document','source-tab']) {
      await expect(visitor.locator('#'+id)).toBeHidden();
    }
    await expect(visitor.locator('#document-outline')).toBeVisible();
    await visitor.locator('#preview-fullscreen').click();
    await expect(visitor.locator('#preview-fullscreen')).toHaveAttribute('aria-pressed','true');
    await visitor.locator('#preview-fullscreen').click();
    await visitor.setViewportSize({width:375,height:750});
    await visitor.locator('#shared-directory').click();
    await visitor.locator('#outline-list').getByText('采购进度').click();
    await expect(visitor.locator('#document-outline')).toBeHidden();
    expect(await visitor.locator('#markdown-preview').evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
    await page.locator('#share-form select[name=permission]').selectOption('edit');
    await page.getByRole('button',{name:'保存设置'}).click();
    await expect(page.locator('.share-result')).toContainText('已保存');
    await expect(page.locator('#share-url')).toHaveValue(link);
    expect((await (await request.get(api,{headers})).json()).expires).toBe(doc.expires);
    await visitor.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await visitor.locator('#shared-edit').click();
    await value(visitor,'# 微信修改');
    await visitor.locator('#share-switch-preview').click();
    await expect(visitor.locator('#markdown-preview h1')).toHaveText('微信修改');
    expect((await (await request.get(api,{headers})).json()).version).toBe(doc.version);
    await visitor.locator('#shared-save').click();
    await expect(visitor.locator('#shared-edit')).toBeVisible();
    await expect(visitor.locator('#markdown-pane')).toBeHidden();
    await page.reload();
    await expect(page.locator('#markdown-preview h1')).toHaveText('微信修改');
    await page.locator('#share-document').click();
    await visitor.locator('#shared-edit').click();
    await value(visitor,'# 保留草稿');
    await page.locator('#share-form select[name=permission]').selectOption('view');
    await page.locator('#share-form select[name=days]').selectOption('0');
    await page.getByRole('button',{name:'保存设置'}).click();
    await expect(page.locator('.share-expiry')).toContainText('长期有效');
    await visitor.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await expect(visitor.locator('#shared-save')).toBeDisabled();
    await expect(visitor.locator('#shared-download')).toBeVisible();
    visitor.once('dialog',d=>d.accept());
    await visitor.locator('#shared-cancel').click();
    await expect(visitor.locator('#markdown-preview h1')).toHaveText('微信修改');
    page.once('dialog',d=>d.accept());
    await page.locator('#share-stop').click();
    await expect(page.locator('#app-dialog')).toBeHidden();
    await visitor.reload();
    await expect(visitor.locator('#share-loading-text')).toHaveText('分享链接已失效');
    expect(await shareLink(page)).not.toBe(link);
    expect((await request.get(api,{headers})).status()).toBe(404);
    expect(requests.some(u=>u.includes('/api/workspace') || u.includes('/api/session') || u.includes(token))).toBe(false);
    expect(errors).toEqual([]);
  } finally { await visitor.close(); }
});

test('sharing: version conflicts, single-document scope, removal and expiry', async ({page,browser,request})=>{
  await createUser(request,'share_conflict');
  await login(page,'share_conflict','test-password');
  const link = await shareLink(page,'edit');
  const headers = {'X-Moye-Share':link.split('#')[1],'X-Moye-Request':'1'};
  const api = url+'api/shared-document';
  const doc = await (await request.get(api,{headers})).json();
  const visitor = await browser.newPage();
  try {
    await visitor.goto(link);
    await visitor.locator('#shared-edit').click();
    await value(visitor,'# 草稿');
    const data = {content:'# 他人修改', version:doc.version};
    expect((await request.put(api,{headers,data:{...data,title:'越权'}})).status()).toBe(400);
    expect((await request.put(api,{headers,data})).status()).toBe(200);
    await visitor.keyboard.press('Control+s');
    await expect(visitor.locator('#shared-message')).toContainText('新版本');
    expect(await visitor.locator('#markdown-editor .CodeMirror').evaluate(el=>el.CodeMirror.getValue())).toBe('# 草稿');
    visitor.once('dialog',d=>d.accept());
    await visitor.locator('#shared-reload').click();
    await expect(visitor.locator('#markdown-preview h1')).toHaveText('他人修改');
    await visitor.locator('#shared-edit').click();
    await value(visitor,'# 保存快捷键');
    await visitor.keyboard.press('Meta+s');
    await expect(visitor.locator('#shared-edit')).toBeVisible();
    expect((await (await request.get(api,{headers})).json()).content).toBe('# 保存快捷键');
    const {execFileSync} = require('node:child_process');
    execFileSync(require('../scripts/start-moye.cjs').findPython(),['-c',
      'import sqlite3,sys; db=sqlite3.connect(sys.argv[1]); db.execute("UPDATE document_shares SET expires=1 WHERE token=?",(sys.argv[2],)); db.commit()',
      path.join(root,'accounts.sqlite3'),headers['X-Moye-Share']]);
    expect((await request.get(api,{headers})).status()).toBe(404);
    await page.reload();
    await expect(page.locator('#markdown-preview h1')).toHaveText('保存快捷键');
    const renewed = await shareLink(page);
    expect(renewed).not.toBe(link);
    const owner = await (await page.request.get(url+'api/session')).json();
    const auth = {'X-Moye-User':owner.user.id,'X-Moye-Request':'1'};
    const snapshot = await (await page.request.get(url+'api/workspace',{headers:auth})).json();
    const documents = snapshot.workspace.documents;
    snapshot.workspace.documents=[];
    const result = await page.request.put(url+'api/workspace',{headers:auth,data:snapshot});
    snapshot.revision = (await result.json()).revision;
    snapshot.workspace.documents=documents;
    expect((await page.request.put(url+'api/workspace',{headers:auth,data:snapshot})).status()).toBe(200);
    expect((await request.get(api,{headers:{'X-Moye-Share':renewed.split('#')[1]}})).status()).toBe(404);
  } finally {await visitor.close();}
});

test('sharing: local copy requires confirmation, refuses duplicates and leaves the source independent', async ({page,request})=>{
  await createUser(request,'share_local');
  await page.addInitScript(()=>{window.showDirectoryPicker=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle('local',{create:true});});
  await login(page,'share_local','test-password');
  await addLocalFolder(page,'本地手稿');
  await page.locator('#new-document').click();
  await value(page,'# 本地原文');
  await page.locator('#share-document').click();
  await page.locator('#share-copy-name').fill('欢迎来到墨页');
  await page.getByText('复制并继续分享').click();
  await expect(page.locator('.share-result')).toContainText('同名');
  await page.locator('#share-copy-name').fill('共享副本');
  await page.getByText('复制并继续分享').click();
  await expect(page.locator('#document-title')).toHaveValue('共享副本');
  await page.getByRole('radio',{name:'允许编辑'}).check();
  await page.getByText('生成并复制链接').click();
  const link = await page.locator('#share-url').inputValue();
  const headers = {'X-Moye-Share':link.split('#')[1],'X-Moye-Request':'1'};
  const api = url+'api/shared-document';
  const {version} = await (await request.get(api,{headers})).json();
  expect((await request.put(api,{headers,data:{version,content:'# 修改副本'}})).status()).toBe(200);
  await page.reload();
  await expect(page.locator('#markdown-preview h1')).toHaveText('修改副本');
  await page.getByRole('button',{name:'打开目录：本地手稿'}).click();
  await expect(page.locator('#markdown-preview h1')).toHaveText('本地原文');
});

test('sharing: management requires ownership and account deletion invalidates anonymous links', async ({page, request}) => {
  await createUser(request,'sharing_delete');
  await login(page,'sharing_delete','test-password');
  const link = await shareLink(page);
  const {user} = await (await page.request.get(url+'api/session')).json();
  const admin = (await (await request.get(url+'api/session')).json()).user;
  const headers = {'X-Moye-Request':'1','X-Moye-User':admin.id};
  const owner = {'X-Moye-Request':'1','X-Moye-User':user.id};
  const {workspace} = await (await page.request.get(url+'api/workspace',{headers:owner})).json();
  const api = url+'api/shares?document='+encodeURIComponent(workspace.documents[0].id);
  const data = {permission:'edit',days:30};
  expect((await page.request.post(api,{headers:owner,data})).status()).toBe(409);
  expect(await (await request.get(api,{headers})).json()).toEqual({share:null});
  expect((await request.post(api,{headers,data})).status()).toBe(404);
  expect((await request.delete(url+'api/users/'+user.id,{headers,data:{}})).ok()).toBe(true);
  const response = await request.get(url+'api/shared-document',{headers:{'X-Moye-Share':link.split('#')[1]}});
  expect(response.status()).toBe(404);
  expect(await response.json()).toEqual({error:'分享链接已失效'});
});

async function sessionClock(page, changes) {
  const cookie = (await page.context().cookies(url)).find(c => c.name === 'moye_session');
  const token = require('node:crypto').createHash('sha256').update(cookie.value).digest('hex');
  const db = new (require('node:sqlite').DatabaseSync)(path.join(root,'accounts.sqlite3'),{timeout:3000});
  try {
    if (changes) expect(db.prepare('UPDATE sessions SET '+changes+' WHERE token=?').run(token).changes).toBe(1);
    return db.prepare('SELECT created_at,last_active,verified_at,expires,uid FROM sessions WHERE token=?').get(token);
  } finally { db.close(); }
}
async function reverify(page, password='test-password') {
  await page.locator('#verify-password').fill(password);
  await page.locator('#verify-session [type=submit]').click();
}
test('session: persistent cookie, foreground renewal, hourly throttle, idle and absolute deadlines',async({page,request,browser})=>{
  await createUser(request,'long_session');
  await login(page,'long_session','test-password');
  const cookie = (await page.context().cookies(url)).find(c => c.name === 'moye_session');
  expect(cookie).toMatchObject({httpOnly:true,sameSite:'Strict',path:'/moye/'});
  expect(cookie.expires-Date.now()/1000).toBeGreaterThan(30*86400-30);
  const old = await sessionClock(page,'created_at=created_at-86400,last_active=last_active-86400,verified_at=verified_at-86400,expires=expires-86400');
  const headers = {'X-Moye-User':old.uid,'X-Moye-Request':'1'};
  await page.request.get(url+'api/session');
  expect(await sessionClock(page)).toEqual(old);
  const ctx=await browser.newContext({storageState:await page.context().storageState()});
  try {
    const reopened=await ctx.newPage();
    const renewal=reopened.waitForResponse(r=>r.url().endsWith('/api/session/renew'));
    await reopened.goto(url);
    await expect(reopened.locator('#user-name')).toHaveText('long_session');
    expect(await (await renewal).headerValue('set-cookie')).toContain('Max-Age=2592000');
    const fresh=await sessionClock(reopened);
    expect(fresh.expires-fresh.last_active).toBe(30*86400);
    expect(fresh.verified_at).toBe(old.verified_at);
    const post=()=>page.request.post(url+'api/session/renew',{headers,data:{}});
    expect((await post()).headers()['set-cookie']).toBeUndefined();
    expect(await sessionClock(page)).toEqual(fresh);
    await sessionClock(page,'created_at=unixepoch()-89*86400,last_active=unixepoch()-7200,expires=unixepoch()+86400');
    expect((await post()).ok()).toBe(true);
    const capped=await sessionClock(page);
    expect(capped.expires-capped.created_at).toBe(90*86400);
    await sessionClock(page,'created_at=unixepoch()-90*86400');
    expect((await post()).status()).toBe(401);
    await sessionClock(page,'created_at=unixepoch()-40*86400,last_active=unixepoch()-30*86400');
    expect((await post()).status()).toBe(401);
    expect((await page.request.get(url+'api/workspace',{headers})).status()).toBe(401);
  } finally { await ctx.close(); }
});

test('session: expired autosave resumes in place with selection, scroll and folder intact',async({page,request})=>{
  await createUser(request,'restore_draft');
  await login(page,'restore_draft','test-password');
  await page.context().clearCookies();
  const draft = Array.from({length:160},(_,i)=>'第 '+i+' 行测试内容').join('\n');
  await value(page,draft);
  const cm = page.locator('#markdown-editor .CodeMirror');
  await cm.evaluate(el=>{
    const editor=el.CodeMirror;
    editor.focus(); editor.setSelection({line:69,ch:1},{line:69,ch:5}); editor.scrollTo(0,1350);
  });
  const position=()=>cm.evaluate(el=>[el.CodeMirror.listSelections(),el.CodeMirror.getScrollInfo().top,
    document.querySelector('#markdown-preview').scrollTop,document.querySelector('.folder-row.selected').innerText]);
  await expect(page.locator('#verify-account')).toHaveValue('restore_draft');
  await expect(page.locator('#verify-account')).not.toBeEditable();
  const before=await position();
  expect(before[1]).toBeGreaterThan(0);
  await reverify(page,'wrong-password');
  await expect(page.locator('#verify-session .account-error')).toContainText('密码错误');
  await expect(page.locator('#verify-password')).toHaveValue('');
  await reverify(page);
  await expect(page.locator('#verify-session')).toHaveCount(0);
  await expect(page.locator('#save-status')).toHaveText('已保存到线上云盘');
  expect(await position()).toEqual(before);
  expect(await readFile(path.join(root,'doc','restore_draft','欢迎来到墨页.md'),'utf8')).toBe(draft);
});

test('session: administrator step-up protects management and can be cancelled',async({page})=>{
  await login(page);
  const old=await sessionClock(page,'verified_at=unixepoch()-43200');
  const headers={'X-Moye-User':old.uid,'X-Moye-Request':'1'};
  expect((await page.request.get(url+'api/workspace',{headers})).ok()).toBe(true);
  expect((await page.request.post(url+'api/users',{headers,data:{}})).status()).toBe(428);
  expect((await page.request.put(url+'api/password',{headers,data:{}})).status()).toBe(428);
  await page.locator('#admin-entry').click();
  await expect(page.locator('#verify-note')).toContainText('12 小时');
  await page.locator('#verify-cancel').click();
  await expect(page.locator('.user-table')).toHaveCount(0);
  await page.locator('#admin-entry').click();
  await reverify(page,adminPass);
  await expect(page.locator('.user-table')).toBeVisible();
  expect((await sessionClock(page)).verified_at).toBeGreaterThan(old.verified_at);
});

test('session: offline draft retries on reconnect without prompting for a password',async({page,request})=>{
  await createUser(request,'offline_save');
  await login(page,'offline_save','test-password');
  await page.context().setOffline(true);
  await value(page,'离线草稿');
  await expect(page.locator('#save-status')).toContainText('网络连接异常，恢复后自动重试');
  await expect(page.locator('#verify-session')).toHaveCount(0);
  await page.context().setOffline(false);
  await expect(page.locator('#save-status')).toHaveText('已保存到线上云盘');
  expect(await readFile(path.join(root,'doc','offline_save','欢迎来到墨页.md'),'utf8')).toBe('离线草稿');
});

test('session: resume after expiry keeps newer cloud revision and local edits separate',async({page,request})=>{
  await createUser(request,'restore_conflict');
  await login(page,'restore_conflict','test-password');
  const other=await page.context().newPage();
  await other.goto(url);
  await expect(other.locator('#user-name')).toHaveText('restore_conflict');
  await value(other,'其他窗口的版本');
  await expect(other.locator('#save-status')).toHaveText('已保存到线上云盘');
  await sessionClock(page,'expires=unixepoch()-1');
  await value(page,'本页未提交');
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(page.locator('#verify-session')).toBeVisible();
  await reverify(page);
  await expect(page.locator('#save-status')).toContainText('其他窗口更新');
  expect(await page.locator('#markdown-editor .CodeMirror').evaluate(el=>el.CodeMirror.getValue())).toBe('本页未提交');
  expect(await readFile(path.join(root,'doc','restore_conflict','欢迎来到墨页.md'),'utf8')).toBe('其他窗口的版本');
});

test('session: another tab switching accounts blocks writes until original identity returns',async({page,request})=>{
  await createUser(request,'original_writer'); await createUser(request,'another_writer');
  await login(page,'original_writer','test-password');
  const headers={'X-Moye-Request':'1'};
  const switchTo=account=>page.request.post(url+'api/login',{headers,data:{account,password:'test-password'}});
  expect((await switchTo('another_writer')).ok()).toBe(true);
  await value(page,'仅属于原账号的内容');
  await expect(page.locator('#verify-note')).toContainText('账号已变更');
  await reverify(page);
  await expect(page.locator('#verify-session [type=submit]')).toBeEnabled();
  expect((await (await page.request.get(url+'api/session')).json()).user.account).toBe('another_writer');
  expect((await switchTo('original_writer')).ok()).toBe(true);
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(page.locator('#save-status')).toHaveText('已保存到线上云盘');
  expect(await readFile(path.join(root,'doc','original_writer','欢迎来到墨页.md'),'utf8')).toBe('仅属于原账号的内容');
  expect(await readFile(path.join(root,'doc','another_writer','欢迎来到墨页.md'),'utf8')).not.toContain('仅属于原账号的内容');
});

test('session: migration retains active legacy cookies without reviving expired ones',()=>{
  require('node:child_process').execFileSync(require('../scripts/start-moye.cjs').findPython(),['-c',`
import server, tempfile, sqlite3, time
from types import SimpleNamespace
from pathlib import Path
with tempfile.TemporaryDirectory() as tmp:
    server.DATA = Path(tmp)
    now = int(time.time())
    with sqlite3.connect(server.DATA / 'accounts.sqlite3') as db:
        db.execute("CREATE TABLE sessions(token TEXT PRIMARY KEY, uid TEXT, expires INTEGER)")
        db.execute("CREATE TABLE users(id TEXT PRIMARY KEY, account TEXT, name TEXT, email TEXT, phone TEXT, avatar INTEGER, admin INTEGER, hash TEXT)")
        db.execute("INSERT INTO users(id,admin,account) VALUES('uid',1,'admin')")
        db.executemany("INSERT INTO sessions VALUES(?,'uid',?)",[(server.token_key('active'),now+43100),(server.token_key('expired'),now-1)])
    db.close()
    server.initialize()
    with server.database() as db, db:
        assert not server.session_user(db,server.token_key('expired'))
        record = server.session_user(db,server.token_key('active'))
        assert record['created_at']==record['verified_at']==now-100
        request = SimpleNamespace(method='POST',headers={'Cookie':'moye_session=active','X-Moye-User':'uid'},query_params={},client=None)
        api = server.WebAPI(request,'https://example.org/moye',None,None)
        api.api(db,'session/renew',{})
        assert 'Max-Age=2592000; Secure' in api.cookie
        updated = dict(server.session_user(db,server.token_key('active')))
    server.initialize()
    with server.database() as db:
        assert updated==dict(server.session_user(db,server.token_key('active')))
`]);
});

test('session: hidden tabs stay idle, wake probes check without extending, activity renews',async({page,request})=>{
  await createUser(request,'idle_tab');
  await page.clock.install();
  await login(page,'idle_tab','test-password');
  await page.waitForLoadState('networkidle');
  const old=await sessionClock(page,'created_at=created_at-7200,last_active=last_active-7200,expires=expires-7200');
  const probes=[];
  page.on('request',r=>{ if(r.url().includes('/api/session')) probes.push(r.url()); });
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{value:true,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.fastForward(4*3600000);
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  expect(await sessionClock(page)).toEqual(old);
  expect(probes).toHaveLength(0);
  await page.evaluate(()=>{delete document.hidden;});
  const probe=page.waitForResponse(r=>r.url().endsWith('/api/session'));
  await page.clock.fastForward(3*3600000);
  await probe;
  expect(await sessionClock(page)).toEqual(old);
  const renewal=page.waitForResponse(r=>r.url().endsWith('/api/session/renew'));
  await page.keyboard.press('ArrowDown');
  await renewal;
  expect((await sessionClock(page)).last_active).toBeGreaterThan(old.last_active);
  await sessionClock(page,'expires=unixepoch()-1');
  await page.clock.fastForward(2*3600000);
  await expect(page.locator('#verify-session')).toBeVisible();
});

test('session: deleting and recreating the same login cannot inherit a pending save',async({page,request})=>{
  await createUser(request,'recycled');
  await login(page,'recycled','test-password');
  const old=await sessionClock(page);
  const admin=(await (await request.get(url+'api/session')).json()).user;
  const headers={'X-Moye-Request':'1','X-Moye-User':admin.id};
  expect((await request.delete(url+'api/users/'+old.uid,{headers,data:{}})).ok()).toBe(true);
  await createUser(request,'recycled');
  await value(page,'原用户的内容');
  await expect(page.locator('#verify-account')).toHaveValue('recycled');
  await reverify(page);
  await expect(page.locator('#verify-note')).toContainText('账号已变更');
  expect((await (await page.request.get(url+'api/session')).json()).user).toBeNull();
  expect(await readFile(path.join(root,'doc','recycled','欢迎来到墨页.md'),'utf8')).not.toContain('原用户的内容');
});

test('session: temporary outage on browser restart automatically rechecks the cookie',async({page,request})=>{
  await createUser(request,'reopen_session');
  await login(page,'reopen_session','test-password');
  await page.route('**/api/session',route=>route.fulfill({status:503,body:'maintenance'}),{times:1});
  await page.clock.install();
  await page.reload();
  await expect(page.locator('#login-error')).toHaveText('网络连接异常，恢复后自动重试');
  await page.clock.fastForward(16000);
  await expect(page.locator('#user-name')).toHaveText('reopen_session');
  await expect(page.locator('#user-name')).toBeVisible();
});
