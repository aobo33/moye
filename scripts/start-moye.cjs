const {existsSync} = require('node:fs');
const {spawn} = require('node:child_process');
const path = require('node:path');

const directory = path.resolve(__dirname, '..');
const virtualPython = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python';
const python = process.env.MOYE_PYTHON || (existsSync(path.join(directory, virtualPython))
  ? path.join(directory, virtualPython) : 'python3.12');
const server = spawn(python, ['server.py', ...process.argv.slice(2)], {cwd:directory, stdio:'inherit'});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal));
server.on('error', () => {
  console.error('请先为墨页安装 Python 3.12、Node.js 24 LTS 和项目依赖。');
  process.exitCode = 1;
});
server.on('exit', (status, signal) => { process.exitCode = status ?? (signal === 'SIGINT' ? 130 : 143); });
