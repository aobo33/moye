# draw.io integration notices

`vendor/drawio/editor` and `vendor/drawio/mxgraph` were copied from the draw.io
example assets distributed in Tencent Cherry Markdown at commit
`07f98b56755c693303a5fe6e27f10fc48a48e834`.

- Cherry Markdown: Apache-2.0, see `cherry-markdown-LICENSE`.
- draw.io / JGraph: Apache-2.0, see `drawio-LICENSE`.
- mxGraph 21.4.1: Apache-2.0, see `mxgraph-LICENSE`.
- jscolor 1.3.13: LGPL-3.0, see `jscolor-LGPL-3.0` and the header in
  `editor/jscolor/jscolor.js`.
- DOMPurify 3.0.3 in `editor/lib/purify.min.js`: Apache-2.0 OR MPL-2.0, as
  stated in the file header.

`drawio-config.js`, `drawio-bootstrap.js`, `drawio-app.js`, `drawio.html` and
`drawio-resources.js` are the local adapter used by 墨页. The editor is loaded
only from this project and does not contact draw.io or any other network host.
