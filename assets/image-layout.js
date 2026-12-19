/* Preview-only editing tools. Layout comments travel with their Markdown image. */
const MoyeImages = (() => {
  const defaults = {width:'auto', align:'inline', float:'none', border:'none'};
  const attributes = /width=(auto|[1-9]\d{0,4}) align=(inline|left|center|right) float=(none|left|right) border=(none|solid|dashed)/;
  const comment = new RegExp('<!--moye-image (' + attributes.source + ')-->', 'g');
  const sourceTokens = new WeakMap();
  const layouts = new WeakMap();
  let selection, drag, imageNodes = [], renderedSource = '';
  let cm, preview, toolbar, handle, redraw;

  function fragment(html, sanitize) {
    const result = sanitize(html.replace(comment, '<span data-image-layout="$1"></span>'));
    for (const marker of result.querySelectorAll('span[data-image-layout]')) {
      const image = marker.previousSibling;
      const match = attributes.exec(marker.dataset.imageLayout);
      if (image?.nodeName === 'IMG' && match?.[0] === marker.dataset.imageLayout) {
        const [,width,align,float,border] = match;
        layouts.set(image, {width,align,float,border});
        if (width !== 'auto') image.style.width = width + 'px';
        if (float !== 'none') {
          image.style.cssFloat = float;
          image.style.margin = float === 'left' ? '0 1em .5em 0' : '0 0 .5em 1em';
        } else if (align !== 'inline') {
          image.style.display = 'block';
          image.style.marginInline = {left:'0 auto',center:'auto',right:'auto 0'}[align];
        }
        if (border !== 'none') image.style.border = '1px ' + border + ' currentColor';
      }
      marker.remove();
    }
    return result;
  }

  function trackTokens(renderer) {
    const raw = [];
    const attr = 'data-moye-' + Math.random().toString(36).slice(2);
    const render = renderer.image;
    renderer.image = function(token) {
      const html = render.call(this, token);
      return html.replace(/^<img /, '<img ' + attr + '="' + (raw.push(token.raw) - 1) + '" ');
    };
    return result => {
      for (const img of result.querySelectorAll('img[' + attr + ']')) {
        sourceTokens.set(img, raw[Number(img.getAttribute(attr))]);
        img.removeAttribute(attr);
      }
    };
  }

  // draw.io uses a custom Marked token because its source carries an XML
  // attribute after the image URL. Keep the exact Markdown attached to the
  // rendered image so a later edit replaces only that diagram.
  const drawioRaw = [];
  const drawioAttr = 'data-moye-drawio-' + Math.random().toString(36).slice(2);
  function trackDrawio(raw) {
    return drawioAttr + '="' + (drawioRaw.push(raw) - 1) + '"';
  }
  function attachDrawio(result) {
    for (const img of result.querySelectorAll('img[' + drawioAttr + ']')) {
      sourceTokens.set(img, drawioRaw[Number(img.getAttribute(drawioAttr))]);
      img.removeAttribute(drawioAttr);
    }
  }

  // For repeated images, let the same Markdown parser distinguish live images
  // from identical spelling in code samples, link definitions or other panels.
  function sourceRange(img, index, source) {
    const raw = sourceTokens.get(img);
    const key = 'data-pos-' + Math.random().toString(36).slice(2);
    let probe;
    if (raw) {
      const first = source.indexOf(raw);
      if (first < 0) return null;
      if (source.indexOf(raw, first + raw.length) < 0) return {start:first, end:first + raw.length, raw};
      probe = source.replaceAll(raw, (text, start) => text + '<span ' + key + '="' + (start + text.length) + '"></span>');
    } else {
      probe = source.replace(/<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (text,start) =>
        text.replace(/^<img/i, '<img ' + key + '="' + (start + text.length) + '"'));
    }
    const doc = document.createElement('template');
    doc.innerHTML = marked.parse(probe, {gfm:true, breaks:true});
    const images = doc.content.querySelectorAll('img');
    const target = images[index];
    if (images.length !== imageNodes.length || !target || target.getAttribute('src') !== img.getAttribute('src')) return null;
    const position = (raw ? target.nextElementSibling : target)?.getAttribute(key);
    if (position == null) return null;
    const end = Number(position);
    return raw ? {start:end - raw.length, end, raw} : {start:-1, end, raw:''};
  }
  function sourceEnd(img, index, source) {
    return sourceRange(img, index, source)?.end ?? -1;
  }

  function close() {
    if (drag && selection) selection.img.style.width = drag.original;
    if (selection) selection.img.classList.remove('image-layout-selected');
    if (drag && handle.hasPointerCapture(drag.id)) handle.releasePointerCapture(drag.id);
    selection = drag = null;
    if (toolbar) toolbar.hidden = handle.hidden = true;
  }
  function rendered(source, result) {
    close();
    renderedSource = source;
    imageNodes = Array.from(result.querySelectorAll('img'));
  }
  function positionHandle() {
    if (!selection) return;
    const box = selection.img.getBoundingClientRect();
    const pane = preview.parentElement.getBoundingClientRect();
    const viewport = preview.getBoundingClientRect();
    const x = box.right, y = box.bottom;
    handle.hidden = !box.width || x < viewport.left || x > viewport.right+1 || y < viewport.top || y > viewport.bottom+1;
    handle.style.left = Math.max(0, Math.min(x - pane.left - 8, pane.width - 16)) + 'px';
    handle.style.top = Math.max(0, y - pane.top - 9) + 'px';
  }
  function select(img, index, end) {
    close();
    const settings = {...defaults, ...layouts.get(img)};
    selection = {img, index, end, settings};
    img.classList.add('image-layout-selected');
    toolbar.hidden = false;
    for (const control of toolbar.querySelectorAll('select')) control.value = settings[control.name];
    toolbar.querySelector('input').value = settings.width === 'auto' ? '' : settings.width;
    positionHandle();
  }
  function commit(patch) {
    if (!selection || cm.getValue() !== renderedSource) { close(); return; }
    const {settings, index, end} = selection;
    const next = {...settings,...patch};
    const original = new RegExp('^' + comment.source).exec(renderedSource.slice(end))?.[0] || '';
    const updated = Object.keys(defaults).every(key => next[key] === defaults[key]) ? '' :
      '<!--moye-image width=' + next.width + ' align=' + next.align + ' float=' + next.float + ' border=' + next.border + '-->';
    if (updated === original) return;
    cm.replaceRange(updated, cm.posFromIndex(end), cm.posFromIndex(end + original.length), 'image-layout');
    redraw();
    const img = imageNodes[index];
    if (img && preview.contains(img)) select(img, index, end);
  }
  function bind(editor, render) {
    cm = editor;
    redraw = render;
    preview = document.getElementById('markdown-preview');
    toolbar = document.getElementById('image-layout-tools');
    handle = document.getElementById('image-resize');
    function editImage(img) {
      if (cm.getOption('readOnly')) return;
      const index = imageNodes.indexOf(img);
      if (index < 0 || cm.getValue() !== renderedSource) { close(); return; }
      const end = sourceEnd(img, index, renderedSource);
      if (end >= 0) select(img, index, end);
    }
    preview.addEventListener('click', event => {
      const img = event.target.closest('img');
      if (!img) { close(); return; }
      const isDrawio = img.dataset.type === 'drawio';
      // A plain click edits a draw.io diagram in its own editor. Holding
      // Ctrl/Cmd keeps the existing image layout tools available.
      if (isDrawio ? !event.ctrlKey && !event.metaKey : event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      editImage(img);
    });
    preview.addEventListener('keydown', event => {
      if (event.target.tagName !== 'IMG' || !['Enter',' '].includes(event.key)) return;
      // draw.io images are opened by the dedicated keyboard handler in app.js.
      if (event.target.dataset.type === 'drawio') return;
      event.preventDefault();
      editImage(event.target);
      if (selection) toolbar.querySelector('input').focus();
    });
    toolbar.addEventListener('change', event => {
      const input = event.target;
      if (input.name === 'width') {
        if (!input.reportValidity()) return;
        commit({width:input.value ? String(input.valueAsNumber) : 'auto'});
      } else if (input.name === 'align') commit({align:input.value, float:'none'});
      else if (input.name) commit({[input.name]:input.value});
    });
    toolbar.querySelector('button').onclick = close;
    handle.addEventListener('pointerdown', event => {
      if (!selection || event.button !== 0) return;
      event.preventDefault();
      const rect = selection.img.getBoundingClientRect();
      drag = {id:event.pointerId,x:event.clientX,y:event.clientY,width:rect.width,height:rect.height,original:selection.img.style.width};
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      const delta = Math.abs(dx) >= Math.abs(dy) ? dx : dy * drag.width / Math.max(drag.height,1);
      const width = Math.max(1, Math.min(99999,Math.round(drag.width + delta)));
      selection.img.style.width = width + 'px';
      toolbar.querySelector('input').value = width;
      positionHandle();
    });
    handle.addEventListener('pointerup', event => {
      if (!drag || drag.id !== event.pointerId) return;
      const width = toolbar.querySelector('input').value;
      drag = null;
      if (width) commit({width});
    });
    handle.addEventListener('pointercancel', () => {
      if (!drag) return;
      selection.img.style.width = drag.original;
      drag = null;
      select(selection.img, selection.index, selection.end);
    });
    preview.addEventListener('load', positionHandle, true);
    preview.addEventListener('scroll', positionHandle, {passive:true});
    new ResizeObserver(positionHandle).observe(preview);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && selection) close(); });
  }
  return {fragment,trackTokens,trackDrawio,attachDrawio,sourceRange,rendered,bind,close};
})();
