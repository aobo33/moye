const { test, expect } = require('@playwright/test');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const appURL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const storageKey = 'moye.workspace.v1';

async function workspace(page) { return page.evaluate((key) => JSON.parse(localStorage.getItem(key)), storageKey); }
async function open(page) {
  await page.goto(appURL);
  await page.locator('#guest-login').click();
  await expect(page.locator('#save-status')).toHaveText('已自动保存到浏览器');
  await expect(page.locator('#document-list .folder-section')).toHaveCount(1);
}
function folder(page, name) { return page.locator('.folder-section').filter({ has: page.getByRole('button', { name: '打开目录：' + name, exact: true }) }); }
async function addFolder(page, name) {
  await page.locator('#new-folder').click();
  await page.locator('#folder-name').fill(name);
  await page.locator('#save-folder').click();
  await expect(page.locator('#app-dialog')).not.toBeVisible();
}
async function pickTarget(page, name) {
  await page.locator('#move-folder-options label').filter({ has: page.locator('.move-folder-name', { hasText: name }) }).locator('input').check();
}

test('a fresh workspace has only the default directory and no move destination', async ({ page }) => {
  await open(page);
  await expect(page.locator('.folder-name')).toHaveText(['默认目录']);
  await expect(page.locator('.folder-count')).toHaveText('2');
  await expect(page.locator('#document-folder')).toHaveText('默认目录');
  await page.locator('#move-document').click();
  await expect(page.locator('#move-folder-options input')).toHaveCount(1);
  await expect(page.locator('#move-folder-options input')).toBeDisabled();
  await expect(page.locator('#confirm-move')).toBeDisabled();
  await expect(page.locator('#move-folder-hint')).toContainText('请先');
  await page.locator('#cancel-move').click();
  expect((await workspace(page)).folders.map((item) => item.name)).toEqual(['默认目录']);
});

test('existing drafts migrate into the default directory without changing their content or IDs', async ({ page }) => {
  const legacy = { version: 1, theme: 'dark', activeId: 'old-b', documents: [{ id: 'old-a', title: '原文档A', content: '# 原内容A', updatedAt: 10 }, { id: 'old-b', title: '原文档B', content: '# 原内容B\n\n中文 🌱', updatedAt: 20 }] };
  await page.addInitScript(({ key, legacy }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(legacy)); }, { key: storageKey, legacy });
  await open(page);
  await expect(page.locator('#document-title')).toHaveValue('原文档B');
  await expect(page.locator('#markdown-preview h1')).toHaveText('原内容B');
  await expect(folder(page, '默认目录').locator('.document-row')).toHaveCount(2);
  const migrated = await workspace(page);
  expect(migrated.documents.map(({ folderId, ...doc }) => doc)).toEqual(legacy.documents);
  expect(migrated.documents.every((doc) => doc.folderId === migrated.folders[0].id)).toBe(true);
  await page.reload();
  expect((await workspace(page)).documents).toEqual(migrated.documents);
  await expect(page.locator('body')).toHaveClass(/dark/);
});

test('directory creation validates names and the default directory can be renamed', async ({ page }) => {
  await open(page);
  const original = (await workspace(page)).documents[0];
  await page.locator('#new-folder').click();
  await page.locator('#folder-name').fill('   ');
  await page.locator('#save-folder').click();
  await expect(page.locator('#folder-error')).toContainText('请输入');
  await page.locator('#folder-name').fill('默认目录');
  await page.locator('#save-folder').click();
  await expect(page.locator('#folder-error')).toContainText('同名目录');
  await page.locator('#cancel-folder').click();
  await page.getByRole('button', { name: '修改目录：默认目录', exact: true }).click();
  await page.locator('#folder-name').fill('  工作笔记  ');
  await page.locator('#save-folder').click();
  await expect(page.locator('#document-folder')).toHaveText('工作笔记');
  expect((await workspace(page)).documents[0]).toEqual(original);
  await addFolder(page, '个人笔记');
  await expect(page.locator('#editor-view')).toHaveClass(/no-document/);
  await expect(page.locator('#empty-folder-description')).toContainText('个人笔记');
  await page.getByRole('button', { name: '修改目录：个人笔记', exact: true }).click();
  await page.locator('#folder-name').fill('工作笔记');
  await page.locator('#save-folder').click();
  await expect(page.locator('#folder-error')).toContainText('同名目录');
  await page.locator('#cancel-folder').click();
  await page.reload();
  await expect(page.locator('.folder-name')).toHaveText(['个人笔记', '工作笔记']);
  await expect(page.locator('#empty-folder-description')).toContainText('个人笔记');
});

test('nonempty directories cannot be deleted and documents stay intact', async ({ page }) => {
  await open(page);
  const saved = await workspace(page);
  await page.getByRole('button', { name: '删除目录：默认目录', exact: true }).click();
  await expect(page.locator('#dialog-title')).toHaveText('目录中还有文档');
  await expect(page.locator('#dialog-content')).toContainText('2 份文档');
  await expect(page.locator('#confirm-delete-folder')).toHaveCount(0);
  await page.locator('#folder-delete-blocked').click();
  expect(await workspace(page)).toEqual(saved);
  await expect(page.locator('#markdown-preview h1')).toHaveText('给想法，一个安静的地方。');
});

test('moving a document requires a selected destination and confirmation, retaining content and undo history', async ({ page }) => {
  await open(page);
  await addFolder(page, '归档');
  await page.getByRole('button', { name: '打开目录：默认目录', exact: true }).click();
  await page.locator('#markdown-editor .CodeMirror').evaluate((el) => { el.CodeMirror.setValue('# 移动前的文字\n\n**正文** 🌱'); el.CodeMirror.replaceRange('补充', { line: 2, ch: 9 }); });
  await expect(page.locator('#save-status')).toHaveText('已自动保存到浏览器');
  const before = (await workspace(page)).documents[0];
  const undoBefore = await page.locator('#markdown-editor .CodeMirror').evaluate((el) => el.CodeMirror.historySize());
  await page.locator('#move-document').click();
  await expect(page.locator('#confirm-move')).toBeDisabled();
  await pickTarget(page, '归档');
  await page.locator('#cancel-move').click();
  expect((await workspace(page)).documents[0]).toEqual(before);
  await page.locator('#move-document').click();
  await pickTarget(page, '归档');
  await page.locator('#confirm-move').click();
  await expect(page.locator('#document-folder')).toHaveText('归档');
  await expect(folder(page, '归档').locator('.document-row')).toHaveCount(1);
  await expect(folder(page, '默认目录').locator('.document-row')).toHaveCount(1);
  const after = (await workspace(page)).documents[0];
  expect(after.id).toBe(before.id); expect(after.title).toBe(before.title); expect(after.content).toBe(before.content); expect(after.updatedAt).toBe(before.updatedAt);
  expect(after.folderId).not.toBe(before.folderId);
  expect(await page.locator('#markdown-editor .CodeMirror').evaluate((el) => el.CodeMirror.historySize())).toEqual(undoBefore);
  await page.reload();
  await expect(page.locator('#document-folder')).toHaveText('归档');
  expect((await workspace(page)).documents[0]).toEqual(after);
});

test('empty directory deletion can be cancelled and confirmed, including the emptied default directory', async ({ page }) => {
  await open(page);
  await addFolder(page, '工作');
  await page.getByRole('button', { name: '打开目录：默认目录', exact: true }).click();
  await page.getByRole('button', { name: '移动文档：欢迎使用墨页', exact: true }).click(); await pickTarget(page, '工作'); await page.locator('#confirm-move').click();
  await page.getByRole('button', { name: '打开目录：默认目录', exact: true }).click();
  await page.getByRole('button', { name: '移动文档：欢迎来到墨页', exact: true }).click(); await pickTarget(page, '工作'); await page.locator('#confirm-move').click();
  await page.getByRole('button', { name: '删除目录：默认目录', exact: true }).click();
  await page.locator('#cancel-delete-folder').click();
  await expect(page.locator('.folder-section')).toHaveCount(2);
  await page.getByRole('button', { name: '删除目录：默认目录', exact: true }).click();
  await page.locator('#confirm-delete-folder').click();
  await expect(page.locator('.folder-name')).toHaveText(['工作']);
  await expect(page.locator('#document-folder')).toHaveText('工作');
  await page.reload();
  await expect(page.locator('.folder-name')).toHaveText(['工作']);
  await expect(page.locator('#markdown-preview h1')).toHaveText('给想法，一个安静的地方。');
});

test('creating, importing and opening converted documents uses the currently selected directory', async ({ page }) => {
  await open(page);
  await addFolder(page, '项目');
  await page.locator('#empty-new-document').click();
  await expect(page.locator('#document-folder')).toHaveText('项目');
  await page.locator('#file-input').setInputFiles({ name: '导入的文档.md', mimeType: 'text/markdown', buffer: Buffer.from('# 导入内容') });
  await expect(page.locator('#document-title')).toHaveValue('导入的文档');
  await expect(page.locator('#document-folder')).toHaveText('项目');
  await page.locator('[data-view="html-markdown"]').click();
  await page.locator('#html-example').click(); await page.locator('#use-converted').click();
  await expect(page.locator('#document-folder')).toHaveText('项目');
  await expect(folder(page, '项目').locator('.document-row')).toHaveCount(3);
  await expect(folder(page, '默认目录').locator('.document-row')).toHaveCount(2);
});

test('empty workspaces persist without recreating documents or directories until a new document is requested', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await open(page);
  await page.getByRole('button', { name: '删除文档：欢迎使用墨页', exact: true }).click();
  await page.locator('#confirm-delete').click();
  await page.getByRole('button', { name: '删除文档：欢迎来到墨页', exact: true }).click();
  await page.locator('#confirm-delete').click();
  await expect(page.locator('#editor-view')).toHaveClass(/no-document/);
  expect((await workspace(page)).documents).toEqual([]);
  await page.reload();
  await expect(page.locator('#empty-folder-title')).toHaveText('这个目录还没有文档');
  await page.getByRole('button', { name: '删除目录：默认目录', exact: true }).click();
  await page.locator('#confirm-delete-folder').click();
  expect((await workspace(page)).folders).toEqual([]);
  await page.reload();
  await expect(page.locator('#empty-folder-title')).toHaveText('从一个目录开始');
  await expect(page.locator('.folder-section')).toHaveCount(0);
  await page.keyboard.press((process.platform === 'darwin' ? 'Meta' : 'Control') + '+s');
  await expect(page.locator('#toast')).toContainText('请先新建');
  await page.locator('#new-document').click();
  await expect(page.locator('.folder-name')).toHaveText(['默认目录']);
  await expect(page.locator('#document-folder')).toHaveText('默认目录');
  expect((await workspace(page)).documents).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('directory names are displayed as text and moving a non-current row preserves the open document', async ({ page }) => {
  await open(page);
  const original = (await workspace(page)).documents[0];
  const name = '<img src=x onerror=alert(1)>';
  await addFolder(page, name);
  await page.locator('#empty-new-document').click();
  await page.locator('#document-title').fill('新目录内文档'); await page.locator('#document-title').press('Enter');
  const selected = (await workspace(page)).activeId;
  await page.getByRole('button', { name: '移动文档：欢迎使用墨页', exact: true }).click();
  await pickTarget(page, name); await page.locator('#confirm-move').click();
  expect((await workspace(page)).activeId).toBe(selected);
  await expect(page.locator('#document-title')).toHaveValue('新目录内文档');
  await expect(page.locator('#document-list img')).toHaveCount(0);
  await expect(folder(page, name).locator('.document-row')).toHaveCount(2);
  expect((await workspace(page)).documents.find((doc) => doc.id === original.id).content).toBe(original.content);
});

test('phone directory drawer supports creating directories, switching documents and moving them', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(appURL);
  await page.locator('#guest-login').click();
  await expect(page.locator('#markdown-preview h1')).toBeVisible();
  await page.locator('#mobile-library-button').click();
  await expect(page.locator('#document-library')).toBeVisible();
  await addFolder(page, '手机笔记');
  await page.locator('#sidebar-new').click();
  await expect(page.locator('#document-library')).not.toBeVisible();
  await expect(page.locator('#document-folder')).toHaveText('手机笔记');
  await page.locator('#move-document').click();
  await pickTarget(page, '默认目录'); await page.locator('#confirm-move').click();
  await expect(page.locator('#document-folder')).toHaveText('默认目录');
  await page.locator('#mobile-library-button').click();
  await expect(folder(page, '默认目录').locator('.document-row')).toHaveCount(3);
  await page.getByRole('button', { name: '删除目录：手机笔记', exact: true }).click();
  await page.locator('#confirm-delete-folder').click();
  await page.locator('#close-library').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('mobile-folders.png') });
});

test('clicking a directory immediately after editing a document name saves the name and navigates', async ({ page }) => {
  await open(page);
  await addFolder(page, '其它目录');
  await page.getByRole('button', { name: '打开目录：默认目录', exact: true }).click();
  await page.locator('#document-title').fill('刚修改的名称');
  // This click first blurs the title field, then opens the directory.
  await page.getByRole('button', { name: '打开目录：其它目录', exact: true }).click();
  await expect(page.locator('#empty-folder-description')).toContainText('其它目录');
  expect((await workspace(page)).documents[0].title).toBe('刚修改的名称');
  await page.getByRole('button', { name: '打开目录：默认目录', exact: true }).click();
  await expect(page.locator('#document-title')).toHaveValue('刚修改的名称');
});
