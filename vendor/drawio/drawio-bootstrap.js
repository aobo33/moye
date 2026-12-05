/* Makes the bundled draw.io text/XML resources available without network XHR. */
(function () {
  'use strict';
  var resources = window.MOYE_DRAWIO_RESOURCES || {};
  var originalSend = mxXmlRequest.prototype.send;
  ['src/resources/editor.txt', 'src/resources/editor_zh.txt', 'src/resources/graph.txt', 'src/resources/graph_zh.txt'].forEach(function (key) {
    if (resources[key]) mxResources.parse(resources[key]);
  });

  function keyFor(url) {
    var value = String(url || '').split('?')[0].split('#')[0].replace(/\\/g, '/');
    var marker = value.lastIndexOf('/editor/');
    if (marker >= 0) return value.slice(marker + '/editor/'.length);
    marker = value.lastIndexOf('editor/');
    return marker >= 0 ? value.slice(marker + 'editor/'.length) : value.replace(/^\.\//, '');
  }

  mxXmlRequest.prototype.send = function (callback, error, timeout, timeoutHandler) {
    var key = keyFor(this.url);
    var text = Object.prototype.hasOwnProperty.call(resources, key) ? resources[key] : null;
    if (text == null) return originalSend.apply(this, arguments);
    var parsed = new DOMParser().parseFromString(text, 'text/xml');
    this.request = {
      readyState: 4,
      status: 200,
      responseText: text,
      responseXML: parsed,
      overrideMimeType: function () {},
      open: function () {},
      send: function () {},
      setRequestHeader: function () {}
    };
    if (callback) window.setTimeout(function () { callback(this); }.bind(this), 0);
  };
})();
