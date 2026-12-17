const {existsSync} = require('node:fs');
const {spawn} = require('node:child_process');
const path = require('node:path');

const directory = path.resolve(__dirname, '..');

function findPython() {
  if (process.env.MOYE_PYTHON) return process.env.MOYE_PYTHON;
  const virtualPython = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python';
  const candidate = path.join(directory, virtualPython);
  if (existsSync(candidate)) return candidate;
  return process.platform === 'win32' ? 'python' : 'python3.12';
}

module.exports = {findPython};

if (require.main === module) {
  const server = spawn(findPython(), ['server.py', ...process.argv.slice(2)], {cwd:directory, stdio:'inherit'});
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal));
  server.on('error', () => {
    console.error('请先为墨页安装 Python 3.12、Node.js 24 LTS 和项目依赖。');
    process.exitCode = 1;
  });
  server.on('exit', (status, signal) => { process.exitCode = status ?? (signal === 'SIGINT' ? 130 : 143); });
}
