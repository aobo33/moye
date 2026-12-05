/* Bootstraps draw.io and implements Cherry Markdown's iframe message protocol. */
(function () {
  'use strict';
  var parentWindow = window.parent;
  var errorBox = document.getElementById('moye-drawio-error');
  var unloadPromptEnabled = true;

  function post(eventName, value, session) {
    parentWindow.postMessage({ eventName: eventName, value: value, session: session || '' }, '*');
  }
  function showError(message) {
    errorBox.textContent = message;
    errorBox.style.display = 'block';
    post('error', String(message));
  }
  function trusted(event) {
    if (event.source !== parentWindow || !event.data || typeof event.data.eventName !== 'string') return false;
    return !event.origin || event.origin === 'null' || event.origin === window.location.origin;
  }
  function importXml(value) {
    var editor = window.editorUIInstance.editor;
    editor.setGraphXml(null);
    if (typeof value === 'string' && value.trim()) {
      var document = mxUtils.parseXml(value);
      if (!document.documentElement || document.documentElement.nodeName === 'parsererror') throw new Error('draw.io 数据无法解析。');
      editor.graph.importGraphModel(document.documentElement);
    }
    // Opening an existing diagram is not itself an unsaved change.
    editor.setModified(false);
    editor.setFilename('moye-drawio-' + Date.now());
  }
  function exportDiagram(session) {
    var editor = window.editorUIInstance.editor;
    editor.graph.stopEditing();
    var graphXml = editor.getGraphXml();
    if (!graphXml.querySelector('root > mxCell[vertex="1"], root > mxCell[edge="1"]')) {
      post('getData:empty', '', session);
      return;
    }
    var xmlData = mxUtils.getXml(graphXml);
    window.editorUIInstance.exportImage(1, '#ffffff', true, null, true, 50, null, 'png', function (base64) {
      if (typeof base64 !== 'string' || !/^data:image\/png;base64,/.test(base64)) {
        showError('draw.io 未能生成 PNG 图片。');
        return;
      }
      post('getData:success', { xmlData: xmlData, base64: base64 }, session);
    });
  }
  function listen() {
    window.addEventListener('message', function (event) {
      if (!trusted(event)) return;
      try {
        if (event.data.eventName === 'setData') {
          importXml(event.data.value);
          post('setData:success', '', event.data.session);
        } else if (event.data.eventName === 'disableUnloadPrompt') {
          unloadPromptEnabled = false;
          post('unloadPrompt:disabled', '', event.data.session);
        } else if (event.data.eventName === 'getData') {
          exportDiagram(event.data.session);
        } else if (event.data.eventName === 'ready?') {
          post('ready', '');
        }
      } catch (error) {
        showError(error && error.message ? error.message : 'draw.io 操作失败。');
      }
    });
  }

  try {
    mxResources.loadDefaultBundle = false;
    mxResources.loadSpecialBundle = false;
    var bundle = './editor/resources/zh.txt';
    mxUtils.getAll([bundle, './editor/theme/default.xml'], function (requests) {
      try {
        mxResources.parse(requests[0].getText());
        var themes = {};
        themes[Graph.prototype.defaultThemeName] = requests[1].getDocumentElement();
        window.editorUIInstance = new EditorUi(new Editor(false, themes));
        // 墨页 owns persistence. Unloading this iframe after Save/Close must
        // show the browser prompt only when the user closes unsaved changes.
        window.onbeforeunload = function () {
          if (unloadPromptEnabled && window.editorUIInstance.editor.modified) {
            return mxResources.get('allChangesLost');
          }
        };
        listen();
        post('ready', '');
      } catch (error) {
        showError(error && error.message ? error.message : 'draw.io 初始化失败。');
      }
    }, function () {
      showError('draw.io 本地资源加载失败。');
    });
  } catch (error) {
    showError(error && error.message ? error.message : 'draw.io 初始化失败。');
  }
})();
