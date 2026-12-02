import { readFileSync, writeFileSync } from 'node:fs';
const css = readFileSync(new URL('../content.css', import.meta.url), 'utf8');
const output = '// Generated from content.css; run npm run sync-styles after changing it.\nwindow.MOYE_EXPORT_CSS = ' + JSON.stringify(css) + ';\n';
const target = new URL('../assets/content-style.js', import.meta.url);
if (process.argv.includes('--check')) {
  if (readFileSync(target, 'utf8') !== output) throw new Error('Export CSS is out of date. Run npm run sync-styles.');
  console.log('JavaScript syntax and export styles verified.');
} else {
  writeFileSync(target, output);
}
