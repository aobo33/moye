const { test, expect } = require('@playwright/test');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const fs = require('node:fs/promises');
const appURL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;

async function open(page) {
  await page.goto(appURL);
  await page.locator('#guest-login').click();
  await expect(page.locator('#save-status')).toHaveText('已自动保存到浏览器');
  await expect(page.locator('#markdown-preview h1')).toBeVisible();
}
async function setMarkdown(page, content) {
  await page.locator('#markdown-editor .CodeMirror').evaluate((el, value) => el.CodeMirror.setValue(value), content);
}
async function setHTML(page, content) {
  await page.locator('[data-view="html-markdown"]').click();
  await page.locator('#html-input .CodeMirror').evaluate((el, value) => el.CodeMirror.setValue(value), content);
  await page.locator('#convert-html').click();
}
async function converted(page) {
  return page.locator('#converted-markdown .CodeMirror').evaluate((el) => el.CodeMirror.getValue());
}
async function paste(page, plain, html = '') {
  return page.locator('#markdown-editor .CodeMirror').evaluate((el, clipboard) => {
    const data = new DataTransfer();
    data.setData('text/plain', clipboard.plain);
    if (clipboard.html) data.setData('text/html', clipboard.html);
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
    el.CodeMirror.getInputField().dispatchEvent(event);
    return event.defaultPrevented;
  }, { plain, html });
}
async function downloadedText(page, action) {
  const pending = page.waitForEvent('download');
  await action();
  const download = await pending;
  return { name: download.suggestedFilename(), text: await fs.readFile(await download.path(), 'utf8') };
}

test('double-click file works offline with no external requests or page errors', async ({ page, context }) => {
  const errors = [];
  const remote = [];
  const failed = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('requestfailed', (request) => failed.push(request.url()));
  page.on('request', (request) => { if (/^https?:/.test(request.url())) remote.push(request.url()); });
  await context.setOffline(true);
  await open(page);
  await expect(page.locator('#markdown-editor .CodeMirror')).toBeVisible();
  await page.locator('#source-tab').click();
  await expect(page.locator('#html-output')).toBeVisible();
  await page.locator('[data-view="html-markdown"]').click();
  await page.locator('#html-example').click();
  expect(await converted(page)).toContain('# 把想法写下来');
  expect(errors).toEqual([]);
  expect(remote).toEqual([]);
  expect(failed).toEqual([]);
});

test('Markdown renders GFM, Unicode, highlighted code and sanitized HTML', async ({ page }) => {
  await open(page);
  await setMarkdown(page, '# 中文😀\n\n**加粗** 和 ~~删除~~\n\n- [x] 完成\n- [ ] 待办\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n```javascript\nconst answer = 42;\n```\n\n<script>window.bad=1</script><img src="x" onerror="window.bad=2"><a href="javascript:alert(1)">危险</a>');
  await expect(page.locator('#markdown-preview h1')).toHaveText('中文😀');
  await expect(page.locator('#markdown-preview strong')).toHaveText('加粗');
  await expect(page.locator('#markdown-preview table tbody td')).toHaveCount(2);
  await expect(page.locator('#markdown-preview input[type=checkbox]')).toHaveCount(2);
  await expect(page.locator('#markdown-preview input').first()).toBeDisabled();
  await expect(page.locator('#markdown-preview code .cm-keyword')).toHaveText('const');
  expect(await page.evaluate(() => window.bad)).toBeUndefined();
  await page.locator('#source-tab').click();
  const html = await page.locator('#html-output .CodeMirror').evaluate((el) => el.CodeMirror.getValue());
  expect(html).toContain('<h1');
  expect(html).not.toContain('<script');
  expect(html).not.toContain('onerror');
  expect(html).not.toContain('javascript:');
});

test('HTML converts headings, nested lists, links, tables, tasks and code fences', async ({ page }) => {
  await open(page);
  await setHTML(page, '<h1>标题</h1><p><strong>粗体</strong> <em>斜体</em> <del>删除</del> <a href="https://example.com">链接</a></p><ul><li>外层<ul><li>内层</li></ul></li><li><input type="checkbox" checked>任务</li></ul><table><thead><tr><th>甲</th><th>乙</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table><pre><code class="language-js">const x = "```";\n</code></pre>');
  const markdown = await converted(page);
  expect(markdown).toContain('# 标题');
  expect(markdown).toContain('**粗体**');
  expect(markdown).toContain('*斜体*');
  expect(markdown).toMatch(/~+删除~+/);
  expect(markdown).toContain('[链接](https://example.com)');
  expect(markdown).toContain('[x]');
  expect(markdown).toContain('| 甲 | 乙 |');
  expect(markdown).toContain('````js');
  await page.locator('#use-converted').click();
  await expect(page.locator('#markdown-preview h1')).toHaveText('标题');
  await expect(page.locator('#markdown-preview code')).toHaveText('const x = "```";\n');
});

test('conversion and preview never automatically request external images', async ({ page }) => {
  const imageRequests = [];
  page.on('request', (req) => { if (req.url().includes('tracking-image')) imageRequests.push(req.url()); });
  await open(page);
  await setHTML(page, '<h1>安全内容</h1><img src="https://example.com/tracking-image.png"><script>window.evil=1</script><iframe src="https://example.com/tracking-image"></iframe><style>body{display:none}</style><a href="javascript:alert(1)">恶意链接</a>');
  const output = await converted(page);
  expect(output).toContain('# 安全内容');
  expect(output).not.toContain('window.evil');
  expect(output).not.toContain('javascript:');
  await page.locator('#use-converted').click();
  await expect(page.getByRole('button', { name: '加载外部图片' })).toBeVisible();
  expect(imageRequests).toEqual([]);
  expect(await page.evaluate(() => window.evil)).toBeUndefined();
});

test('empty and headerless tables convert without errors, preserving data and pipes', async ({ page }) => {
  await open(page);
  await setHTML(page, '<table></table><p>空表格后仍有正文</p><table><tr><td>A|B</td><td>**原文**</td></tr><tr><td>下一行</td><td>2</td></tr></table>');
  const output = await converted(page);
  expect(output).toContain('空表格后仍有正文');
  expect(output).toContain('A\\|B');
  expect(output).toContain('下一行');
  await page.locator('#use-converted').click();
  await expect(page.locator('#markdown-preview table tbody td').first()).toHaveText('A|B');
  await expect(page.locator('#markdown-preview table tbody td')).toHaveCount(4);
});

test('rich-text business table becomes five-column Markdown with expanded system names', async ({ page }) => {
  await open(page);
  const input = await fs.readFile(path.join(__dirname, 'fixtures/merged-business-table.html'), 'utf8');
  await setHTML(page, input);
  const output = await converted(page);
  const lines = output.split('\n');
  expect(lines).toHaveLength(17);
  expect(lines[0]).toBe('| 系统 | 需求描述 | 核心业务价值 | 进度 | 上线时间 |');
  expect(lines[1]).toBe('| --- | --- | --- | --- | --- |');
  expect(output).not.toContain('<table');
  expect(output).not.toContain('rowspan');
  expect(output).not.toContain('data-mce');
  await expect(page.locator('#conversion-status')).toContainText('已展开合并单元格');
  await expect(page.locator('#conversion-status')).toContainText('已识别首行表头');
  const result = await downloadedText(page, () => page.locator('#download-converted').click());
  expect(result.text).toBe(output);
  await page.locator('#use-converted').click();
  await expect(page.locator('#markdown-preview table thead th')).toHaveText(['系统', '需求描述', '核心业务价值', '进度', '上线时间']);
  const rows = await page.locator('#markdown-preview table tbody tr').evaluateAll((rows) => rows.map((row) => Array.from(row.cells, (cell) => cell.textContent)));
  const systems = ['系统A', '系统A', '系统A', '系统B', '系统B', '系统C', '系统C', '系统D', '系统E', '系统E', '系统E', '系统E', '系统E', '系统F', '系统F'];
  expect(rows).toHaveLength(15);
  rows.forEach((row, index) => {
    expect(row).toHaveLength(5);
    expect(row[0]).toBe(systems[index]);
    expect(row[1]).toBe('需求' + (index + 1));
    expect(row[2]).toBe('价值' + (index + 1));
  });
  expect(rows[1].slice(3)).toEqual(['40%', '2026年11月26日']);
  expect(rows[12].slice(3)).toEqual(['50%', '2027年1月30日']);
});

test('row and column spans expand together without shifting cells or losing inline formatting', async ({ page }) => {
  await open(page);
  await setHTML(page, '<table><thead><tr><th>甲</th><th>乙</th><th>丙</th></tr></thead><tbody><tr><td rowspan="2" colspan="2"><strong>分组A</strong></td><td>行1</td></tr><tr><td>行2</td></tr><tr><td>分组B</td><td colspan="2">A|B<br>第二行</td></tr></tbody></table>');
  const output = await converted(page);
  expect(output).toContain('| **分组A** | **分组A** | 行1 |');
  expect(output).toContain('| **分组A** | **分组A** | 行2 |');
  await page.locator('#use-converted').click();
  const rows = await page.locator('#markdown-preview table tbody tr').evaluateAll((rows) => rows.map((row) => Array.from(row.cells, (cell) => cell.innerText)));
  expect(rows).toEqual([['分组A', '分组A', '行1'], ['分组A', '分组A', '行2'], ['分组B', 'A|B\n第二行', 'A|B\n第二行']]);
  await expect(page.locator('#markdown-preview tbody strong')).toHaveCount(4);
});

test('rowspan zero ends at its row group and never overwrites the next group', async ({ page }) => {
  await open(page);
  await setHTML(page, '<table><thead><tr><th>分组</th><th>内容</th></tr></thead><tbody><tr><td rowspan="0">A组</td><td>A1</td></tr><tr><td>A2</td></tr></tbody><tbody><tr><td>B组</td><td>B1</td></tr></tbody></table>');
  const output = await converted(page);
  expect(output).toContain('| A组 | A1 |');
  expect(output).toContain('| A组 | A2 |');
  expect(output).toContain('| B组 | B1 |');
  expect(output.split('\n')).toHaveLength(5);
});

test('nested tables are retained with an explicit conversion notice', async ({ page }) => {
  await open(page);
  await setHTML(page, '<table><tr><td>外层<table><tr><td>内层</td></tr></table></td></tr></table>');
  expect(await converted(page)).toContain('<table');
  await expect(page.locator('#conversion-status')).toContainText('1 张嵌套或过大表格保留为 HTML');
});

test('pasted Markdown tables render with borders and header styling in live preview', async ({ page }) => {
  await open(page);
  await setMarkdown(page, '');
  const markdown = '| 系统 | 需求描述 | 核心业务价值 | 进度 | 上线时间 |\n| --- | --- | --- | --- | --- |\n| A系统 | 需求1 | 价值1 | 已上线 | 2026年11月12日 |\n| 需求2 | 价值2 | 20% | 2026年11月19日 | |';
  await page.locator('#source-tab').click();
  expect(await paste(page, markdown)).toBe(true);
  await expect(page.locator('#preview-tab')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#markdown-preview thead th')).toHaveText(['系统', '需求描述', '核心业务价值', '进度', '上线时间']);
  await expect(page.locator('#markdown-preview tbody tr')).toHaveCount(2);
  const style = await page.locator('#markdown-preview td').first().evaluate((cell) => ({ border: getComputedStyle(cell).borderTopWidth, borderStyle: getComputedStyle(cell).borderTopStyle, headerColor: getComputedStyle(cell.closest('table').querySelector('th')).backgroundColor }));
  expect(style.border).toBe('1px');
  expect(style.borderStyle).toBe('solid');
  expect(style.headerColor).not.toBe('rgba(0, 0, 0, 0)');
  // Preserve supplied data verbatim; do not guess how to repair shifted cells.
  expect(await page.locator('#markdown-editor .CodeMirror').evaluate((el) => el.CodeMirror.getValue())).toBe(markdown);
});

test('copying a rendered webpage table converts HTML rather than losing the grid as plain text', async ({ page }) => {
  await open(page);
  await setMarkdown(page, '');
  const html = '<table><thead><tr><th>系统</th><th>需求描述</th></tr></thead><tbody><tr><td rowspan="2">A系统</td><td><strong>需求1</strong></td></tr><tr><td>需求2</td></tr></tbody></table>';
  expect(await paste(page, '系统\t需求描述\nA系统\t需求1\n\t需求2', html)).toBe(true);
  await expect(page.locator('#markdown-preview tbody tr')).toHaveCount(2);
  await expect(page.locator('#markdown-preview tbody tr td:first-child')).toHaveText(['A系统', 'A系统']);
  await expect(page.locator('#markdown-preview strong')).toHaveText('需求1');
  const saved = await downloadedText(page, () => page.locator('#save-markdown').click());
  expect(saved.text).toContain('| A系统 | **需求1** |');
  expect(saved.text).toContain('| A系统 | 需求2 |');
  expect(saved.text).not.toContain('<table');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  expect(await page.locator('#markdown-editor .CodeMirror').evaluate((el) => el.CodeMirror.getValue())).toBe('');
});

test('spreadsheet TSV paste supports quoted multiline cells, pipes and literal HTML characters', async ({ page }) => {
  await open(page);
  await setMarkdown(page, '');
  expect(await paste(page, '名称\t备注\r\n条目A\t"第一行\n第二行"\r\n条目B\t"A|B 和 <b>原文</b>"\r\n')).toBe(true);
  await expect(page.locator('#markdown-preview thead th')).toHaveText(['名称', '备注']);
  await expect(page.locator('#markdown-preview tbody tr')).toHaveCount(2);
  const values = await page.locator('#markdown-preview tbody tr').evaluateAll((rows) => rows.map((row) => Array.from(row.cells, (cell) => cell.innerText)));
  expect(values).toEqual([['条目A', '第一行\n第二行'], ['条目B', 'A|B 和 <b>原文</b>']]);
  await expect(page.locator('#markdown-preview b')).toHaveCount(0);
});

test('a table pasted into surrounding prose becomes a separate block and leaves the prose intact', async ({ page }) => {
  await open(page);
  await setMarkdown(page, '前文后文');
  await page.locator('#markdown-editor .CodeMirror').evaluate((el) => el.CodeMirror.setCursor({ line: 0, ch: 2 }));
  expect(await paste(page, '| 名称 | 数量 |\n| --- | --- |\n| 商品A | 3 |')).toBe(true);
  await expect(page.locator('#markdown-preview table')).toHaveCount(1);
  await expect(page.locator('#markdown-preview p')).toHaveText(['前文', '后文']);
  await expect(page.locator('#markdown-preview tbody td')).toHaveText(['商品A', '3']);
});

test('genuine Markdown wins over clipboard HTML and the HTML source contains the pasted table', async ({ page }) => {
  await open(page);
  await setMarkdown(page, '');
  await page.locator('#source-tab').click();
  const markdown = '| 名称 | 数量 |\n| --- | --- |\n| 正确内容 | 3 |';
  expect(await paste(page, markdown, '<table><tr><td>错误内容</td></tr></table>')).toBe(true);
  expect(await page.locator('#markdown-editor .CodeMirror').evaluate((el) => el.CodeMirror.getValue())).toBe(markdown);
  await page.locator('#source-tab').click();
  expect(await page.locator('#html-output .CodeMirror').evaluate((el) => el.CodeMirror.getValue())).toContain('正确内容');
});

test('ordinary text and code examples are left to normal paste behavior', async ({ page }) => {
  await open(page);
  await setMarkdown(page, '');
  expect(await paste(page, '普通文本，不是表格')).toBe(false);
  const fenced = '```markdown\n| A | B |\n| --- | --- |\n| 1 | 2 |\n```';
  expect(await paste(page, fenced, '<table><tr><td>代码里的表格</td></tr></table>')).toBe(false);
  await setMarkdown(page, '~~~markdown\n\n~~~');
  await page.locator('#markdown-editor .CodeMirror').evaluate((el) => el.CodeMirror.setCursor({ line: 1, ch: 0 }));
  expect(await paste(page, '名称\t数量\nA\t1', '<table><tr><td>代码</td></tr></table>')).toBe(false);
});

test('untrusted table paste removes scripts and never automatically fetches image URLs', async ({ page }) => {
  const requests = [];
  page.on('request', (req) => { if (req.url().includes('paste-tracker')) requests.push(req.url()); });
  await open(page);
  await setMarkdown(page, '');
  expect(await paste(page, '名称\t备注\nA\t图片', '<table><tr><th>名称</th><th>备注</th></tr><tr><td>A</td><td><img src="https://example.com/paste-tracker.png" onerror="window.pasteAttack=1"><script>window.pasteAttack=2</script><a href="javascript:alert(1)">链接</a></td></tr></table>')).toBe(true);
  await expect(page.locator('#markdown-preview tbody tr')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '加载外部图片' })).toBeVisible();
  expect(await page.evaluate(() => window.pasteAttack)).toBeUndefined();
  expect(requests).toEqual([]);
  const md = await page.locator('#markdown-editor .CodeMirror').evaluate((el) => el.CodeMirror.getValue());
  expect(md).not.toContain('onerror');
  expect(md).not.toContain('javascript:');
});

test('heading links work and untrusted IDs cannot collide with app controls', async ({ page }) => {
  await open(page);
  await setMarkdown(page, '[跳到标题](#中文标题)\n\n# 中文标题\n\n<div id="save-status">正文</div>');
  await expect(page.locator('#markdown-preview h1')).toHaveAttribute('id', 'moye-heading-中文标题');
  await expect(page.locator('#markdown-preview a')).toHaveAttribute('href', '#moye-heading-中文标题');
  await expect(page.locator('#save-status')).toHaveCount(1);
  await expect(page.locator('#markdown-preview #user-content-save-status')).toHaveText('正文');
});

test('import and export preserve UTF-8 and export a standalone sanitized HTML file', async ({ page, context }) => {
  await open(page);
  const input = '\uFEFF# 导入文档😀\n\n你好，**世界**！\n\n<script>window.bad=1</script>';
  await page.locator('#file-input').setInputFiles({ name: '中文文档.md', mimeType: 'text/markdown', buffer: Buffer.from(input) });
  await expect(page.locator('#document-title')).toHaveValue('中文文档');
  await expect(page.locator('#markdown-preview h1')).toHaveText('导入文档😀');
  const markdown = await downloadedText(page, () => page.locator('#save-markdown').click());
  expect(markdown.name).toBe('中文文档.md');
  expect(markdown.text).toBe(input.replace(/^\uFEFF/, ''));
  const html = await downloadedText(page, () => page.locator('#export-html').click());
  expect(html.name).toBe('中文文档.html');
  expect(html.text).toContain('<!doctype html>');
  expect(html.text).toContain('<style>');
  expect(html.text).toContain('你好，<strong>世界</strong>');
  expect(html.text).not.toContain('<script>');
  expect(html.text).not.toContain('<link');
  const exportedFile = test.info().outputPath('exported.html');
  await fs.writeFile(exportedFile, html.text);
  const exportPage = await context.newPage();
  await context.setOffline(true);
  await exportPage.goto(pathToFileURL(exportedFile).href);
  await expect(exportPage.locator('h1')).toHaveText('导入文档😀');
});

test('HTML import opens converter and creates a separate Markdown document', async ({ page }) => {
  await open(page);
  await page.locator('#file-input').setInputFiles({ name: '网页.htm', mimeType: 'text/html', buffer: Buffer.from('<h1>网页正文</h1><p>一段内容</p>') });
  await expect(page.locator('#converter-view')).toHaveClass(/active/);
  expect(await converted(page)).toContain('# 网页正文');
  await page.locator('#use-converted').click();
  await expect(page.locator('#document-title')).toHaveValue('网页');
  await expect(page.locator('#document-list .document-row')).toHaveCount(3);
  await page.locator('#document-list .document-open').filter({ hasText: '欢迎使用墨页' }).click();
  await expect(page.locator('#markdown-preview h1')).toHaveText('给想法，一个安静的地方。');
});

test('draft, rename and theme survive reload, and delete requires confirmation', async ({ page }) => {
  await open(page);
  await page.locator('#new-document').click();
  await page.locator('#document-title').fill('我的笔记');
  await page.locator('#document-title').press('Enter');
  await setMarkdown(page, '# 保留这份草稿\n\n中文、emoji 🌱');
  await page.locator('#theme-button').click();
  await expect(page.locator('#save-status')).toHaveText('已自动保存到浏览器');
  await page.reload();
  await expect(page.locator('#document-title')).toHaveValue('我的笔记');
  await expect(page.locator('#markdown-preview h1')).toHaveText('保留这份草稿');
  await expect(page.locator('body')).toHaveClass(/dark/);
  await page.getByRole('button', { name: '删除文档：我的笔记', exact: true }).click();
  await page.locator('#cancel-delete').click();
  await expect(page.locator('#document-list .document-row')).toHaveCount(3);
  await page.getByRole('button', { name: '删除文档：我的笔记', exact: true }).click();
  await page.locator('#confirm-delete').click();
  await expect(page.locator('#document-list .document-row')).toHaveCount(2);
});

test('storage failure is visible and Markdown can still be downloaded', async ({ page }) => {
  await page.addInitScript(() => { Storage.prototype.setItem = function () { throw new DOMException('Quota exceeded', 'QuotaExceededError'); }; });
  await page.goto(appURL);
  await page.locator('#guest-login').click();
  await expect(page.locator('#save-status')).toHaveText('浏览器保存失败，请下载文件');
  await setMarkdown(page, '# 保存失败时仍然能导出');
  const result = await downloadedText(page, () => page.locator('#save-markdown').click());
  expect(result.text).toBe('# 保存失败时仍然能导出');
  await expect(page.locator('#save-status')).toHaveClass(/save-error/);
});

test('a stale second window cannot silently overwrite another window’s saved draft', async ({ page, context }) => {
  await open(page);
  const second = await context.newPage();
  await open(second);
  await setMarkdown(page, '# 第一窗口的新内容');
  await expect(page.locator('#save-status')).toHaveText('已自动保存到浏览器');
  await setMarkdown(second, '# 第二窗口的独立修改');
  await expect(second.locator('#save-status')).toHaveClass(/save-error/);
  const saved = await second.evaluate(() => JSON.parse(localStorage.getItem('moye.workspace.v1')));
  expect(saved.documents.find((doc) => doc.id === saved.activeId).content).toBe('# 第一窗口的新内容');
  const result = await downloadedText(second, () => second.locator('#save-markdown').click());
  expect(result.text).toBe('# 第二窗口的独立修改');
});

test('format tools, link validation, search and focus mode work', async ({ page }) => {
  await open(page);
  await setMarkdown(page, '一段文字');
  await page.locator('#markdown-editor .CodeMirror').evaluate((el) => el.CodeMirror.setSelection({ line: 0, ch: 0 }, { line: 0, ch: 4 }));
  await page.getByRole('button', { name: '加粗', exact: true }).click();
  await expect(page.locator('#markdown-preview strong')).toHaveCount(1);
  await expect(page.locator('#markdown-preview strong')).toHaveText('一段文字');
  await page.getByRole('button', { name: '插入链接', exact: true }).click();
  await page.locator('#insert-url').fill('javascript:alert(1)');
  await page.locator('#insert-form button[type=submit]').click();
  await expect(page.locator('#insert-error')).toHaveText('请输入有效且受支持的地址。');
  await page.locator('#insert-url').fill('https://example.com');
  await page.locator('#insert-form button[type=submit]').click();
  await expect(page.locator('#markdown-preview a')).toHaveAttribute('href', 'https://example.com');
  await page.locator('#find-button').click();
  await expect(page.locator('.CodeMirror-dialog input')).toBeVisible();
  await page.locator('.CodeMirror-dialog input').press('Escape');
  await page.locator('#focus-button').click();
  await expect(page.locator('body')).toHaveClass(/focus-mode/);
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/focus-mode/);
});

test('save shortcut starts exactly one download from the editing area', async ({ page }) => {
  await open(page);
  let count = 0;
  page.on('download', () => count++);
  await page.locator('#markdown-editor .CodeMirror').evaluate((el) => el.CodeMirror.focus());
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  const output = await downloadedText(page, () => page.keyboard.press(modifier + '+s'));
  expect(output.name).toBe('欢迎使用墨页.md');
  await expect(page.locator('#toast')).toContainText('已发起下载');
  // Give any second event from the same bubbling key press a turn to arrive.
  await page.evaluate(() => new Promise(requestAnimationFrame));
  expect(count).toBe(1);
});

test('mobile layout fits the viewport and both workflows remain usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.locator('#markdown-preview')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('mobile.png') });
  await page.locator('[data-view="html-markdown"]').click();
  await page.locator('#html-example').click();
  expect(await converted(page)).toContain('# 把想法写下来');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('format guide previews edits separately and adapts to narrow screens', async ({page}) => {
  await open(page);
  await setMarkdown(page, '# 正在编辑的文档');
  const guide = page.locator('[data-format="drawio"] + #format-guide');
  for (const width of [1440, 390]) {
    await page.setViewportSize({width, height:850});
    const caret = await page.locator('.menu-caret .icon').boundingBox();
    const name = await page.locator('#user-name').boundingBox();
    expect(Math.abs(caret.y + caret.height / 2 - name.y - name.height / 2)).toBeLessThan(1);
    await guide.click();
    const source = page.locator('.guide-pane .CodeMirror');
    const sourceScroll = page.locator('.guide-pane .CodeMirror-scroll');
    const preview = page.locator('.format-guide-content');
    const sourceValue = () => source.evaluate((el) => el.CodeMirror.getValue());
    expect(await sourceValue()).toContain('欢迎来到 **墨页**');
    await expect.poll(() => source.evaluate((el) => el.CodeMirror.getAllMarks().filter((mark) => mark.replacedWith?.classList.contains('image-data-fold')).length)).toBe(2);
    await source.evaluate((el) => { const cm = el.CodeMirror; cm.scrollIntoView({line: cm.getValue().split('\n').findIndex((line) => line.includes('data:image/png')), ch: 0}, 40); });
    await expect(source.locator('.image-data-fold').first()).toBeVisible();
    expect(await source.locator('.CodeMirror-code').innerText()).not.toContain('data:image/png');
    await expect(preview.locator('table')).toBeVisible();
    for (const mode of ['left','center','right','justify']) {
      await expect(preview.locator('.moye-align-' + mode)).toHaveCSS('text-align',mode);
    }
    await expect(preview.locator('.timeline-title')).toHaveText(['项目启动','功能开发','项目上线']);
    await expect(preview.locator('.moye-tab-panel:visible')).toHaveText('第一个 tab 的内容');
    expect(await sourceValue()).toContain('## draw.io 图形');
    const diagrams = preview.locator('img[data-type="drawio"]');
    await expect(diagrams).toHaveCount(2);
    for (const xml of await diagrams.evaluateAll((nodes) => nodes.map((node) => node.dataset.xml))) {
      expect(decodeURIComponent(xml)).toContain('<mxGraphModel');
    }
    await preview.getByText('标签二', {exact:true}).click();
    await expect(preview.locator('.moye-tab-panel:visible')).toHaveText('第二个 tab 的内容');
    const left = await source.boundingBox();
    const right = await preview.boundingBox();
    if (width > 680) {
      expect(right.x).toBeGreaterThan(left.x + left.width - 1);
      expect(left.width).toBeGreaterThan(400);
    } else {
      expect(right.y).toBeGreaterThan(left.y + left.height);
      expect(right.x + right.width).toBeLessThanOrEqual(width);
    }
    await source.evaluate((el) => el.CodeMirror.setValue(Array.from({length:80}, (_, index) => '## 示例 ' + index + '\n\n段落内容').join('\n\n')));
    await expect(preview.locator('h2')).toHaveCount(80);
    const scrollSource = async (fraction) => {
      await source.evaluate((el, value) => {
        const cm = el.CodeMirror;
        const scroller = cm.getScrollerElement();
        cm.scrollTo(null, (scroller.scrollHeight - scroller.clientHeight) * value);
      }, fraction);
    };
    const scrollPreview = (fraction) => preview.evaluate((pane, value) => { pane.scrollTop = (pane.scrollHeight - pane.clientHeight) * value; }, fraction);
    const position = (locator) => locator.evaluate(pane => pane.scrollTop / (pane.scrollHeight - pane.clientHeight));
    for (const [scroll, target, fraction] of [[scrollSource, preview, 0.45], [scrollPreview, sourceScroll, 1], [scrollSource, preview, 1/3], [scrollPreview, sourceScroll, 0], [scrollSource, preview, 1]]) {
      await scroll(fraction);
      await expect.poll(() => position(target)).toBeCloseTo(fraction, 2);
    }
    await source.evaluate((el) => el.CodeMirror.setValue('## 修改示例\n\n**粗体**'));
    await expect(preview.locator('h2')).toHaveText('修改示例');
    await expect(preview.locator('strong')).toHaveText('粗体');
    await page.locator('#close-dialog').click();
    await expect(page.locator('#markdown-preview h1')).toHaveText('正在编辑的文档');
  }
});

test('heading selector and list buttons insert the requested Markdown', async ({page}) => {
  await open(page);
  const cm = page.locator('#markdown-editor .CodeMirror');
  await setMarkdown(page, '编辑标题');
  for (const level of [1, 2, 3, 4, 5]) {
    await page.getByLabel('选择标题级别').selectOption(String(level));
    expect(await cm.evaluate(el => el.CodeMirror.getValue())).toBe('#'.repeat(level) + ' 编辑标题');
    await expect(page.locator('#markdown-preview h' + level)).toHaveText('编辑标题');
  }
  for (const [action, tag, marker] of [['插入无序列表','ul','- '], ['插入有序列表','ol','1. ']]) {
    await setMarkdown(page, '');
    await page.getByRole('button',{name:action,exact:true}).click();
    expect(await cm.evaluate(el => el.CodeMirror.getValue())).toBe(marker);
    await page.keyboard.insertText('新条目');
    await expect(page.locator('#markdown-preview '+tag+' li')).toHaveText('新条目');
    await page.getByRole('button',{name:action,exact:true}).click();
    expect(await cm.evaluate(el => el.CodeMirror.getValue())).toBe('新条目');
  }
});

test('document outline navigates distinct headings in focus mode and updates on edits', async ({page}) => {
  await open(page);
  const outline = page.locator('#outline-list');
  const paragraphs = '正文。\n\n'.repeat(55);
  await setMarkdown(page,'# 开始\n\n## 重复\n\n'+paragraphs+'### 三级\n\n#### 四级\n\n##### 重复\n\n###### 六级\n\n```md\n# 代码示例\n```\n\n'+paragraphs);
  await expect(outline.locator('button')).toHaveText(['开始','重复','三级','四级','重复']);
  await page.locator('#focus-button').click();
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:850});
    await page.getByRole('button',{name:'收起文档目录'}).click();
    await expect(outline).toBeHidden();
    await page.getByRole('button',{name:'展开文档目录'}).click();
    await page.locator('#source-tab').click();
    await outline.getByText('重复',{exact:true}).last().click();
    await expect(page.locator('#preview-tab')).toHaveAttribute('aria-selected','true');
    await expect.poll(()=>page.locator('#markdown-preview h5').evaluate(heading => Math.abs(heading.getBoundingClientRect().top-heading.parentElement.getBoundingClientRect().top-8))).toBeLessThan(2);
    expect(await page.locator('#markdown-editor .CodeMirror').evaluate(el => el.CodeMirror.getScrollInfo().top)).toBeGreaterThan(0);
    await outline.getByText('开始',{exact:true}).click();
  }
  await setMarkdown(page,'普通正文');
  await expect(outline).toHaveText('暂无标题');
});

test('accordion defaults, per-section toggles and markup survive standalone export', async ({page}) => {
  await open(page);
  const markdown = '**手风琴效果**\n+++ 点击展开更多\n**内容一**\n++- 默认展开\n内容二\n++ 默认收起\n### 内容三\n+++';
  await setMarkdown(page,markdown);
  const sections = page.locator('#markdown-preview .moye-accordion details');
  await expect(sections.first().locator('strong')).toHaveText('内容一');
  await expect(sections.locator('summary')).toHaveText(['点击展开更多','默认展开','默认收起']);
  const states = elements => elements.map(el => el.open);
  expect(await sections.evaluateAll(states)).toEqual([false,true,false]);
  await sections.first().locator('summary').click();
  await expect(sections.first().locator('strong')).toBeVisible();
  expect(await sections.evaluateAll(states)).toEqual([true,true,false]);
  await page.locator('#outline-list').getByText('内容三').click();
  await expect(sections.last().locator('h3')).toBeVisible();
  const html = await downloadedText(page, () => page.locator('#export-html').click());
  await page.setContent(html.text);
  const exported = page.locator('.moye-accordion details');
  expect(await exported.evaluateAll(states)).toEqual([false,true,false]);
  await exported.first().locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(exported.first().locator('strong')).toBeVisible();
});

test('accordion delimiters remain literal in code and incomplete blocks', async ({page}) => {
  await open(page);
  const example = '+++ 第一项\n内容\n++ 第二项\n+++';
  await setMarkdown(page,'```md\n'+example+'\n```\n\n+++ 未闭合\n正文');
  await expect(page.locator('#markdown-preview pre code')).toContainText(example);
  await expect(page.locator('#markdown-preview .moye-accordion')).toHaveCount(0);
  await setMarkdown(page,'+++ 代码\n~~~md\n'+example+'\n~~~\n++ 另一项\n- 列表\n+++\n\n结束');
  await expect(page.locator('#markdown-preview details')).toHaveCount(2);
  await expect(page.locator('#markdown-preview details pre code')).toContainText(example);
  await expect(page.locator('#markdown-preview details li')).toHaveText('列表');
});

test('accordion toolbar inserts the three-section template at the cursor', async ({ page }) => {
  await open(page);
  await setMarkdown(page, '前文后文');
  const cm = page.locator('#markdown-editor .CodeMirror');
  await cm.evaluate(el => el.CodeMirror.setCursor({line:0, ch:2}));
  await page.locator('.alignment-picker + [aria-label="减少缩进"] + [aria-label="增加缩进"] + button[aria-label="插入手风琴"]').click();
  expect(await cm.evaluate(el => el.CodeMirror.getValue())).toBe('前文\n\n+++ 点击展开更多\n内容\n++- 默认展开\n内容\n++ 默认收起\n内容\n+++\n\n后文');
  await expect(page.locator('#markdown-preview > p')).toHaveText(['前文','后文']);
  expect(await page.locator('#markdown-preview details').evaluateAll(items => items.map(item => item.open))).toEqual([false,true,false]);
});

test('Tabs button inserts the template and exported panels switch without JavaScript', async ({page}) => {
  await open(page);
  await setMarkdown(page,'');
  const insert = page.locator('[data-format="timeline"] + button[aria-label="插入选项卡"]');
  await insert.click();
  const expected = '::: tabs\n:: 标签一\n第一个 tab 的内容\n:: 标签二\n第二个 tab 的内容\n:::';
  expect(await page.locator('#markdown-editor .CodeMirror').evaluate(el => el.CodeMirror.getValue())).toBe(expected);
  await expect(page.locator('#format-guide [data-icon="help"]')).toHaveCount(1);
  const preview = page.locator('#markdown-preview');
  await expect(preview.locator('.moye-tab-panel:visible')).toHaveText('第一个 tab 的内容');
  await preview.getByText('标签二',{exact:true}).click();
  await expect(preview.locator('.moye-tab-panel:visible')).toHaveText('第二个 tab 的内容');
  await setMarkdown(page, expected.replace('第二个 tab 的内容','已编辑的第二页'));
  await expect(preview.locator('.moye-tab-panel:visible')).toHaveText('已编辑的第二页');
  const html = await downloadedText(page, () => page.locator('#export-html').click());
  await page.setContent(html.text);
  await expect(page.locator('input[type="radio"]').first()).toBeChecked();
  await page.getByText('标签二',{exact:true}).click();
  await expect(page.locator('.moye-tab-panel:visible')).toHaveText('已编辑的第二页');
});

test('centered tab sets are independent and outline links open the target panel', async ({page}) => {
  await open(page);
  const tabs = '::: tabs center\n:: A\n```md\n:: literal\n:::\n```\n:: B\n## Inside B\n:::';
  await setMarkdown(page,tabs+'\n\n'+tabs);
  const groups=page.locator('#markdown-preview .moye-tabs');
  await expect(groups).toHaveCount(2);
  await expect(groups.first().locator('pre')).toContainText(':: literal');
  await page.locator('#outline-list').getByText('Inside B').last().click();
  await expect(groups.last().locator('h2')).toBeVisible();
  await expect(groups.first().locator('h2')).toBeHidden();
  await expect(groups.last().locator('.moye-tab-panel:visible')).toHaveCSS('text-align','center');
  await setMarkdown(page,'::: tabs\n:: Unfinished\nplain');
  await expect(groups).toHaveCount(0);
});

test('timeline toolbar and alignment menu render styled Markdown and export it', async ({page}) => {
  await open(page);
  await setMarkdown(page, '');
  await page.locator('[data-format="accordion"] + [data-format="timeline"]').click();
  const preview = page.locator('#markdown-preview');
  await expect(preview.locator('.timeline-title')).toHaveText(['项目启动','功能开发','项目上线']);
  await setMarkdown(page,':::timeline 发布计划\n:: [*] 2026-12 准备\n**重点**\n::\n[!] 延期\n\n原因\n:: [ ] 待办事项\n:::\n\n::: r\n靠右\n:::');
  await expect(preview.locator('.state-milestone small')).toHaveText('里程碑 · 2026-12');
  await expect(preview.locator('.state-milestone strong')).toHaveText('重点');
  await expect(preview.locator('.state-error .timeline-title')).toHaveText('延期');
  await expect(preview.locator('.state-todo .timeline-title')).toHaveText('待办事项');
  await expect(preview.getByText('靠右')).toHaveCSS('text-align','right');
  const html = await downloadedText(page, () => page.locator('#export-html').click());
  expect(html.text).toContain('timeline-node state-milestone');
  expect(html.text).toContain('class="moye-align-right"');
  await setMarkdown(page,'**示例**');
  for (const direction of ['left','center','right','justify']) {
    await page.getByLabel('对齐方式',{exact:true}).selectOption(direction);
    await expect(preview.getByText('示例', {exact:true})).toHaveCSS('text-align',direction);
    expect(await page.locator('#markdown-editor .CodeMirror').evaluate(el=>el.CodeMirror.getValue())).toBe('::: '+direction+'\n**示例**\n:::');
  }
});

test('navigation and HTML panels independently release editing space', async ({page}) => {
  await open(page);
  const nav = page.locator('#sidebar-toggle');
  const output = page.locator('.preview-actions #copy-output + #output-toggle');
  const pane = page.locator('.markdown-pane');
  const sidebar = page.locator('#main-sidebar');
  for (const width of [1440, 390]) {
    await page.setViewportSize({width, height:850});
    await expect(nav).toHaveAttribute('aria-expanded','true');
    await expect(output).toHaveAttribute('aria-expanded','true');
    const expanded = await sidebar.boundingBox();
    const before = await pane.boundingBox();
    await nav.click();
    await expect(nav).toHaveAttribute('aria-expanded','false');
    const collapsed = await sidebar.boundingBox();
    if (width > 680) {
      expect(expanded.width).toBeLessThanOrEqual(200);
      expect(collapsed.width).toBeLessThanOrEqual(50);
      await expect(sidebar.getByRole('button', {name:'HTML 转 Markdown'})).toBeVisible();
    } else {
      expect(collapsed.height).toBeLessThan(expanded.height);
    }
    await page.locator('#source-tab').click();
    await output.click();
    await expect(page.locator('#output-pane')).toBeHidden();
    const after = await pane.boundingBox();
    expect(width > 680 ? after.width / before.width : after.height / before.height).toBeGreaterThan(1.5);
    await expect(page.locator('#document-outline')).toBeVisible();
    await page.locator('#focus-button').click();
    await output.click();
    await expect(page.locator('#html-output')).toBeVisible();
    await page.locator('#focus-button').click();
    await expect(nav).toHaveAttribute('aria-expanded','false');
    await nav.click();
    await page.locator('#preview-tab').click();
    await expect(page.locator('#markdown-preview')).toBeVisible();
  }
});

test('Markdown and output toggles always leave a usable pane on desktop and mobile', async ({page}) => {
  await open(page);
  const markdown = page.locator('#markdown-toggle');
  const output = page.locator('#output-toggle');
  const preview = page.locator('#markdown-preview');
  for (const width of [1440, 940, 690, 390, 320]) {
    await page.setViewportSize({width, height:850});
    const before = await preview.boundingBox();
    for (const selector of ['#markdown-header', '#output-header']) {
      expect(await page.locator(selector).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    await markdown.click();
    await expect(page.locator('#markdown-pane')).toBeHidden();
    await expect(markdown).toHaveAccessibleName('展开 Markdown 源码');
    const after = await preview.boundingBox();
    expect(width > 680 ? after.width / before.width : after.height / before.height).toBeGreaterThan(1.5);
    await page.locator('#source-tab').click();
    await expect(page.locator('#html-output')).toBeVisible();
    await expect(page.locator('#preview-fullscreen')).toBeHidden();
    await output.click();
    await expect(page.locator('#output-pane')).toBeHidden();
    await expect(page.locator('#markdown-editor .CodeMirror')).toBeVisible();
    await markdown.click();
    await expect(page.locator('#html-output')).toBeVisible();
    await page.locator('#preview-tab').click();
    await markdown.click();
    await expect(markdown).toHaveAccessibleName('收起 Markdown 源码');
    await expect(preview).toBeVisible();
  }
  await page.locator('#markdown-editor .CodeMirror').click();
  await page.keyboard.insertText('测试输入');
  await expect(preview).toContainText('测试输入');
});

test('fullscreen preview keeps outline navigation and restores the prior layout', async ({page}) => {
  await open(page);
  const content = '# 开始\n\n' + '段落\n\n'.repeat(80) + '## 目标\n\n' + '正文\n\n'.repeat(80);
  await setMarkdown(page, content);
  const toggle = page.locator('#preview-fullscreen');
  const outline = page.locator('#outline-list');
  await expect(outline.locator('button')).toHaveText(['开始','目标']);
  await page.locator('#focus-button').click();
  await page.locator('#outline-toggle').click();
  for (const width of [1440,390]) {
    await page.setViewportSize({width, height:850});
    if (width === 390) {
      await page.evaluate(() => Object.defineProperty(document, 'fullscreenEnabled', {value:false}));
      await page.locator('#markdown-toggle').click();
    }
    await toggle.click();
    await expect(toggle).toHaveAccessibleName('退出全屏');
    await expect(outline).toBeVisible();
    await expect(page.locator('#markdown-preview')).toBeVisible();
    for (const selector of ['#markdown-header','#markdown-pane','.format-toolbar','#source-tab','.editor-status','.app-header','.sidebar']) {
      await expect(page.locator(selector)).toBeHidden();
    }
    await expect.poll(() => page.locator('.editor-body').evaluate(el => el.clientWidth === innerWidth && el.clientHeight === innerHeight)).toBe(true);
    await outline.getByText('目标').click();
    await expect.poll(() => page.locator('#markdown-preview h2').evaluate(el => Math.abs(el.getBoundingClientRect().top - el.parentElement.getBoundingClientRect().top - 8))).toBeLessThan(2);
    if (width === 390) await page.keyboard.press('Escape');
    else await toggle.click();
    await expect(toggle).toHaveAccessibleName('全屏预览');
    await expect(outline).toBeHidden();
    await expect(page.locator('#markdown-toggle')).toHaveAttribute('aria-expanded',String(width !== 390));
    await expect(page.locator('body')).toHaveClass(/focus-mode/);
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/focus-mode/);
  await page.locator('#markdown-toggle').click();
  expect(await page.locator('#markdown-editor .CodeMirror').evaluate(el => el.CodeMirror.getValue())).toBe(content);
});

test('local image data folds in the editor and survives editing, export and reload', async ({page}) => {
  await open(page);
  await setMarkdown(page, '');
  const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const url = 'data:image/png;base64,' + data;
  const markdown = '![样图.png](' + url + ')\n';
  await page.locator('[data-format="image"]').click();
  await page.locator('#local-image').click();
  await page.locator('#image-input').setInputFiles({name:'样图.png', mimeType:'image/png', buffer:Buffer.from(data,'base64')});
  const cm = page.locator('#markdown-editor .CodeMirror');
  const folds = cm.locator('.image-data-fold');
  const lines = cm.locator('.CodeMirror-code');
  await expect(folds).toHaveText('…');
  await expect(lines).toContainText('![样图.png](data:image/png;base64,…');
  await expect(lines).not.toContainText(data);
  await expect(page.locator('#markdown-preview img')).toHaveAttribute('src',url);
  expect((await downloadedText(page, () => page.locator('#save-markdown').click())).text).toBe(markdown);
  expect((await downloadedText(page, () => page.locator('#export-html').click())).text).toContain(url);
  await expect(page.locator('#save-status')).toHaveText('已自动保存到浏览器');
  await page.reload();
  await expect(folds).toHaveCount(1);
  await cm.evaluate(el => el.CodeMirror.replaceRange('新', {line:0,ch:2}));
  await expect(folds).toHaveCount(1);
  await expect(lines).toContainText('新样图.png');
  await cm.evaluate(el => el.CodeMirror.replaceRange('', {line:0,ch:0}, {line:0,ch:1}));
  await expect(folds).toHaveCount(0);
  await expect(lines).toContainText(data);
  await cm.evaluate(el => el.CodeMirror.undo());
  await expect(folds).toHaveCount(1);
});

test('preview image layout resizes the selected occurrence and round trips through Markdown and HTML', async ({page}) => {
  await open(page);
  const src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const image = '![示例](' + src + ')';
  await setMarkdown(page, '`'+image+'`\n\n'+image+'\n\n'+image+'\n\n末段');
  const photos = page.locator('#markdown-preview img');
  await expect(photos).toHaveCount(2);
  await photos.last().click();
  const bar = page.getByRole('group',{name:'图片排版'});
  const width = bar.getByRole('spinbutton');
  await width.fill('90'); await width.press('Enter');
  await expect(photos.last()).toHaveCSS('width','90px');
  await bar.getByLabel('图片对齐').selectOption('center');
  await expect(photos.last()).toHaveCSS('display','block');
  await bar.getByLabel('图片边框').selectOption('dashed');
  await expect(photos.last()).toHaveCSS('border-top-style','dashed');
  await bar.getByLabel('图片浮动').selectOption('left');
  await expect(photos.last()).toHaveCSS('float','left');
  const grip = await page.locator('#image-resize').boundingBox();
  await page.mouse.move(grip.x+7,grip.y+7); await page.mouse.down();
  await page.mouse.move(grip.x+37,grip.y+37,{steps:4}); await page.mouse.up();
  await expect(photos.last()).toHaveCSS('width','120px');
  await expect(photos.first()).toHaveCSS('width','1px');
  await expect(page.locator('#markdown-editor .image-data-fold').first()).toBeVisible();
  const markdown = (await downloadedText(page,()=>page.locator('#save-markdown').click())).text;
  expect(markdown).toContain(image+'\n\n'+image+'<!--moye-image width=120 align=center float=left border=dashed-->');
  const html = (await downloadedText(page,()=>page.locator('#export-html').click())).text;
  expect(html).not.toContain('image-layout-tools');
  expect(html).not.toContain('<!--moye-image');
  await expect(page.locator('#save-status')).toHaveText('已自动保存到浏览器');
  await page.reload();
  await expect(photos.last()).toHaveCSS('width','120px');
  await expect(photos.last()).toHaveCSS('float','left');
  await page.setContent(html);
  await expect(page.locator('main img').last()).toHaveCSS('border-top-style','dashed');
  await expect(page.locator('main img').last()).toHaveCSS('width','120px');
});

test('linked, referenced and HTML images keep their targets when edited in preview', async ({page}) => {
  await open(page);
  const url = 'https://example.invalid/picture.png';
  let loads = 0;
  await page.route(url, route => {
    loads++;
    return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')});
  });
  await setMarkdown(page, '[![参考图][图]](#section)\n\n<img alt="插图" src="'+url+'">\n\n[图]: '+url);
  const preview = page.locator('#markdown-preview');
  const load = preview.getByRole('button',{name:'加载外部图片'});
  await expect(load).toHaveCount(2);
  expect(loads).toBe(0);
  await load.first().click();
  const image = preview.getByAltText('参考图');
  await image.focus();
  await image.press('Enter');
  const bar = page.getByRole('group',{name:'图片排版'});
  await bar.getByLabel('图片对齐').selectOption('right');
  await expect(image).toHaveCSS('display','block');
  await expect(image.locator('..')).toHaveAttribute('href','#section');
  const htmlImg = preview.getByAltText('插图');
  await htmlImg.click();
  await bar.getByLabel('图片边框').selectOption('solid');
  await expect(htmlImg).toHaveCSS('border-top-style','solid');
  await expect(image).toHaveCSS('border-top-style','none');
  const markdown = (await downloadedText(page,()=>page.locator('#save-markdown').click())).text;
  expect(markdown).toContain('![参考图][图]<!--moye-image width=auto align=right float=none border=none-->](#section)');
  expect(markdown).toContain('<img alt="插图" src="'+url+'"><!--moye-image width=auto align=inline float=none border=solid-->');
});

test('aligned table button inserts a centered, right and left aligned table', async ({page}) => {
  await open(page);
  await setMarkdown(page, '');
  await page.locator('[data-format="table"] + [data-format="aligned-table"]').click();
  expect(await page.locator('#markdown-editor .CodeMirror').evaluate(el => el.CodeMirror.getValue()))
    .toBe('|列1|列2|列3|\n|:-:|-:|:-|\n|内容|内容|内容|\n|内容|内容|内容|');
  await expect(page.locator('#format-guide')).toHaveCount(1);
  const table = page.locator('#markdown-preview table').filter({has: page.locator('th[align="center"]')});
  await expect(table).toBeVisible();
  const cells = table.locator(':is(th,td)');
  await expect(cells).toHaveCount(9);
  expect(await cells.evaluateAll(nodes => nodes.map(n => getComputedStyle(n).textAlign)))
    .toEqual(['center','right','left','center','right','left','center','right','left']);
  const html = await downloadedText(page, () => page.locator('#export-html').click());
  await page.setContent(html.text);
  expect(await page.locator('main table :is(th,td)').evaluateAll(nodes => nodes.map(n => getComputedStyle(n).textAlign)))
    .toEqual(['center','right','left','center','right','left','center','right','left']);
});

test('list markers choose bullets and nested ordered numbering styles', async ({page}) => {
  await open(page);
  await setMarkdown(page, [
    '- 一`默认`', '- 二', '  - 2.1', '- 三', '  + 3.1`空心圆`', '- 四', '  * 4.1`实心方块`',
    '', '1. 项一', '1. 项二', '   I. 2.1', '   I. 2.2', '1. 项三', '   a. 3.1', '   a. 3.2', '1. 项四', '   一. 4.1', '   一. 4.2'
  ].join('\n'));
  const preview = page.locator('#markdown-preview');
  const lists = preview.locator('[data-list-style]');
  await expect(lists).toHaveCount(8);
  expect(await lists.evaluateAll(nodes => nodes.map(n => n.getAttribute('data-list-style'))))
    .toEqual(['disc','disc','circle','square','decimal','upper-roman','lower-alpha','chinese']);
  expect(await lists.nth(0).locator(':scope > li').count()).toBe(4);
  expect(await lists.nth(1).evaluate(n => n.parentElement.tagName)).toBe('LI');
  const markerType = index => lists.nth(index).locator(':scope > li').first().evaluate(n => getComputedStyle(n).listStyleType);
  expect(await markerType(0)).toBe('disc');
  expect(await markerType(2)).toBe('circle');
  expect(await markerType(3)).toBe('square');
  expect(await markerType(5)).toBe('upper-roman');
  expect(await markerType(7)).toBe('cjk-ideographic');
  const html = await downloadedText(page, () => page.locator('#export-html').click());
  await page.setContent(html.text);
  await expect(page.locator('main [data-list-style=chinese] > li').first()).toHaveCSS('list-style-type', 'cjk-ideographic');
  await expect(page.locator('main [data-list-style=circle] > li').first()).toHaveCSS('list-style-type', 'circle');
});

test('caret scripts render inline and export, leaving code and escapes literal', async ({page}) => {
  await open(page);
  await setMarkdown(page, 'x^2^ 和 H^^2^^O，^**上标**^。 `^代码^` 和 \\^原文\\^。\n\n```md\n^^示例^^\n```');
  const preview = page.locator('#markdown-preview');
  await expect(preview.locator('sup')).toHaveText(['2','上标']);
  await expect(preview.locator('sub')).toHaveText('2');
  await expect(preview.locator('sup strong')).toHaveText('上标');
  await expect(preview.locator('code')).toHaveText(['^代码^','^^示例^^']);
  await expect(preview).toContainText('^原文^');
  const html = await downloadedText(page, () => page.locator('#export-html').click());
  expect(html.text).toContain('x<sup>2</sup>');
  expect(html.text).toContain('H<sub>2</sub>O');
});

test('Enter increments ordered markers, continues bullets and exits empty items', async ({page}) => {
  await open(page);
  const cm = page.locator('#markdown-editor .CodeMirror');
  for (const [before, after] of [
    ['9. 项目','9. 项目\n10. '], ['5) 内容','5) 内容\n6) '],
    ['1. 一\n1. 二','1. 一\n1. 二\n3. '],
    ['1. 项目\n    IX. 子项','1. 项目\n    IX. 子项\n    X. '],
    ['z. 项目\naa. 子项','z. 项目\naa. 子项\nab. '],
    ['十九. 条目','十九. 条目\n二十. '],
    ['- 项目','- 项目\n- '], ['+ 项目','+ 项目\n+ '],
    ['- 主项\n    * 项目','- 主项\n    * 项目\n    * '],
    ['+ 子项`注释`','+ 子项`注释`\n+ '], ['- [x] 完成','- [x] 完成\n- [ ] '], ['1. ',''],
    ['普通文字','普通文字\n'], ['```md\n1. 代码','```md\n1. 代码\n']
  ]) {
    await cm.evaluate((el, text) => {
      const cm = el.CodeMirror;
      cm.setValue(text); cm.setCursor(cm.posFromIndex(text.length)); cm.focus();
    }, before);
    await page.keyboard.press('Enter');
    expect(await cm.evaluate(el => el.CodeMirror.getValue()), before).toBe(after);
  }
});

test('blank line and selected text expose contextual editing actions', async ({page}) => {
  await open(page);
  const cm = page.locator('#markdown-editor .CodeMirror');
  const toolbar = page.getByRole('toolbar', {name:'Markdown 快捷格式'});
  await setMarkdown(page, '正文\n\n结尾');
  const point = await cm.evaluate(el => el.CodeMirror.charCoords({line:1,ch:0}, 'window'));
  await page.mouse.click(point.left + 2, (point.top + point.bottom) / 2);
  await expect(toolbar.getByRole('combobox', {name:'标题'})).toBeVisible();
  await expect(toolbar.getByRole('button')).toHaveCount(5);
  await toolbar.getByRole('combobox').selectOption('3');
  await expect(toolbar).toBeHidden();
  expect(await cm.evaluate(el => el.CodeMirror.getLine(1))).toBe('### ');
  for (const [action, tag] of [['加粗','strong'],['斜体','em'],['下划线','u'],['删除线','del'],['上标','sup'],['下标','sub'],['引用','blockquote']]) {
    await setMarkdown(page, '选中文字');
    const [from, to] = await cm.evaluate(el => [0, 4].map(ch => el.CodeMirror.cursorCoords({line:0,ch}, 'window')));
    const y = (from.top + from.bottom) / 2;
    await page.mouse.move(from.left, y);
    await page.mouse.down();
    await page.mouse.move(to.left, y, {steps:6});
    await page.mouse.up();
    await expect(toolbar.getByRole('button')).toHaveCount(8);
    await toolbar.getByRole('button',{name:action,exact:true}).click();
    await expect(page.locator('#markdown-preview ' + tag).filter({hasText:'选中文字'})).toHaveText('选中文字');
    await expect(toolbar).toBeHidden();
  }
  await cm.evaluate(el => {
    const cm = el.CodeMirror; cm.setValue('链接'); cm.focus(); cm.setSelection({line:0,ch:0},{line:0,ch:2});
  });
  await toolbar.getByRole('button',{name:'超链接'}).click();
  await expect(page.locator('#insert-text')).toHaveValue('链接');
  await page.locator('#insert-url').fill('https://example.com/');
  await page.locator('#insert-form button[type=submit]').click();
  await expect(page.locator('#markdown-preview a')).toHaveText('链接');
  await setMarkdown(page, '正文\n\n结尾');
  await page.mouse.click(point.left + 2, (point.top + point.bottom) / 2);
  await expect(toolbar).toBeVisible();
  await page.keyboard.insertText('输入');
  await expect(toolbar).toBeHidden();
});

async function selectMarkdown(page, fromLine, fromCh, toLine = fromLine, toCh = fromCh) {
  await page.locator('#markdown-editor .CodeMirror').evaluate((node, [a,b,c,d]) => {
    node.CodeMirror.setSelection({line:a,ch:b}, {line:c,ch:d});
    node.CodeMirror.focus();
  }, [fromLine,fromCh,toLine,toCh]);
}
function markdownValue(page) {
  return page.locator('#markdown-editor .CodeMirror').evaluate(node => node.CodeMirror.getValue());
}

test('indent moves each selected subtree once, including continuation lines, and renumbers siblings', async ({page}) => {
  await open(page);
  const original = '1. 甲\n2. 乙\n   续行\n   + 子项\n3. 丙';
  await setMarkdown(page, original);
  await selectMarkdown(page, 1, 0, 4, 0);
  await page.keyboard.press('Tab');
  expect(await markdownValue(page)).toBe('1. 甲\n  a. 乙\n     续行\n    * 子项\n2. 丙');
  const preview = page.locator('#markdown-preview');
  await expect(preview.locator('ol > li > ol > li > ul')).toHaveAttribute('data-list-style','square');
  await page.getByRole('button',{name:'撤销',exact:true}).click();
  expect(await markdownValue(page)).toBe(original);
  await selectMarkdown(page, 1, 3);
  await page.getByRole('button',{name:'增加缩进',exact:true}).click();
  await page.getByRole('button',{name:'减少缩进',exact:true}).click();
  expect(await markdownValue(page)).toBe('1. 甲\n2. 乙\n   续行\n  + 子项\n3. 丙');
  await selectMarkdown(page,0,2);
  await page.getByRole('button',{name:'减少缩进',exact:true}).click();
  expect((await markdownValue(page)).split('\n')[0]).toBe('1. 甲');
});

test('list buttons toggle each selected line and leave a boundary line and fenced examples alone', async ({page}) => {
  await open(page);
  await setMarkdown(page,'正文\n- 无序\n1. 有序\n保留\n```md\n1. 示例\n```');
  await selectMarkdown(page,0,1,3,0);
  await page.locator('[data-format=ordered]').click();
  expect(await markdownValue(page)).toBe('1. 正文\n2. 无序\n有序\n保留\n```md\n1. 示例\n```');
  await selectMarkdown(page,0,0,3,0);
  await page.locator('[data-format=list]').click();
  expect((await markdownValue(page)).split('\n').slice(0,4)).toEqual(['- 正文','- 无序','- 有序','保留']);
  await selectMarkdown(page,0,0,6,3);
  await page.locator('[data-format=list]').click();
  expect(await markdownValue(page)).toBe('正文\n无序\n有序\n- 保留\n```md\n1. 示例\n```');
});

test('six nested list levels cycle styles and Roman and alphabetic Enter use sibling context', async ({page}) => {
  await open(page);
  const preview = page.locator('#markdown-preview');
  for (const [action,styles] of [['ordered',['decimal','lower-alpha','lower-roman']],['list',['disc','circle','square']]]) {
    await setMarkdown(page,'甲\n乙\n丙\n丁\n戊\n己');
    await selectMarkdown(page,0,0,5,1);
    await page.locator('[data-format='+action+']').click();
    for (let index = 1; index < 6; index++) {
      await selectMarkdown(page,index,0,5,99);
      await page.keyboard.press('Tab');
    }
    const nested = preview.locator('[data-list-style]');
    await expect(nested).toHaveCount(6);
    await expect.poll(() => nested.evaluateAll(nodes => nodes.map(node => node.dataset.listStyle))).toEqual([...styles,...styles]);
    await expect(preview.locator('li li li li li li')).toHaveText('己');
    await selectMarkdown(page,5,99);
    await page.keyboard.press('Enter');
    expect((await markdownValue(page)).split('\n').pop()).toBe('          '+(action === 'ordered' ? 'ii. ' : '* '));
  }
  await setMarkdown(page,'1. 甲\n2. 乙');
  await selectMarkdown(page,0,99);
  await page.keyboard.press('Enter');
  expect(await markdownValue(page)).toBe('1. 甲\n2. \n3. 乙');
  await setMarkdown(page,'1. 顶层\n  h. 甲\n  i. 乙');
  await selectMarkdown(page,2,99);
  await page.keyboard.press('Enter');
  expect((await markdownValue(page)).split('\n').pop()).toBe('  j. ');
});

test('detached list items and paragraph indent survive Markdown and HTML export; delete respects the selection', async ({page}) => {
  await open(page);
  await setMarkdown(page,'1. 唯一\n\n普通文字');
  await selectMarkdown(page,0,4);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const preview = page.locator('#markdown-preview');
  await expect(preview.locator('ol')).toHaveAttribute('data-list-style','lower-roman');
  await expect(preview.locator('li')).toHaveCount(1);
  await selectMarkdown(page,2,2);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const source = await markdownValue(page);
  const para = preview.locator('p[data-moye-indent]');
  await expect(para).toHaveText('普通文字');
  await expect(para).toHaveAttribute('data-moye-indent','2');
  const md = await downloadedText(page, () => page.locator('#save-markdown').click());
  expect(md.text).toBe(source);
  await page.locator('#file-input').setInputFiles({name:'缩进验证.md',mimeType:'text/markdown',buffer:Buffer.from(md.text)});
  await expect(page.locator('#document-title')).toHaveValue('缩进验证');
  await expect(para).toHaveAttribute('data-moye-indent','2');
  await selectMarkdown(page,2,4);
  await page.keyboard.press('Backspace');
  expect((await markdownValue(page)).split('\n')[2]).toBe('　普通文字');
  await page.keyboard.press('Delete');
  expect((await markdownValue(page)).split('\n')[2]).toBe('普通文字');
  await page.keyboard.press('Delete');
  expect((await markdownValue(page)).split('\n')[2]).toBe('普通字');
  await selectMarkdown(page,2,1,2,2);
  await page.keyboard.press('Backspace');
  expect((await markdownValue(page)).split('\n')[2]).toBe('普字');
  await setMarkdown(page,md.text);
  const html = await downloadedText(page, () => page.locator('#export-html').click());
  await page.setContent(html.text);
  await expect(page.locator('main ol li')).toHaveCSS('list-style-type','lower-roman');
  expect(await page.locator('main p[data-moye-indent]').evaluate(node => node.style.marginInlineStart)).toBe('2em');
});

test('list deletion outside the outdent shortcut uses ordinary character deletion', async ({page}) => {
  await open(page);
  for (const [parent, prefix, following] of [['1. 上项', '  a. ', '2. 下项'], ['- 上项', '  + ', '- 下项']]) {
    const source = [parent, prefix + '甲乙丙', following].join('\n');
    const cases = [
      ['Backspace', prefix.length + 1, [parent, prefix + '乙丙', following]],
      ['Backspace', prefix.length + 3, [parent, prefix + '甲乙', following]],
      ['Backspace', 0, [parent + prefix + '甲乙丙', following]],
      ['Backspace', prefix.length - 1, [parent, prefix.slice(0,-2) + ' 甲乙丙', following]],
      ['Delete', prefix.length, [parent, prefix + '乙丙', following]],
      ['Delete', prefix.length + 1, [parent, prefix + '甲丙', following]],
      ['Delete', prefix.length + 3, [parent, prefix + '甲乙丙' + following]]
    ];
    for (const [key, column, expected] of cases) {
      await setMarkdown(page, source);
      await selectMarkdown(page, 1, column);
      await page.keyboard.press(key);
      expect(await markdownValue(page), prefix + key + ' at column ' + column).toBe(expected.join('\n'));
    }
  }
  await setMarkdown(page, '1. 一级列表');
  await selectMarkdown(page, 0, 3);
  await page.keyboard.press('Backspace');
  expect(await markdownValue(page)).toBe('1.一级列表');

  await setMarkdown(page, '1. 第一行\n   续写正文\n2. 下项');
  await selectMarkdown(page, 1, 5);
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Delete');
  expect(await markdownValue(page)).toBe('1. 第一行\n   续文\n2. 下项');
});

test('Backspace at the list body start outdents a subtree and keeps the caret with the text', async ({page}) => {
  await open(page);
  const ordered = '1. 父项\n  a. 子项\n    i. 孙项\n2. 后项';
  await setMarkdown(page, ordered);
  await selectMarkdown(page, 1, 5);
  await page.keyboard.press('Backspace');
  expect(await markdownValue(page)).toBe('1. 父项\n2. 子项\n  a. 孙项\n3. 后项');
  const editor = page.locator('#markdown-editor .CodeMirror');
  expect(await editor.evaluate(el => el.CodeMirror.getCursor())).toMatchObject({line:1, ch:3});
  await page.getByRole('button',{name:'撤销',exact:true}).click();
  expect(await markdownValue(page)).toBe(ordered);

  const unordered = '- 父项\n  + [x] 子项\n    * 孙项';
  await setMarkdown(page, unordered);
  await selectMarkdown(page, 1, 4);
  await page.keyboard.press('Backspace');
  expect(await markdownValue(page)).toBe('- 父项\n  +[x] 子项\n    * 孙项');
  await setMarkdown(page, unordered);
  await selectMarkdown(page, 1, 8);
  await page.keyboard.press('Backspace');
  expect(await markdownValue(page)).toBe('- 父项\n- [x] 子项\n  + 孙项');
  expect(await editor.evaluate(el => el.CodeMirror.getCursor())).toMatchObject({line:1, ch:6});

  await setMarkdown(page, '- 父项\n  + ');
  await selectMarkdown(page, 1, 4);
  await page.keyboard.press('Backspace');
  expect(await markdownValue(page)).toBe('- 父项\n- ');
});

test('list deletion honors selections, multiple cursors, word keys and composition', async ({page}) => {
  await open(page);
  const source = '- 父项\n  + 甲乙丙\n  + 丁戊己';
  for (const key of ['Backspace', 'Delete']) {
    await setMarkdown(page, source);
    await selectMarkdown(page, 1, 4, 1, 6);
    await page.keyboard.press(key);
    expect(await markdownValue(page)).toBe('- 父项\n  + 丙\n  + 丁戊己');
  }

  await setMarkdown(page, source);
  const editor = page.locator('#markdown-editor .CodeMirror');
  await editor.evaluate(el => {
    const cm = el.CodeMirror;
    const cursors = [{line:1,ch:4}, {line:2,ch:5}];
    cm.setSelections(cursors.map(cursor => ({anchor:cursor, head:cursor})));
    cm.focus();
  });
  await page.keyboard.press('Backspace');
  expect(await markdownValue(page)).toBe('- 父项\n  +甲乙丙\n  + 戊己');

  await setMarkdown(page, '- 父项\n  + keep remove');
  await selectMarkdown(page, 1, 15);
  const wordModifier = process.platform === 'darwin' ? 'Alt' : 'Control';
  await page.keyboard.press(wordModifier + '+Backspace');
  expect(await markdownValue(page)).toBe('- 父项\n  + keep ');

  await setMarkdown(page, source);
  await selectMarkdown(page, 1, 4);
  const accepted = await editor.evaluate(el => el.CodeMirror.getInputField().dispatchEvent(new KeyboardEvent('keydown', {
    key:'Backspace', keyCode:8, bubbles:true, cancelable:true, isComposing:true
  })));
  expect(accepted).toBe(true);
  expect(await markdownValue(page)).toBe(source);
});


test('new user default directory includes a guide document matching the format guide', async ({page}) => {
  await open(page);
  const rows = page.locator('#document-list .document-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({hasText:'欢迎使用墨页'})).toHaveCount(1);
  await page.locator('#document-list .document-open').filter({hasText:'欢迎来到墨页'}).click();
  await expect(page.locator('#document-title')).toHaveValue('欢迎来到墨页');
  await expect(page.locator('#markdown-preview h2').first()).toHaveText('从这里开始');
  const documentSource = await page.locator('#markdown-editor .CodeMirror').evaluate((el) => el.CodeMirror.getValue());
  await page.locator('#format-guide').click();
  const guideSource = await page.locator('.guide-pane .CodeMirror').evaluate((el) => el.CodeMirror.getValue());
  expect(documentSource).toBe(guideSource);
  await page.locator('#close-dialog').click();
});

test('new user welcome document includes an editable draw.io example', async ({page}) => {
  await open(page);
  const diagram = page.locator('#markdown-preview img[data-type="drawio"]');
  await expect(diagram).toHaveCount(1);
  const xml = decodeURIComponent(await diagram.getAttribute('data-xml'));
  expect(xml).toContain('想法');
  expect(xml).toContain('写作');
  expect(xml).toContain('文档');
  const source = await page.locator('#markdown-editor .CodeMirror').evaluate((el) => el.CodeMirror.getValue());
  expect(source).toContain('## draw.io 图形');
  await diagram.click();
  await expect(page.locator('#drawio-title')).toHaveText('编辑 draw.io 图表');
  await expect(page.locator('#drawio-status')).toContainText('编辑完成后', {timeout: 30000});
  const labels = await page.frameLocator('#drawio-frame').locator('body').evaluate(() => window.editorUIInstance.editor.graph.getModel()
    .getDescendants(window.editorUIInstance.editor.graph.getDefaultParent()).map((cell) => cell.value || null));
  expect(labels).toEqual([null, '想法', '写作', '文档', null, null]);
  await page.locator('#drawio-close').click();
  await expect(page.locator('#drawio-dialog')).toBeHidden();
});

test('draw.io button follows the divider, inserts a local diagram and reopens it from preview', async ({page}) => {
  await open(page);
  await setMarkdown(page, '');
  await expect(page.locator('[data-format="hr"] + [data-format="drawio"] + #format-guide')).toHaveCount(1);
  await expect(page.locator('[data-format="drawio"]')).toHaveAttribute('title', 'draw.io');
  await page.locator('[data-format="drawio"]').click();
  await expect(page.locator('#drawio-dialog')).toBeVisible();
  await expect(page.locator('#drawio-status')).toContainText('编辑完成后', {timeout: 30000});
  const frame = page.frameLocator('#drawio-frame');
  await frame.locator('body').evaluate(() => {
    const graph = window.editorUIInstance.editor.graph;
    graph.insertVertex(graph.getDefaultParent(), null, '墨页', 40, 40, 120, 60);
  });
  await expect.poll(() => frame.locator('body').evaluate(() => window.editorUIInstance.editor.modified)).toBe(true);
  expect(await frame.locator('body').evaluate(() => window.onbeforeunload())).toBe('所有修改均将会丢失！');
  await expect(page.locator('#drawio-save')).toBeEnabled();
  await page.locator('#drawio-save').click();
  await expect(page.locator('#drawio-dialog')).toBeHidden();
  const cm = page.locator('#markdown-editor .CodeMirror');
  const first = await cm.evaluate((el) => el.CodeMirror.getValue());
  expect(first).toMatch(/^!\[draw\.io\]\(data:image\/png;base64,[A-Za-z0-9+/]+=*\)\{data-type=drawio data-xml=%3CmxGraphModel/);
  await expect(cm.locator('.image-data-fold')).toHaveCount(1);
  await expect(cm.locator('.drawio-data-fold')).toHaveCount(1);
  expect(await cm.locator('.CodeMirror-code').innerText()).toContain('![draw.io](…');
  expect(await cm.locator('.CodeMirror-code').innerText()).not.toContain('data-xml');
  expect(await cm.locator('.CodeMirror-code').innerText()).not.toContain('data:image/png');
  const diagram = page.locator('#markdown-preview img[data-type="drawio"]');
  await expect(diagram).toHaveCount(1);
  expect(decodeURIComponent(await diagram.getAttribute('data-xml'))).toContain('墨页');
  await diagram.click();
  await expect(page.locator('#drawio-title')).toHaveText('编辑 draw.io 图表');
  await expect(page.locator('#drawio-status')).toContainText('编辑完成后', {timeout: 30000});
  expect(await frame.locator('body').evaluate(() => window.editorUIInstance.editor.graph.getModel()
    .getDescendants(window.editorUIInstance.editor.graph.getDefaultParent()).map((cell) => cell.value || null))).toEqual([null, '墨页']);
  await frame.locator('body').evaluate(() => {
    const graph = window.editorUIInstance.editor.graph;
    graph.insertVertex(graph.getDefaultParent(), null, '二次编辑', 220, 40, 120, 60);
  });
  await expect.poll(() => frame.locator('body').evaluate(() => window.editorUIInstance.editor.modified)).toBe(true);
  expect(await frame.locator('body').evaluate(() => window.onbeforeunload())).toBe('所有修改均将会丢失！');
  await page.locator('#drawio-save').click();
  await expect(page.locator('#drawio-dialog')).toBeHidden();
  const updated = await cm.evaluate((el) => el.CodeMirror.getValue());
  expect(updated.match(/data-type=drawio/g)).toHaveLength(1);
  expect(updated.split('\n')).toHaveLength(1);
  expect(decodeURIComponent(updated.match(/data-xml=([^}]+)/)[1])).toContain('二次编辑');
  expect((await downloadedText(page, () => page.locator('#save-markdown').click())).text).toBe(updated);
  expect((await downloadedText(page, () => page.locator('#export-html').click())).text).toContain('data-type="drawio"');
});

test('draw.io ignores foreign messages, rejects invalid data and keeps code samples literal', async ({page}) => {
  await open(page);
  const xml = '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="2" value="安全" vertex="1" parent="1"><mxGeometry x="1" y="2" width="30" height="40" as="geometry"/></mxCell></root></mxGraphModel>';
  const encoded = encodeURIComponent(xml);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  await setMarkdown(page, '`![示例](' + png + '){data-type=drawio data-xml=' + encoded + '}`\n\n![示例](' + png + '){data-type=drawio data-xml=' + encoded + '}');
  await expect(page.locator('#markdown-preview img[data-type="drawio"]')).toHaveCount(1);
  await expect(page.locator('#markdown-preview code').filter({hasText:'data-type=drawio'})).toHaveCount(1);
  await page.locator('#markdown-preview img[data-type="drawio"]').click();
  await expect(page.locator('#drawio-status')).toContainText('编辑完成后', {timeout: 30000});
  await page.evaluate(() => window.postMessage({eventName:'getData:success', session:'foreign', value:{xmlData:'<mxGraphModel/>', base64:'data:image/png;base64,AAAA'}}, '*'));
  await expect(page.locator('#drawio-dialog')).toBeVisible();
  expect(await page.frameLocator('#drawio-frame').locator('body').evaluate(() => window.onbeforeunload())).toBeUndefined();
  await page.locator('#drawio-close').click();
  await expect(page.locator('#drawio-dialog')).toBeHidden();
  await page.locator('[data-format="drawio"]').click();
  await expect(page.locator('#drawio-status')).toContainText('编辑完成后', {timeout: 30000});
  await page.locator('#drawio-save').click();
  await expect(page.locator('#drawio-status')).toContainText('图表还是空的');
  await expect(page.locator('#drawio-dialog')).toBeVisible();
  await expect(page.locator('#drawio-save')).toBeEnabled();
  await page.locator('#drawio-close').click();
  await expect(page.locator('#drawio-dialog')).toBeHidden();
  await setMarkdown(page, '<img src="' + png + '" data-type="drawio" data-xml="%3Csvg%20onload%3Dalert(1)%3E">');
  await expect(page.locator('#markdown-preview img[data-type="drawio"]')).toHaveCount(0);
  expect(await page.locator('#markdown-preview').innerHTML()).not.toContain('onload');
});

test('draw.io unsaved close prompts, cancel keeps the editor and leave returns to the document', async ({ page }) => {
  await page.goto(appURL);
  await page.locator('#guest-login').click();
  await page.locator('#markdown-editor .CodeMirror').evaluate((el) => el.CodeMirror.setValue(''));
  await page.locator('[data-format="drawio"]').click();
  await expect(page.locator('#drawio-status')).toContainText('编辑完成后', { timeout: 30000 });
  const frame = page.frameLocator('#drawio-frame');
  await frame.locator('body').evaluate(() => window.editorUIInstance.editor.graph.insertVertex(window.editorUIInstance.editor.graph.getDefaultParent(), null, '未保存', 40, 40, 120, 60));
  const dialogs = [];
  page.on('dialog', async (dialog) => {
    dialogs.push({ type: dialog.type(), message: dialog.message() });
    if (dialogs.length === 1) await dialog.dismiss(); else await dialog.accept();
  });
  await page.locator('#drawio-close').click();
  await expect.poll(() => dialogs.length).toBe(1);
  expect(dialogs[0]).toEqual({ type: 'beforeunload', message: '' });
  await expect(page.locator('#drawio-dialog')).toBeVisible();
  await expect(page.locator('#drawio-status')).toContainText('已取消关闭');
  await expect(frame.locator('body')).toBeVisible();
  await page.locator('#drawio-close').click();
  await expect.poll(() => dialogs.length).toBe(2);
  await expect(page.locator('#drawio-dialog')).toBeHidden();
  expect(await page.locator('#markdown-editor .CodeMirror').evaluate((el) => el.CodeMirror.getValue())).toBe('');
});
