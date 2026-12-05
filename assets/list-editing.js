/* Line-based editing commands shared by the Markdown toolbar and keyboard. */
const MoyeListEditing = (() => {
  const paragraphStep = '\u3000';
  const orderedPrefixes = ['1.', 'a.', 'i.'];
  const bullets = ['-', '+', '*'];
  const leading = line => /^[ \t\u3000]*/.exec(line)[0];
  const width = prefix => prefix.replace(/[\t\u3000]/g, '  ').length;
  const gap = prefix => prefix.split(paragraphStep).length - 1;
  const taskPrefix = body => /^\[[ xX]\](?:[ \t]+|$)/.exec(body)?.[0] || '';

  // Track actual parents, so a legacy four-space child and a two-space child
  // both move one level. Full-width spaces record levels with no parent item.
  function scan(lines) {
    const stack = [], previous = new Map();
    let fence = null;
    return lines.map((line, index) => {
      const prefix = leading(line);
      const columns = width(prefix);
      const body = line.slice(prefix.length);
      const row = {index, prefix, body, depth:gap(prefix), blank:!body, parent:null};
      if (!body) {
        row.code = Boolean(fence);
        return row;
      }
      while (stack.length && stack.at(-1).columns >= columns) stack.pop();
      if (!MoyeListMarkers.hasMarker(line) && prefix.slice(stack.at(-1)?.prefix.length || 0).startsWith(paragraphStep)) {
        stack.length = 0;
        previous.clear();
      }
      const parent = stack.at(-1);
      row.parent = parent;
      const marker = /^(`{3,}|~{3,})(.*)$/.exec(body);
      const indentedCode = parent
        ? !gap(prefix.slice(parent.prefix.length)) && columns - parent.columns >= parent.item.marker.length + parent.item.space.length + 4
        : /^(?: {4}|\t)/.test(prefix);
      if (fence) {
        row.code = true;
        if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = null;
      } else if (marker && !indentedCode && !(marker[1][0] === '`' && marker[2].includes('`'))) {
        fence = marker[1]; row.code = true;
      } else row.code = indentedCode;
      const depth = parent ? parent.depth + 1 + Math.max(0, gap(prefix) - gap(parent.prefix)) :
        gap(prefix) || (columns > 0 ? 1 : 0);
      const prior = previous.get(columns);
      const sibling = prior && prior.parent === parent ? prior : null;
      const item = !row.code && MoyeListMarkers.read(line, sibling?.item.style, depth);
      if (item) {
        for (const col of previous.keys()) if (col > columns) previous.delete(col);
        row.item = item;
        row.depth = depth;
        row.columns = columns;
        row.body = line.slice(item.length);
        row.group = sibling?.item.style === item.style ? sibling.group : {start:item.value};
        if (row.group === sibling?.group) item.value = Math.max(item.value, sibling.item.value + 1);
        stack.push(row);
        previous.set(columns, row);
      } else {
        for (const col of previous.keys()) if (col >= columns) previous.delete(col);
        row.depth = gap(prefix) || (columns > 0 && !parent ? 1 : 0);
      }
      return row;
    });
  }

  function linesThrough(cm, last) {
    const lines = [];
    cm.eachLine(0, last + 1, handle => { lines.push(handle.text); });
    return lines;
  }
  function itemAt(cm, line) { return scan(linesThrough(cm, line)).at(-1).item; }

  function numberFollowingSiblings(cm, index) {
    if (index === cm.lastLine()) return;
    const rows = scan(linesThrough(cm, cm.lastLine()));
    const current = rows[index];
    if (!current.item?.ordered) return;
    let value = current.item.value;
    for (let n = index + 1; n < rows.length; n++) {
      const row = rows[n];
      if (row.group !== current.group) continue;
      const marker = MoyeListMarkers.label(row.item, ++value);
      if (marker !== row.item.marker) {
        const start = row.prefix.length;
        cm.replaceRange(marker, {line:n, ch:start}, {line:n, ch:start + row.item.marker.length}, '+input');
      }
    }
  }

  function selectedLines(cm) {
    const selected = new Set();
    for (const range of cm.listSelections()) {
      const from = range.from(), to = range.to();
      const end = to.line > from.line && !to.ch ? to.line - 1 : to.line;
      for (let n = from.line; n <= end; n++) selected.add(n);
    }
    return selected;
  }

  function transform(lines, selected, command) {
    const rows = scan(lines);
    const shifting = command === 'indent' || command === 'outdent';
    const direction = command === 'indent' ? 1 : -1;
    const touchedGroups = new Set();
    const stack = [];
    for (const row of rows) {
      const {item, parent, prefix} = row;
      const picked = selected.has(row.index);
      const inherited = parent?.shift;
      let depth = row.depth;
      let marker = item?.marker;
      let space = item?.space || ' ';
      let indent = prefix;

      if (item && shifting && (picked || inherited !== undefined)) {
        row.shift = inherited ?? (direction < 0 && depth === 0 ? 0 : direction);
        depth += row.shift;
        row.changedItem = Boolean(row.shift);
      } else if (!shifting && picked && !row.code) {
        const ordered = command === 'ordered';
        if (!item && parent) depth = parent.depth + 1 + Math.max(0, gap(prefix) - gap(parent.prefix));
        marker = item?.ordered === ordered ? null : ordered ? '1.' : '-';
        row.changedItem = true;
      }

      if (marker) {
        while (stack.length && stack.at(-1).newDepth >= depth) stack.pop();
        const newParent = stack.at(-1);
        if (row.changedItem || parent !== newParent || (parent && parent.prefix !== parent.newIndent)) {
          indent = newParent ? newParent.newIndent + '  ' + paragraphStep.repeat(depth - newParent.newDepth - 1) :
            paragraphStep.repeat(depth);
        }
        if (row.changedItem) {
          const ordered = shifting ? item.ordered : command === 'ordered';
          marker = ordered ? orderedPrefixes[depth % orderedPrefixes.length] : bullets[depth % bullets.length];
          space = ' ';
        }
        stack.push(row);
      } else if (item && row.changedItem) {
        indent = paragraphStep.repeat(depth);
        stack.length = 0;
      } else if (parent && (parent.shift !== undefined || parent.newIndent !== parent.prefix) && !row.blank) {
        // Continuation paragraphs and fenced code travel with their owning item.
        indent = parent.newIndent + prefix.slice(parent.prefix.length);
      } else if (picked && shifting && !row.code) {
        indent = direction > 0 ? prefix + paragraphStep :
          prefix.replace(/\u3000$|^(?:\u3000|\t| {1,2})/, '');
      } else if (picked && shifting && row.code) {
        indent = direction > 0 ? '  ' + prefix : prefix.replace(/^(?:\t| {1,2})/, '');
      }
      if (!marker && !row.blank && !parent) stack.length = 0;
      if (!marker && !row.blank && parent) {
        while (stack.length && stack.at(-1).newDepth > parent.depth + (parent.shift || 0)) stack.pop();
      }
      row.newDepth = depth;
      row.newIndent = indent;
      row.newPrefix = indent + (marker ? marker + space : '');
      if (row.changedItem && item) touchedGroups.add(row.group);
    }

    const output = rows.map(row => row.newPrefix + row.body);
    const updated = scan(output);
    const affected = new Set();
    for (const row of updated) {
      const old = rows[row.index];
      if (row.item?.ordered && (old.changedItem || touchedGroups.has(old.group))) affected.add(row.group);
    }
    const numbers = new Map();
    for (const row of updated) {
      if (!affected.has(row.group)) continue;
      const old = rows[row.index];
      const firstValue = old.changedItem ? row.group.start : old.group?.start ?? row.group.start;
      const n = numbers.get(row.group) ?? firstValue;
      const marker = MoyeListMarkers.label(row.item, n);
      output[row.index] = row.prefix + marker + row.item.space + row.body;
      numbers.set(row.group, n + 1);
    }
    return output;
  }

  function apply(cm, command) {
    if (cm.getOption('readOnly')) return CodeMirror.Pass;
    const lines = linesThrough(cm, cm.lastLine());
    const selected = selectedLines(cm);
    const output = transform(lines, selected, command);
    const ranges = cm.listSelections();
    const edits = new Map();
    cm.operation(() => {
      output.forEach((line, n) => {
        const original = lines[n];
        if (line === original) return;
        // Replace just the prefix. Text marks, folded images and body selections survive.
        let oldEnd = original.length, newEnd = line.length;
        while (oldEnd && newEnd && original[oldEnd - 1] === line[newEnd - 1]) { oldEnd--; newEnd--; }
        edits.set(n, {oldEnd, newEnd});
        cm.replaceRange(line.slice(0, newEnd), {line:n, ch:0}, {line:n, ch:oldEnd}, 'moye-list');
      });
      function mapped(pos, keepStart) {
        const edit = edits.get(pos.line);
        if (!edit || (keepStart && pos.ch === 0)) return pos;
        return {line:pos.line, ch:edit.newEnd + Math.max(0, pos.ch - edit.oldEnd)};
      }
      if (edits.size) cm.setSelections(ranges.map(range => ({
        anchor:mapped(range.anchor, !range.empty()), head:mapped(range.head, !range.empty())
      })));
    });
    return edits.size > 0;
  }

  function deleteKey(cm, direction) {
    if (cm.getOption('readOnly') || cm.somethingSelected() || cm.listSelections().length !== 1) return CodeMirror.Pass;
    const cursor = cm.getCursor();
    if (!leading(cm.getLine(cursor.line))) return CodeMirror.Pass;
    const row = scan(linesThrough(cm, cursor.line)).at(-1);
    if (row.code || (!row.item && row.parent)) return CodeMirror.Pass;
    if (row.item) {
      const bodyStart = row.item.length + taskPrefix(row.body).length;
      if (direction !== 'backward' || row.depth === 0 || cursor.ch !== bodyStart) return CodeMirror.Pass;
    }
    if (!apply(cm, 'outdent')) return CodeMirror.Pass;
  }

  function tab(cm) {
    if (cm.getOption('readOnly')) return CodeMirror.Pass;
    if (!cm.somethingSelected() && scan(linesThrough(cm, cm.getCursor().line)).at(-1).code) {
      return cm.execCommand('insertSoftTab');
    }
    return apply(cm, 'indent');
  }
  return {apply, itemAt, deleteKey, tab, numberFollowingSiblings, taskPrefix};
})();
