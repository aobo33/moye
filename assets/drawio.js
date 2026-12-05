/* Local draw.io dialog and Cherry-compatible Markdown helpers. */
const MoyeDrawio = (() => {
  const IFRAME_URL = 'vendor/drawio/drawio.html';
  const XML_ATTRIBUTE = 'data-xml';
  const imageSyntax = /!\[(?:\\.|[^\[\]\\])*\]\([ \t]*<?data:image\/png;base64,[A-Za-z0-9+/]+=*>?[ \t]*\)\{data-type=drawio data-xml=[^}\s]+\}/g;

  function markdown(xml, base64, alt = 'draw.io') {
    return '![' + alt + '](' + base64 + '){data-type=drawio data-xml=' + encodeURIComponent(xml) + '}';
  }
  function isImage(value) {
    return typeof value === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(value);
  }
  function decodeXML(value) {
    try {
      const xml = decodeURIComponent(value || '');
      return xml.includes('<mxGraphModel') ? xml : '';
    } catch (error) { return ''; }
  }
  function parseXML(xml) {
    if (typeof xml !== 'string' || !xml.includes('<mxGraphModel')) return null;
    const document = new DOMParser().parseFromString(xml, 'text/xml');
    return document.documentElement?.nodeName === 'mxGraphModel' ? document : null;
  }
  function hasContent(xml) {
    const model = parseXML(xml);
    return Boolean(model && model.querySelector('root > mxCell[vertex="1"], root > mxCell[edge="1"]'));
  }
  function occurrences(source) {
    return Array.from(source.matchAll(imageSyntax));
  }

  let dialog, frame, status, closeButton, saveButton;
  function elements() {
    if (dialog) return;
    dialog = document.getElementById('drawio-dialog');
    frame = document.getElementById('drawio-frame');
    status = document.getElementById('drawio-status');
    closeButton = document.getElementById('drawio-close');
    saveButton = document.getElementById('drawio-save');
  }
  function send(eventName, value, session) {
    frame.contentWindow.postMessage({eventName, value, session}, '*');
  }
  function close() {
    elements();
    if (!dialog.open) return;
    dialog.close();
    frame.removeAttribute('src');
    frame.replaceChildren();
    status.textContent = '正在加载 draw.io 编辑器…';
  }
  function finalizeClose() {
    elements();
    if (!dialog.open) return;
    close();
  }
  function closeAfterPrompt() {
    elements();
    if (!dialog.open || !frame.contentWindow || !activeSession) { finalizeClose(); return; }
    pendingClose = {type:'prompt', timer:0};
    // Navigation is what invokes the iframe's beforeunload handler. Keeping
    // the dialog open until this navigation completes lets the browser cancel
    // the close and leave the diagram available for more editing.
    frame.src = 'data:text/html,<!doctype html><title></title>' + encodeURIComponent(pendingClose.id = uid());
    status.textContent = '请选择“取消”继续编辑，或选择“离开”关闭图表。';
    pendingClose.timer = window.setTimeout(() => {
      if (pendingClose?.type !== 'prompt') return;
      status.textContent = '已取消关闭，可继续编辑。';
    }, 700);
  }
  function closeAfterSave(session, finish) {
    elements();
    if (!dialog.open || !frame.contentWindow || !activeSession) { finalizeClose(); return; }
    pendingClose = {type:'save', timer:0, finish};
    send('disableUnloadPrompt', '', session);
    pendingClose.timer = window.setTimeout(() => {
      if (pendingClose?.type !== 'save') return;
      const finish = pendingClose.finish;
      pendingClose = null;
      finish();
      finalizeClose();
    }, 1500);
  }
  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2);
  }
  let pendingClose = null;
  function open({xml = '', title = 'draw.io 图表', onSubmit, onCancel}) {
    elements();
    if (dialog.open) close();
    document.getElementById('drawio-title').textContent = title;
    status.textContent = '正在加载 draw.io 编辑器…';
    saveButton.disabled = true;
    dialog.showModal();
    frame.src = IFRAME_URL;
    let ready = false, finished = false, submitted = false;
    const session = 'moye-drawio-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    activeSession = session;
    const timeout = window.setTimeout(() => {
      if (!ready && dialog.open) status.textContent = 'draw.io 加载超时，请关闭后重试。';
    }, 30000);
    function finish() {
      if (finished) return;
      finished = true;
      if (activeSession === session) activeSession = '';
      window.clearTimeout(timeout);
      window.removeEventListener('message', receive);
      dialog.removeEventListener('close', cancelled);
    }
    function cancelled() {
      if (!submitted) onCancel?.();
      finish();
    }
    function receive(event) {
      if (event.source !== frame.contentWindow || !event.data || typeof event.data.eventName !== 'string') return;
      if (event.origin !== 'null' && event.origin !== window.location.origin) return;
      const name = event.data.eventName;
      if (name === 'ready') {
        if (ready) return;
        ready = true;
        window.clearTimeout(timeout);
        send('setData', xml, session);
        return;
      }
      if (name === 'setData:success') {
        if (event.data.session !== session) return;
        status.textContent = '编辑完成后点击“保存图表”。';
        saveButton.disabled = false;
        return;
      }
      if (name === 'getData:success') {
        if (event.data.session !== session) return;
        const value = event.data.value;
        if (!value || typeof value.xmlData !== 'string' || !decodeXML(encodeURIComponent(value.xmlData)) || !isImage(value.base64)) {
          status.textContent = 'draw.io 返回的数据无效，请重试。';
          saveButton.disabled = false;
          return;
        }
        submitted = true;
        if (onSubmit({xmlData:value.xmlData, base64:value.base64}) === false) {
          submitted = false;
          saveButton.disabled = false;
          return;
        }
        closeAfterSave(session, finish);
        return;
      }
      if (name === 'unloadPrompt:disabled') {
        if (event.data.session !== session || pendingClose?.type !== 'save') return;
        window.clearTimeout(pendingClose.timer);
        pendingClose.finish();
        pendingClose = null;
        finalizeClose();
        return;
      }
      if (name === 'getData:empty') {
        if (event.data.session !== session) return;
        status.textContent = '图表还是空的，请先添加图形或文字。';
        saveButton.disabled = false;
        return;
      }
      if (name === 'error') {
        status.textContent = String(event.data.value || 'draw.io 操作失败。');
        saveButton.disabled = false;
      }
    }
    window.addEventListener('message', receive);
    dialog.addEventListener('close', cancelled);
  }
  let activeSession = '';
  function requestSave() {
    elements();
    if (!dialog.open || !activeSession) return;
    status.textContent = '正在生成图表图片…';
    saveButton.disabled = true;
    send('getData', '', activeSession);
  }
  function bind() {
    elements();
    saveButton.addEventListener('click', requestSave);
    closeButton.addEventListener('click', closeAfterPrompt);
    dialog.addEventListener('cancel', event => { event.preventDefault(); closeAfterPrompt(); });
    frame.addEventListener('load', () => {
      if (pendingClose?.type !== 'prompt') return;
      finalizeClose();
    });
    dialog.addEventListener('close', () => {
      if (!pendingClose) return;
      window.clearTimeout(pendingClose.timer);
      pendingClose = null;
    });
  }
  return {bind, open, close, markdown, decodeXML, hasContent, occurrences, XML_ATTRIBUTE};
})();
