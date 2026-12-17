"""Build the downloadable WorkBuddy and portable Agent Skills packages."""
from pathlib import Path
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
SKILL = ROOT / 'skills' / 'moye'
PORTABLE_FIELDS = {'name', 'description'}


def portable(text):
    _, metadata, instructions = text.split('---', 2)
    lines = metadata.strip().splitlines()
    header = [line for line in lines if line.partition(':')[0] in PORTABLE_FIELDS]
    header += ['metadata:'] + ['  ' + line for line in lines if line.partition(':')[0] in {'author', 'version'}]
    examples = []
    for line in lines:
        if line.startswith('examples_zh:'):
            examples.extend(['### 中文', ''])
        elif line.startswith('examples_en:'):
            examples.extend(['', '### English', ''])
        elif line.startswith('  - '):
            examples.append(line.strip())
    descriptions = [line.split(': ', 1)[1].strip('"') for line in lines
                    if line.startswith(('description_zh:', 'description_en:'))]
    public_copy = '\n\n'.join(descriptions) + '\n\n## 示例\n\n' + '\n'.join(examples)
    return '---\n' + '\n'.join(header) + '\n---' + instructions.rstrip() + '\n\n' + public_copy + '\n'


def package(path, manifest):
    with ZipFile(path, 'w', compression=ZIP_DEFLATED) as archive:
        for name, content in [('SKILL.md', manifest.encode()), ('scripts/moye.py', (SKILL / 'scripts/moye.py').read_bytes())]:
            item = ZipInfo('moye/' + name)
            item.compress_type = ZIP_DEFLATED
            item.external_attr = (0o100644 << 16)
            archive.writestr(item, content)


if __name__ == '__main__':
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'dist'
    out.mkdir(parents=True, exist_ok=True)
    source = (SKILL / 'SKILL.md').read_text(encoding='utf-8')
    package(out / 'moye-skill-workbuddy.zip', source)
    package(out / 'moye-skill.zip', portable(source))
    print(out.resolve())
