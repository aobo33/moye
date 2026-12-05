const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');

const {html} = JSON.parse(fs.readFileSync(0, 'utf8'));
if (typeof html !== 'string') throw new TypeError('Expected HTML text.');
const dom = new JSDOM('<!doctype html><html><body></body></html>', {runScripts:'outside-only'});
const context = dom.getInternalVMContext();
const scripts = [
  'vendor/dompurify/purify.min.js', 'vendor/turndown/turndown.js',
  'vendor/turndown-plugin-gfm/turndown-plugin-gfm.js', 'assets/drawio.js', 'assets/html-conversion.js'
];
for (const file of scripts) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context, {filename:file});
}
const convert = vm.runInContext('MoyeConversion.convertHTMLContent', context);
process.stdout.write(JSON.stringify(convert(html)));
dom.window.close();
