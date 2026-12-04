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
  server = spawn('python3',['server.py','--port','0','--data',root],{cwd:path.resolve(__dirname,'..'),env:{...process.env,MOYE_INITIAL_ADMIN_PASSWORD:adminPass}});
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
async function expectCurrentStorage(page, title) {
  const current = page.locator('.storage-choice[aria-current="true"]');
  await expect(current.locator('strong')).toHaveText(title);
  await expect(current.locator('.storage-current')).toContainText('当前使用');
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
test('tourist login and profile controls respect the guest boundary',async({page}) => {
  await page.goto(url);
  await expect(page.getByRole('heading',{name:'欢迎使用墨页文档'})).toBeVisible();
  await page.locator('#guest-login').click();
  await expect(page.locator('#user-name')).toHaveText('游客');
  for(const action of ['#user-info','#user-password']) {
    await menu(page,action); await expect(page.locator('#toast')).toHaveText('游客模式不支持');
  }
  await expect(page.getByRole('link',{name:/Built with Editor/})).toHaveCount(0);
  await page.locator('#user-button').click();
  await expect(page.locator('#user-password + #menu-storage')).toHaveText('存储设置');
  await page.getByRole('button',{name:'存储设置', exact:true}).click();
  await expect(page.getByRole('dialog',{name:'存储设置'})).toBeVisible();
  await expect(page.locator('.storage-choice code')).toHaveText('/moye/doc/default/');
  await expectCurrentStorage(page, '浏览器草稿');
  await expect(page.locator('#pick-local')).toHaveCount(0);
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
  await menu(page, '#menu-storage');
  await expect(page.locator('.storage-choice code')).toHaveText('/moye/doc/Guest/');
  await expectCurrentStorage(page, '线上云盘目录');
  await expect(page.locator('#pick-local, #use-cloud')).toHaveCount(0);

  // Simulate the local directory saved by this account before the restriction.
  await page.evaluate(async id => {
    const handle = await (await navigator.storage.getDirectory()).getDirectoryHandle('已有目录', {create:true});
    await MoyeDirectory.preference(id, {handle});
  }, user.id);
  await page.reload();
  await expect(page.locator('#user-name')).toBeVisible();
  await menu(page, '#menu-storage');
  await expect(page.locator('.storage-choice code')).toHaveText('已有目录');
  await expectCurrentStorage(page, '本地存储目录');
  await expect(page.locator('#pick-local, #use-cloud')).toHaveCount(0);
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
  const ctx=await browser.newContext();
  const other=await ctx.newPage();
  try {
    await login(other,'reader','test-password');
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
    await expect(p.locator('.document-row')).toHaveCount(0);
    await menu(p,'#user-exit'); await login(p,'cloud_user','test-password');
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
  await menu(page,'#menu-storage'); await page.locator('#pick-local').click();
  await expect(page.locator('#markdown-preview h1')).toHaveText('来自目录');
  await value(page,'# 本地修改'); await expect(page.locator('#save-status')).toHaveText('已保存到本地目录');
  async function disk(){return page.evaluate(async()=> (await (await (await window.showDirectoryPicker()).getFileHandle('已有文件.md')).getFile()).text());}
  expect(await disk()).toBe('# 本地修改');
  await page.reload(); await expect(page.locator('#markdown-preview h1')).toHaveText('本地修改');
  await page.evaluate(async()=>{const f=await (await window.showDirectoryPicker()).getFileHandle('已有文件.md');const w=await f.createWritable();await w.write('# 外部更新');await w.close();});
  await menu(page,'#menu-storage');
  await expectCurrentStorage(page, '本地存储目录');
  await page.locator('#reread-local').click(); await expect(page.locator('#markdown-preview h1')).toHaveText('外部更新');
  await menu(page,'#menu-storage'); await page.locator('#use-cloud').click();
  await expect(page.getByRole('dialog',{name:'存储设置'})).toBeHidden();
  await menu(page,'#menu-storage');
  await expect(page.locator('.storage-choice code')).toHaveText('/moye/doc/local_user/');
  await expectCurrentStorage(page, '线上云盘目录');
  await expect(page.locator('#use-cloud')).toHaveCount(0);
  await page.getByRole('button',{name:'关闭', exact:true}).click();
  await expect(page.locator('.document-row')).toHaveCount(0);
  expect(await disk()).toBe('# 外部更新');
  await page.reload();await expect(page.locator('.document-row')).toHaveCount(0);
});
test('local edits preserve an externally changed file and stay available to download',async({page,request})=>{
  await createUser(request,'conflict_user');
  await page.addInitScript(()=>{ window.showDirectoryPicker=async()=> (await navigator.storage.getDirectory()).getDirectoryHandle('手稿',{create:true}); });
  await login(page,'conflict_user','test-password');
  await menu(page,'#menu-storage'); await page.locator('#pick-local').click();
  await expect(page.getByRole('dialog',{name:'存储设置'})).toBeHidden();
  await menu(page,'#menu-storage');
  await expect(page.locator('.storage-choice').last()).toContainText('手稿');
  await page.getByRole('button',{name:'关闭', exact:true}).click();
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
    const decoded = require('node:child_process').execFileSync('python3',['-c',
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
