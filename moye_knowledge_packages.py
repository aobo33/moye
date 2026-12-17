"""Portable Markdown packages. Read ZIP members in memory without extracting paths."""
import base64
import binascii
import hashlib
import io
import json
import re
import uuid
import zipfile
import zlib

from moye_knowledge import REVIEWERS, index_revision, now

MAX_ARCHIVE = 8 * 1024 * 1024
MAX_EXPANDED = 24 * 1024 * 1024
MAX_CARDS = 250


class KnowledgePackages:
    def __init__(self, knowledge):
        self.knowledge = knowledge
        self.require = knowledge.require

    def export(self, db, user, key, changes):
        space = self.knowledge.space(db, user, key)
        self.require(space['kind'] == 'industry' and not space['package_id'] and space['role'] in REVIEWERS,
                     403, '仅行业发布空间的负责人可以导出知识包。')
        changes = self.knowledge.string(changes, '版本说明', 3000, True)
        previous = db.execute('SELECT version FROM knowledge_exports WHERE space=?', (key,)).fetchone()
        version = previous['version'] + 1 if previous else 1
        cards = {}
        rows = db.execute("""
            SELECT c.id,v.version,v.data FROM knowledge_cards c JOIN knowledge_versions v ON v.card=c.id
            AND v.version=c.current WHERE c.space=? AND NOT c.archived ORDER BY c.id
            """, (key,))
        for row in rows:
            data = json.loads(row['data'])
            data['related'] = []
            data['sources'] = [{k: proof[k] for k in ('title', 'locator', 'excerpt')} for proof in data['sources']]
            cards[row['id']] = (data, row['version'])
        self.require(len(cards) <= MAX_CARDS and (cards or previous), 400, '首次发布需要 1–250 张已发布知识卡。')
        manifest = {'format': 1, 'id': key, 'version': version, 'name': space['name'], 'changes': changes,
                    'cards': []}
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_DEFLATED) as archive:
            for card, (data, revision) in cards.items():
                path = f'cards/{card}.md'
                rule = data.pop('rule').encode('utf-8')
                archive.writestr(path, rule)
                manifest['cards'].append({'id': card, 'revision': revision, 'path': path, 'metadata': data})
            archive.writestr('manifest.json', json.dumps(manifest, ensure_ascii=False, indent=2))
            self.require(sum(i.file_size for i in archive.infolist()) <= MAX_EXPANDED, 413, '知识包内容过大。')
        payload = buffer.getvalue()
        self.require(len(payload) <= MAX_ARCHIVE, 413, '知识包超过 8 MiB。')
        db.execute('INSERT INTO knowledge_exports VALUES(?,?) ON CONFLICT(space) DO UPDATE SET version=excluded.version',
                   (key, version))
        return {'filename': f'moye-{key[:8]}-v{version}.zip', 'archive': base64.b64encode(payload).decode()}

    def parse(self, db, user, raw):
        self.require(isinstance(raw, str) and len(raw) <= MAX_ARCHIVE * 4 // 3 + 4, 413, '知识包超过 8 MiB。')
        try:
            payload = base64.b64decode(raw, validate=True)
            with zipfile.ZipFile(io.BytesIO(payload)) as archive:
                infos = archive.infolist()
                names = {info.filename for info in infos}
                self.require(len(payload) <= MAX_ARCHIVE and len(infos) <= MAX_CARDS + 1 and
                             len(names) == len(infos) and sum(i.file_size for i in infos) <= MAX_EXPANDED,
                             400, '知识包大小或文件清单无效。')
                manifest = json.loads(archive.read('manifest.json'))
                package_id = manifest['id']
                version = manifest['version']
                self.require(manifest['format'] == 1 and isinstance(package_id, str) and
                             re.fullmatch(r'[0-9a-f]{32}', package_id) and type(version) is int and 0 < version < 2**31,
                             400, '知识包标识或版本无效。')
                name = self.knowledge.string(manifest['name'], '知识包名称', 100, True)
                changes = self.knowledge.string(manifest['changes'], '版本说明', 3000, True)
                self.require(isinstance(manifest['cards'], list), 400, '知识包卡片清单无效。')
                expected = {'manifest.json'}
                cards = {}
                for item in manifest['cards']:
                    key, path = item['id'], item['path']
                    self.require(isinstance(key, str) and re.fullmatch(r'[0-9a-f]{32}', key) and
                                 path == f'cards/{key}.md' and path not in expected, 400, '知识包卡片标识无效。')
                    expected.add(path)
                    raw_data = item['metadata']
                    data = self.knowledge.content({**raw_data, 'rule': archive.read(path).decode('utf-8'), 'related': []})
                    data['sources'] = self.knowledge.evidence(db, user, raw_data['sources'], documents=False)
                    self.knowledge.check_publication(data, 'industry')
                    self.require(type(item['revision']) is int and 0 < item['revision'] < 2**31, 400, '知识版本无效。')
                    data['package'] = {'id': package_id, 'version': version, 'card_version': item['revision']}
                    cards[key] = data
                self.require(expected == names, 400, '知识包包含未声明的文件。')
            return {'id': package_id, 'version': version, 'name': name, 'changes': changes,
                    'cards': cards, 'hash': hashlib.sha256(payload).hexdigest()}
        except (KeyError, AttributeError, OSError, RuntimeError, NotImplementedError, TypeError, ValueError,
                binascii.Error, zipfile.BadZipFile, zlib.error):
            raise self.knowledge.core.Problem(400, '无法读取知识包，请检查 ZIP 与清单格式。') from None

    def preview(self, db, user, raw):
        package = self.parse(db, user, raw)
        space = db.execute('SELECT * FROM knowledge_spaces WHERE owner=? AND package_id=?',
                           (user['id'], package['id'])).fetchone()
        previous = space['package_version'] if space else 0
        self.require(package['version'] > previous, 409, '已安装相同或更新的知识包。')
        existing = {}
        if space:
            existing = {row['package_card']: row for row in db.execute("""
                SELECT c.id,c.current,c.archived,c.package_card,v.data FROM knowledge_cards c
                JOIN knowledge_versions v ON v.card=c.id AND v.version=c.current WHERE c.space=?
                """, (space['id'],))}
        differences = []
        for key, data in package['cards'].items():
            old = existing.get(key)
            changed_fields = []
            if not old:
                change = 'added'
            elif old['archived']:
                change = 'restored'
            else:
                before = json.loads(old['data'])
                changed_fields = [k for k, v in data.items() if k != 'package' and before.get(k) != v]
                change = 'updated' if changed_fields else 'same'
            if change != 'same':
                differences.append({'title': data['title'], 'change': change, 'fields': changed_fields})
        for key, old in existing.items():
            if key not in package['cards'] and not old['archived']:
                differences.append({'title': json.loads(old['data'])['title'], 'change': 'withdrawn'})
        return ({k: package[k] for k in ('name', 'version', 'changes')} |
                {'previous': previous, 'differences': differences, 'preview': f"{previous}:{package['hash']}"},
                package, space, existing)

    def install(self, db, user, raw, preview):
        info, package, space, existing = self.preview(db, user, raw)
        self.require(info['preview'] == preview, 409, '知识包或已安装版本发生变化，请重新预览。')
        key = space['id'] if space else uuid.uuid4().hex
        db.execute("""
            INSERT INTO knowledge_spaces(id,kind,name,owner,package_id,package_version,package_hash)
            VALUES(?,'industry',?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,
            package_version=excluded.package_version,package_hash=excluded.package_hash
            """, (key, package['name'], user['id'], package['id'], package['version'], package['hash']))
        for external, data in package['cards'].items():
            old = existing.get(external)
            card = old['id'] if old else uuid.uuid4().hex
            revision = old['current'] + 1 if old else 1
            if not old:
                db.execute('INSERT INTO knowledge_cards(id,space,author,created,package_card) VALUES(?,?,?,?,?)',
                           (card, key, user['id'], now(), external))
            db.execute("""INSERT INTO knowledge_versions(card,version,status,data,author,reviewed_by,published_at)
                          VALUES(?,?,'published',?,?,?,?)""",
                       (card, revision, json.dumps(data, ensure_ascii=False), user['id'], user['id'], now()))
            index_revision(db, card, revision, data)
            db.execute('UPDATE knowledge_cards SET current=?,archived=0 WHERE id=?', (revision, card))
        for external, old in existing.items():
            if external not in package['cards']:
                db.execute('UPDATE knowledge_cards SET archived=1 WHERE id=?', (old['id'],))
        return self.knowledge.space(db, user, key)
