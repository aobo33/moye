/* HTML conversion used by both the browser and the offline MCP worker. */
const MoyeConversion = (() => {
  'use strict';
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
  return {safeFragment, convertHTMLContent};
})();
