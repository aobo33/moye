"""Knowledge spaces, reviewed card revisions, evidence and feedback."""
import hashlib
import json
import re
import sqlite3
import unicodedata
import uuid
from datetime import date, datetime, timezone
from urllib.parse import urlencode

READ_SCOPE = 'knowledge:read'
SUBMIT_SCOPE = 'knowledge:submit'
FEEDBACK_SCOPE = 'knowledge:feedback'
EDITORS = {'owner', 'reviewer', 'editor'}
REVIEWERS = {'owner', 'reviewer'}
FIELD_LABELS = {'title':'知识标题', 'scenario':'适用场景', 'summary':'解决的问题', 'conditions':'适用条件',
                'rule':'判断方法', 'exceptions':'例外与人工复核条件', 'questions':'待确认问题',
                'cases':'验证案例', 'rule_key':'规则标识', 'effective_on':'生效日期', 'expires_on':'失效日期'}
FIELDS = {
    'title': 160, 'scenario': 100, 'summary': 800, 'conditions': 4000, 'rule': 16000,
    'exceptions': 4000, 'questions': 4000, 'cases': 6000, 'rule_key': 100,
}
SCHEMA = """
CREATE TABLE IF NOT EXISTS knowledge_spaces (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, owner TEXT NOT NULL,
    package_id TEXT, package_version INTEGER NOT NULL DEFAULT 0, package_hash TEXT,
    UNIQUE(owner, package_id));
CREATE TABLE IF NOT EXISTS knowledge_members (
    space TEXT NOT NULL, uid TEXT NOT NULL, role TEXT NOT NULL, PRIMARY KEY(space, uid));
CREATE TABLE IF NOT EXISTS knowledge_clients (
    space TEXT NOT NULL, uid TEXT NOT NULL, client TEXT NOT NULL, PRIMARY KEY(space, uid, client));
CREATE TABLE IF NOT EXISTS knowledge_client_filters (
    uid TEXT NOT NULL, client TEXT NOT NULL, PRIMARY KEY(uid, client));
CREATE TABLE IF NOT EXISTS knowledge_cards (
    id TEXT PRIMARY KEY, space TEXT NOT NULL, author TEXT NOT NULL, created INTEGER NOT NULL,
    current INTEGER, archived INTEGER NOT NULL DEFAULT 0, package_card TEXT,
    UNIQUE(space, package_card));
CREATE TABLE IF NOT EXISTS knowledge_versions (
    card TEXT NOT NULL, version INTEGER NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL,
    author TEXT NOT NULL, reviewed_by TEXT, review_note TEXT, published_at INTEGER,
    PRIMARY KEY(card, version));
CREATE TABLE IF NOT EXISTS knowledge_feedback (
    id TEXT PRIMARY KEY, card TEXT NOT NULL, version INTEGER NOT NULL, author TEXT NOT NULL, created INTEGER NOT NULL,
    outcome TEXT NOT NULL, note TEXT NOT NULL, result TEXT NOT NULL, resolution TEXT, resolved_by TEXT);
CREATE TABLE IF NOT EXISTS knowledge_indexed (card TEXT PRIMARY KEY, version INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS knowledge_exports (
    space TEXT PRIMARY KEY, version INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS knowledge_cards_space ON knowledge_cards(space);
CREATE INDEX IF NOT EXISTS knowledge_feedback_card ON knowledge_feedback(card, version);
CREATE INDEX IF NOT EXISTS knowledge_members_user ON knowledge_members(uid);
"""

CARD_COLUMNS = """c.id, c.space, c.author AS creator, c.current, c.archived, v.version, v.status,
                  v.data, v.review_note, v.published_at, s.name AS space_name, s.kind AS space_kind"""


def now():
    return int(datetime.now(timezone.utc).timestamp())


def today():
    return datetime.now(timezone.utc).date().isoformat()


def normalize(value):
    return unicodedata.normalize('NFKC', value).casefold().strip()


def terms(text):
    tokens = set()
    for word in re.findall(r'[\u3400-\u9fff]+|[^\W\u3400-\u9fff]+', normalize(text)):
        if re.fullmatch(r'[\u3400-\u9fff]+', word):
            tokens.update(word[i:i+2] for i in range(len(word) - 1))
            if len(word) == 1:
                tokens.add(word)
        else:
            tokens.add(word)
    return tokens


def passages(data):
    """Stable locations within one immutable revision; preserve the quoted text."""
    heading = data['title']
    fence = None
    first_heading = None
    for line_number, line in enumerate(data['rule'].splitlines()):
        stripped = line.strip()
        marker = re.match(r'^(`{3,}|~{3,})', stripped)
        if marker:
            if fence is None:
                fence = marker[1]
            elif stripped.startswith(fence) and not stripped.strip(fence[0]):
                fence = None
            continue
        if not fence and re.match(r'^#{1,6}\s+', stripped):
            heading = stripped.lstrip('#').strip()[:200]
            if first_heading is None:
                first_heading = (f'line-{line_number}-0', heading, stripped)
            continue
        if stripped:
            for offset in range(0, len(stripped), 800):
                yield f'line-{line_number}-{offset}', heading, stripped[offset:offset + 800]
    if first_heading:
        yield first_heading
    elif not data['rule'].strip('`~ \n\t\r'):
        yield 'line-0-0', heading, data['rule'][:800]
    for field in ('conditions', 'exceptions', 'cases', 'summary', 'questions'):
        value = data.get(field, '')
        for offset in range(0, len(value), 800):
            yield f'{field}-{offset}', FIELD_LABELS[field], value[offset:offset + 800]
    for index, proof in enumerate(data.get('sources', [])):
        value = proof['excerpt']
        for offset in range(0, len(value), 800):
            yield f'source-{index}-{offset}', proof.get('locator') or proof['title'], value[offset:offset + 800]


def index_revision(db, card, version, data):
    if not db.execute("SELECT 1 FROM sqlite_master WHERE name='knowledge_search'").fetchone():
        return
    db.execute('DELETE FROM knowledge_search WHERE card=?', (card,))
    heading_terms = terms(' '.join(data[k] for k in ('title', 'summary', 'scenario')))
    records = ((card, version, anchor, section, excerpt,
                ' '.join(sorted(heading_terms | terms(section) | terms(excerpt))))
               for anchor, section, excerpt in passages(data))
    db.executemany('INSERT INTO knowledge_search VALUES(?,?,?,?,?,?)', records)
    db.execute('INSERT OR REPLACE INTO knowledge_indexed VALUES(?,?)', (card, version))


def initialize_search(db):
    try:
        db.execute("""CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_search USING fts5(
                    card UNINDEXED, version UNINDEXED, anchor UNINDEXED, section UNINDEXED,
                    excerpt UNINDEXED, lexemes)""")
    except sqlite3.OperationalError as error:
        if 'no such module: fts5' in str(error).lower():
            return
        raise
    for card, version, raw in db.execute("""
            SELECT c.id, v.version, v.data FROM knowledge_cards c
            JOIN knowledge_versions v ON v.card=c.id AND v.version=c.current
            LEFT JOIN knowledge_indexed i ON i.card=c.id AND i.version=v.version
            WHERE i.card IS NULL"""):
        index_revision(db, card, version, json.loads(raw))


class Knowledge:
    def __init__(self, core, storage, base):
        self.core = core
        self.storage = storage
        self.base = base
        self.require = core.require

    def string(self, value, label, limit, required=False):
        self.require(isinstance(value, str) and len(value) <= limit and '\0' not in value
                     and not re.search(r'[\ud800-\udfff]', value), 400, f'{label}格式或长度无效。')
        value = value.strip()
        self.require(value or not required, 400, f'请填写{label}。')
        return value

    def personal(self, db, user):
        key = user['id']
        db.execute("INSERT OR IGNORE INTO knowledge_spaces(id, kind, name, owner) VALUES(?, 'personal', ?, ?)",
                   (key, '个人知识库', key))
        return key

    def space(self, db, user, key, client=None):
        self.require(isinstance(key, str) and re.fullmatch(r'[0-9a-f]{32}', key), 404, '找不到知识空间。')
        row = db.execute("""
            SELECT s.*, CASE WHEN s.owner=? THEN 'owner' ELSE m.role END AS role
            FROM knowledge_spaces s LEFT JOIN knowledge_members m ON m.space=s.id AND m.uid=?
            WHERE s.id=? AND (s.owner=? OR m.uid IS NOT NULL)
            """, (user['id'], user['id'], key, user['id'])).fetchone()
        self.require(row, 404, '找不到知识空间。')
        if client is not None and (row['kind'] != 'personal' or self.filtered(db, user, client)):
            granted = db.execute('SELECT 1 FROM knowledge_clients WHERE space=? AND uid=? AND client=?',
                                 (key, user['id'], client)).fetchone()
            self.require(granted, 404, '找不到知识空间。请在墨页向此 Agent 授权共享空间。')
        return dict(row)

    @staticmethod
    def filtered(db, user, client):
        return db.execute('SELECT 1 FROM knowledge_client_filters WHERE uid=? AND client=?',
                          (user['id'], client)).fetchone() is not None

    def spaces(self, db, user, client=None):
        self.personal(db, user)
        rows = db.execute("""
            SELECT s.id,s.kind,s.name,s.package_id,s.package_version,
                   CASE WHEN s.owner=? THEN 'owner' ELSE m.role END AS role
            FROM knowledge_spaces s LEFT JOIN knowledge_members m ON m.space=s.id AND m.uid=?
            WHERE (s.owner=? OR m.uid IS NOT NULL)
            AND (? IS NULL OR (s.kind='personal' AND ?) OR EXISTS(
                SELECT 1 FROM knowledge_clients g WHERE g.space=s.id AND g.uid=? AND g.client=?))
            ORDER BY s.kind='personal' DESC, s.name, s.id
            """, (user['id'], user['id'], user['id'], client, not self.filtered(db, user, client), user['id'], client))
        return [dict(row) for row in rows]

    def create_space(self, db, user, kind, name):
        self.require(kind in ('enterprise', 'industry'), 400, '空间类型无效。')
        if kind == 'industry':
            self.require(user['admin'], 403, '请由系统管理员创建行业发布空间。')
        name = self.string(name, '空间名称', 100, True)
        key = uuid.uuid4().hex
        db.execute('INSERT INTO knowledge_spaces(id,kind,name,owner) VALUES(?,?,?,?)', (key, kind, name, user['id']))
        return self.space(db, user, key)

    def members(self, db, user, key):
        space = self.space(db, user, key)
        self.require(space['role'] == 'owner' and space['kind'] != 'personal', 403, '仅空间所有者可以管理成员。')
        return [dict(row) for row in db.execute("""
            SELECT u.account,u.name,m.role FROM knowledge_members m JOIN users u ON u.id=m.uid
            WHERE m.space=? ORDER BY u.account
            """, (key,))]

    def set_member(self, db, user, key, account, role):
        self.members(db, user, key)
        account = self.string(account, '账号', 48, True)
        self.require(role in ('reader', 'editor', 'reviewer', 'remove'), 400, '成员角色无效。')
        member = db.execute('SELECT id FROM users WHERE account=? AND id<>?', (account, user['id'])).fetchone()
        self.require(member, 404, '找不到可添加的账号。')
        uid = member['id']
        if role == 'remove':
            db.execute('DELETE FROM knowledge_members WHERE space=? AND uid=?', (key, uid))
            db.execute('DELETE FROM knowledge_clients WHERE space=? AND uid=?', (key, uid))
        else:
            db.execute('INSERT INTO knowledge_members VALUES(?,?,?) ON CONFLICT(space,uid) DO UPDATE SET role=excluded.role',
                       (key, uid, role))
        return self.members(db, user, key)

    def connections(self, db, user, key):
        self.space(db, user, key)
        return [dict(row) for row in db.execute("""
            SELECT t.client AS id, CASE WHEN t.client='moye-knowledge-skill' THEN '墨页知识'
               ELSE COALESCE(json_extract(c.metadata,'$.client_name'),t.client) END AS name,
               EXISTS(SELECT 1 FROM knowledge_clients g WHERE g.space=? AND g.uid=t.uid AND g.client=t.client) OR (? AND NOT EXISTS(SELECT 1 FROM knowledge_client_filters f WHERE f.uid=t.uid AND f.client=t.client)) AS allowed,
               MAX((' '||t.scopes||' ') LIKE '% knowledge:read %') AS can_read
            FROM oauth_tokens t LEFT JOIN oauth_clients c ON t.client=c.id
            WHERE t.uid=? AND t.expires>? AND
              (' '||t.scopes||' ' LIKE '% knowledge:read %' OR
               ' '||t.scopes||' ' LIKE '% knowledge:submit %' OR ' '||t.scopes||' ' LIKE '% knowledge:feedback %')
            GROUP BY t.client ORDER BY name
            """, (key, key == user['id'], user['id'], now()))]

    def authorize_client(self, db, user, key, client, allowed):
        self.require(type(allowed) is bool and any(item['id'] == client for item in self.connections(db, user, key)),
                     400, '此 Agent 尚未获得知识权限。')
        if key == user['id']:
            db.execute('INSERT OR IGNORE INTO knowledge_client_filters VALUES(?,?)', (user['id'], client))
        args = (key, user['id'], client)
        if allowed:
            db.execute('INSERT OR IGNORE INTO knowledge_clients VALUES(?,?,?)', args)
        else:
            db.execute('DELETE FROM knowledge_clients WHERE space=? AND uid=? AND client=?', args)
        return self.connections(db, user, key)

    def content(self, body):
        self.require(isinstance(body, dict), 400, '知识卡内容格式无效。')
        kind = body.get('content_type', 'rule')
        self.require(kind in ('document', 'rule'), 400, '知识类型无效。')
        data = {field: self.string(body.get(field, ''), FIELD_LABELS[field],
                                   8 * 1024 * 1024 if field == 'rule' and kind == 'document' else limit,
                                   field == 'rule')
                for field, limit in FIELDS.items()}
        data['content_type'] = kind
        if not data['title']:
            data['title'] = data['rule'].partition('\n')[0].lstrip('# ').strip()[:160] or '未命名经验'
        for field in ('effective_on', 'expires_on'):
            value = self.string(body.get(field, ''), FIELD_LABELS[field], 10)
            if value:
                self.require(re.fullmatch(r'\d{4}-\d{2}-\d{2}', value), 400, '日期格式应为 YYYY-MM-DD。')
                try:
                    date.fromisoformat(value)
                except ValueError:
                    raise self.core.Problem(400, '请输入有效日期。') from None
            data[field] = value
        self.require(not data['effective_on'] or not data['expires_on'] or data['effective_on'] <= data['expires_on'],
                     400, '失效日期不能早于生效日期。')
        refs = body.get('related', [])
        self.require(isinstance(refs, list) and len(refs) <= 10, 400, '关联知识格式无效。')
        data['related'] = []
        for ref in refs:
            self.require(isinstance(ref, dict) and isinstance(ref.get('id'), str)
                         and re.fullmatch(r'[0-9a-f]{32}', ref['id']) and type(ref.get('version')) is int
                         and 0 < ref['version'] <= 2**31 - 1, 400, '关联知识需指定卡片及版本。')
            data['related'].append({'id': ref['id'], 'version': ref['version']})
        return data

    def evidence(self, db, user, sources, *, documents=True, previous=()):
        self.require(isinstance(sources, list) and len(sources) <= 12, 400, '最多可添加十二条来源证据。')
        result = []
        for item in sources:
            self.require(isinstance(item, dict), 400, '证据格式无效。')
            excerpt = self.string(item.get('excerpt', ''), '来源摘录', 4000, True)
            locator = self.string(item.get('locator', ''), '章节或位置', 200)
            doc_id = self.string(item.get('document_id', ''), '文档 ID', 128)
            title = self.string(item.get('title', ''), '来源标题', 255, not doc_id)
            if doc_id:
                self.require(documents, 403, '读取原文需要文档读取权限。')
                matches = self.storage.document(db, user, doc_id, None, None)
                self.require(len(matches) == 1, 404, '找不到唯一的服务端来源文档。')
                doc = matches[0][2]
                version = self.storage.version(doc)
                self.require(not item.get('document_version') or item['document_version'] == version,
                             409, '来源已修改，请重新核对摘录。')
                self.require(excerpt in doc['content'], 400, '摘录需与来源文档原文一致。')
                result.append({'title': doc['title'], 'locator': locator, 'excerpt': excerpt,
                               'document_id': doc_id, 'document_version': version, 'owner': user['id']})
            else:
                proof = {'title': title, 'locator': locator, 'excerpt': excerpt}
                retained = next((old for old in previous if old.get('owner') and
                                 all(old.get(key) == value for key, value in proof.items())), None)
                result.append(retained or proof)
        return result

    def identifier(self, key, message):
        self.require(isinstance(key, str) and re.fullmatch(r'[0-9a-f]{32}', key), 404, message)

    def row(self, db, key, version=None):
        self.identifier(key, '找不到知识卡。')
        self.require(version is None or type(version) is int and 0 < version < 2**31, 400, '知识版本无效。')
        return db.execute(f"""
            SELECT {CARD_COLUMNS} FROM knowledge_cards c JOIN knowledge_spaces s ON s.id=c.space
            JOIN knowledge_versions v ON v.card=c.id
            WHERE c.id=? AND v.version=COALESCE(?,c.current)
            """, (key, version)).fetchone()

    def availability(self, row, data):
        if row['archived']:
            return 'archived'
        if row['version'] != row['current']:
            return 'superseded'
        day = today()
        if data['effective_on'] and data['effective_on'] > day:
            return 'scheduled'
        if data['expires_on'] and data['expires_on'] < day:
            return 'expired'
        return 'active'

    def link(self, key, version):
        return self.base + '/?' + urlencode({'knowledge': key, 'version': version})

    def source_versions(self, db, owner, cache):
        if owner not in cache:
            source = db.execute('SELECT * FROM users WHERE id=?', (owner,)).fetchone()
            cache[owner] = {}
            if source:
                try:
                    for _, _, doc, _ in self.storage.entries(db, source, unavailable=[]):
                        cache[owner][doc['id']] = self.storage.version(doc)
                except (self.core.Problem, OSError, ValueError):
                    pass
        return cache[owner]

    def output(self, db, user, row, client=None, *, full=True, documents=True, source_cache=None):
        raw = json.loads(row['data'])
        data = dict(raw)
        if not full:
            data = {name: raw[name] for name in ('title', 'scenario', 'summary', 'conditions',
                                                  'rule_key', 'effective_on', 'expires_on')}
        else:
            data['sources'] = []
            for item in raw['sources']:
                proof = {k: item[k] for k in ('title', 'locator', 'excerpt')}
                if item.get('document_id'):
                    own_source = documents and item.get('owner') == user['id']
                    if own_source or source_cache is not None:
                        cache = source_cache if source_cache is not None else {}
                        current = self.source_versions(db, item['owner'], cache).get(item['document_id'])
                        if source_cache is not None:
                            proof['changed'] = current != item['document_version']
                        if own_source and current:
                            proof['document_id'] = item['document_id']
                            proof['document_version'] = item['document_version']
                            proof['url'] = self.base + '/?' + urlencode({'doc': item['document_id']})
                data['sources'].append(proof)
            data['related'] = []
            for ref in raw['related']:
                linked = self.row(db, ref['id'], ref['version'])
                if linked and linked['status'] == 'published':
                    try:
                        self.space(db, user, linked['space'], client)
                    except self.core.Problem:
                        continue
                    data['related'].append({**ref, 'url': self.link(ref['id'], ref['version']),
                                            'title': json.loads(linked['data'])['title']})
        return {**data, 'content_type': raw.get('content_type', 'rule'), 'id': row['id'], 'space_id': row['space'], 'space_name': row['space_name'],
                'space_kind': row['space_kind'], 'version': row['version'], 'status': row['status'],
                'availability': self.availability(row, raw) if row['status'] == 'published' else row['status'],
                'can_edit': row['creator'] == user['id'],
                'published_at': row['published_at'], 'review_note': row['review_note'],
                'url': self.link(row['id'], row['version'])}

    def get(self, db, user, key, version=None, client=None, documents=True):
        row = self.row(db, key, version)
        self.require(row, 404, '找不到知识版本。')
        space = self.space(db, user, row['space'], client)
        self.require(row['status'] == 'published' or (client is None and
                     (space['role'] in REVIEWERS or row['creator'] == user['id'])), 404, '找不到已发布知识版本。')
        return self.output(db, user, row, client, documents=documents, source_cache={} if client is None and
                           (space['role'] in REVIEWERS or row['creator'] == user['id']) else None)

    def submit(self, db, user, key, body, client=None, documents=True):
        self.personal(db, user)
        space = self.space(db, user, key, client)
        self.require(space['role'] in EDITORS and not space['package_id'], 403, '此空间只读或你无投稿权限。')
        data = self.content(body)
        for ref in data['related']:
            linked = self.get(db, user, ref['id'], ref['version'], client, documents=False)
            self.require(linked['status'] == 'published', 400, '关联知识需引用已发布版本。')
        previous = ()
        card = body.get('card_id')
        if card is not None:
            self.identifier(card, '找不到知识卡。')
            original = db.execute('SELECT * FROM knowledge_cards WHERE id=? AND space=?', (card, key)).fetchone()
            self.require(original, 404, '找不到知识卡。')
            self.require(not original['archived'] and (space['role'] in REVIEWERS or original['author'] == user['id']),
                         403, '此卡片已归档或你无修改权限。')
            latest = db.execute('SELECT version,status,author,data FROM knowledge_versions WHERE card=? ORDER BY version DESC LIMIT 1',
                                (card,)).fetchone()
            self.require(type(body.get('base_version')) is int and body['base_version'] == latest['version'],
                         409, '知识版本已变化，请重新加载。')
            self.require(latest['status'] != 'pending' or space['role'] in REVIEWERS or latest['author'] == user['id'],
                         409, '知识正在审核。')
            if latest['status'] in ('draft', 'pending'):
                db.execute("UPDATE knowledge_versions SET status='withdrawn' WHERE card=? AND version=?",
                           (card, latest['version']))
            version = latest['version'] + 1
            previous = json.loads(latest['data'])['sources']
        else:
            card = uuid.uuid4().hex
            db.execute('INSERT INTO knowledge_cards(id,space,author,created) VALUES(?,?,?,?)',
                       (card, key, user['id'], now()))
            version = 1
        data['sources'] = self.evidence(db, user, body.get('sources', []), documents=documents, previous=previous)
        status = 'pending' if client is not None or body.get('submit_for_review') is True else 'draft'
        db.execute('INSERT INTO knowledge_versions(card,version,status,data,author) VALUES(?,?,?,?,?)',
                   (card, version, status, json.dumps(data, ensure_ascii=False), user['id']))
        return self.output(db, user, self.row(db, card, version), client, documents=documents)

    def contribute(self, db, user, key, version, target, body):
        row = self.row(db, key, version)
        self.require(row and row['status'] == 'published', 404, '请选择已发布的知识版本。')
        source = self.space(db, user, row['space'])
        dest = self.space(db, user, target)
        path = (source['kind'], dest['kind'])
        self.require(path in (('personal', 'enterprise'), ('enterprise', 'industry')), 400, '请选择上一级知识空间。')
        self.require(source['role'] in REVIEWERS, 403, '请由来源知识负责人贡献。')
        indexes = body.get('evidence_indexes', [])
        original = json.loads(row['data'])['sources']
        self.require(isinstance(indexes, list) and all(type(i) is int and 0 <= i < len(original) for i in indexes),
                     400, '证据选择无效。')
        chosen = [{k: original[i][k] for k in ('title', 'locator', 'excerpt')} for i in dict.fromkeys(indexes)]
        edited = body.get('sources', [])
        self.require(isinstance(edited, list), 400, '证据格式无效。')
        self.require(dest['kind'] != 'industry' or (not chosen and body.get('sanitized') is True),
                     400, '行业投稿请提供脱敏内容和证据。')
        self.require(all(isinstance(item, dict) and not item.get('document_id') for item in edited), 400, '请提供可共享的证据摘录。')
        return self.submit(db, user, target, {**body, 'card_id': None, 'sources': [*chosen, *edited],
                                               'related': [], 'submit_for_review': True})

    def check_publication(self, data, space_kind):
        if data.get('content_type', 'rule') != 'rule' or space_kind == 'personal':
            return
        missing = [FIELD_LABELS[k] for k in ('conditions', 'exceptions', 'cases') if not data[k]]
        if not data['sources']:
            missing.append('来源证据')
        self.require(not missing, 400, '发布正式规则请补充' + '、'.join(missing) + '。')

    def review(self, db, user, key, version, action, note):
        row = self.row(db, key, version)
        self.require(row, 404, '找不到待审核版本。')
        space = self.space(db, user, row['space'])
        self.require(space['role'] in REVIEWERS and not space['package_id'], 403, '仅空间负责人可以审核。')
        self.require(row['status'] in ('pending', 'draft') and not row['archived'], 409, '此版本已处理。')
        self.require(action in ('publish', 'reject'), 400, '审核操作无效。')
        note = self.string(note, '审核意见', 2000, action == 'reject' or space['kind'] != 'personal')
        if action == 'publish':
            data = json.loads(row['data'])
            self.check_publication(data, space['kind'])
            index_revision(db, key, version, data)
            db.execute('UPDATE knowledge_cards SET current=? WHERE id=?', (version, key))
        status = 'published' if action == 'publish' else 'rejected'
        db.execute('UPDATE knowledge_versions SET status=?,reviewed_by=?,review_note=?,published_at=? WHERE card=? AND version=?',
                   (status, user['id'], note, now() if action == 'publish' else None, key, version))
        return self.get(db, user, key, version)

    def archive(self, db, user, key, version):
        row = self.row(db, key)
        self.require(row and row['version'] == version, 409, '当前版本已变化。')
        space = self.space(db, user, row['space'])
        self.require(space['role'] in REVIEWERS and not space['package_id'], 403, '仅空间负责人可以归档。')
        db.execute('UPDATE knowledge_cards SET archived=1 WHERE id=?', (key,))
        return self.get(db, user, key, version)

    def history(self, db, user, key):
        self.identifier(key, '找不到知识卡。')
        card = db.execute('SELECT space,author FROM knowledge_cards WHERE id=?', (key,)).fetchone()
        self.require(card, 404, '找不到知识卡。')
        role = self.space(db, user, card['space'])['role']
        return [dict(row) for row in db.execute("""
            SELECT version,status,published_at FROM knowledge_versions WHERE card=?
            AND (? OR status='published') ORDER BY version DESC
            """, (key, role in REVIEWERS or card['author'] == user['id']))]

    def search(self, db, user, query='', key=None, scenario='', limit=20, client=None, include_inactive=False):
        query = self.string(query, '搜索词', 400)
        scenario = normalize(self.string(scenario, '适用场景', 100))
        self.require(type(limit) is int and 1 <= limit <= 100, 400, '查询条数应为 1–100。')
        spaces = [self.space(db, user, key, client)] if key else self.spaces(db, user, client)
        words = terms(query) - {'是否','怎么','如何','需要','什么','这个','请问','可以','我们'}
        normalized_query = normalize(query)
        indexed = words and db.execute("SELECT 1 FROM sqlite_master WHERE name='knowledge_search'").fetchone()
        fts_query = ' OR '.join('"' + word.replace('"', '""') + '"' for word in sorted(words))
        groups = {}
        ranked = []
        inactive = set()
        active_count = 0
        for space in spaces:
            matches = {}
            if indexed:
                for hit in db.execute("""
                        SELECT p.card,p.anchor,p.section,p.excerpt FROM knowledge_search p
                        JOIN knowledge_cards c ON c.id=p.card AND c.current=p.version
                        WHERE c.space=? AND knowledge_search MATCH ? ORDER BY p.rowid""", (space['id'], fts_query)):
                    matches.setdefault(hit['card'], []).append((hit['anchor'], hit['section'], hit['excerpt']))
            rows = db.execute(f"""
                SELECT {CARD_COLUMNS} FROM knowledge_cards c JOIN knowledge_spaces s ON s.id=c.space
                JOIN knowledge_versions v ON v.card=c.id AND v.version=c.current WHERE c.space=?
                """, (space['id'],))
            for row in rows:
                data = json.loads(row['data'])
                status = self.availability(row, data)
                if status == 'active':
                    active_count += 1
                if scenario and scenario not in normalize(data['scenario']):
                    continue
                group = normalize(data['rule_key'])
                if group and status == 'active':
                    groups.setdefault(group, []).append((row, data))
                heading = ' '.join(data[name] for name in ('title', 'scenario', 'summary'))
                title_hits = words & terms(heading) if words else set()
                best = None
                best_score = -1
                candidates = matches.get(row['id'], []) if indexed else passages(data)
                for anchor, section, excerpt in candidates:
                    score = 0
                    if words:
                        score = 3 * len(words & terms(excerpt)) + len(words & terms(section))
                        if normalized_query in normalize(excerpt):
                            score += 20
                    if score > best_score:
                        best_score = score
                        best = {'passage': anchor, 'section': section, 'excerpt': excerpt}
                    if not query:
                        break
                if best is None or (query and not (title_hits or best_score > 0)):
                    continue
                if status != 'active' and not include_inactive:
                    inactive.add(status)
                    continue
                ranked.append((best_score + 2 * len(title_hits), row, best))
        ranked.sort(key=lambda item: (item[0], item[1]['published_at'] or 0, item[1]['id']), reverse=True)
        results = []
        for _, row, match in ranked[:limit]:
            entry = self.output(db, user, row, client, full=False)
            if match:
                entry['citation'] = {**match, 'url': entry['url'] + '&' + urlencode({'passage': match['passage']})}
            entry['exceptions'] = json.loads(row['data'])['exceptions']
            alternatives = groups.get(normalize(entry['rule_key']), [])
            entry['potential_conflicts'] = [
                {'id': other['id'], 'version': other['version'], 'title': data['title'],
                 'space_name': other['space_name'], 'url': self.link(other['id'], other['version'])}
                for other, data in alternatives if other['id'] != row['id']][:10]
            results.append(entry)
        reason = '' if results else ('no_spaces' if not spaces else 'no_active_content' if not active_count else 'no_match')
        return {'results': results, 'inactive_matches': sorted(inactive), 'empty_reason': reason}

    def feedback(self, db, user, key, version, outcome, note, result, client=None):
        row = self.row(db, key, version)
        self.require(row and row['status'] == 'published', 404, '找不到可反馈的发布版本。')
        self.space(db, user, row['space'], client)
        self.require(outcome in ('accepted', 'adjusted', 'rejected', 'counterexample'), 400, '请选择反馈类型。')
        note = self.string(note, '反馈原因', 4000, True)
        result = self.string(result, '业务结果', 4000)
        feedback_id = uuid.uuid4().hex
        db.execute('INSERT INTO knowledge_feedback(id,card,version,author,created,outcome,note,result) VALUES(?,?,?,?,?,?,?,?)',
                   (feedback_id, key, version, user['id'], now(), outcome, note, result))
        return {'id': feedback_id, 'card_id': key, 'version': version}

    def resolve(self, db, user, key, resolution):
        self.require(isinstance(key, str) and re.fullmatch(r'[0-9a-f]{32}', key), 404, '找不到反馈。')
        row = db.execute('SELECT f.resolution,c.space FROM knowledge_feedback f JOIN knowledge_cards c ON c.id=f.card WHERE f.id=?',
                         (key,)).fetchone()
        self.require(row, 404, '找不到反馈。')
        self.require(self.space(db, user, row['space'])['role'] in REVIEWERS, 403, '仅空间负责人可处理反馈。')
        self.require(row['resolution'] is None, 409, '反馈已处理。')
        resolution = self.string(resolution, '处理结论', 4000, True)
        db.execute('UPDATE knowledge_feedback SET resolution=?,resolved_by=? WHERE id=?', (resolution, user['id'], key))
        return {'id': key, 'resolution': resolution}

    def inbox(self, db, user):
        drafts, feedback, sources = [], [], []
        source_cache = {}
        for space in self.spaces(db, user):
            reviewer = space['role'] in REVIEWERS
            for row in db.execute(f"""
                SELECT {CARD_COLUMNS} FROM knowledge_cards c JOIN knowledge_spaces s ON s.id=c.space
                JOIN knowledge_versions v ON v.card=c.id
                WHERE c.space=? AND NOT c.archived AND (? OR c.author=?)
                AND ((v.status IN ('draft','pending','rejected') AND
                      v.version=(SELECT MAX(version) FROM knowledge_versions WHERE card=c.id)) OR v.version=c.current)
                ORDER BY c.created DESC
                """, (space['id'], reviewer, user['id'])):
                if row['status'] != 'published':
                    drafts.append(self.output(db, user, row, full=False))
                elif any(item.get('owner') for item in json.loads(row['data'])['sources']):
                    card = self.output(db, user, row, source_cache=source_cache)
                    if any(proof.get('changed') for proof in card['sources']):
                        sources.append(card)
            feedback.extend(dict(row) for row in db.execute("""
                SELECT f.id,f.card AS card_id,f.version,f.outcome,f.note,f.result,f.resolution,
                       json_extract(v.data,'$.title') AS title, ? AS can_resolve
                FROM knowledge_feedback f JOIN knowledge_cards c ON c.id=f.card
                JOIN knowledge_versions v ON v.card=f.card AND v.version=f.version
                WHERE c.space=? AND (? OR f.author=?) ORDER BY f.created DESC LIMIT 100
                """, (reviewer, space['id'], reviewer, user['id'])))
        return {'drafts': drafts, 'feedback': feedback, 'sources': sources}

    def api(self, db, user, route, method, body, query):
        from moye_knowledge_packages import KnowledgePackages

        if method == 'GET':
            if route == 'spaces':
                return {'spaces': self.spaces(db, user)}
            if route == 'cards':
                q, key, scenario = query.get('q', ''), query.get('space'), query.get('scenario', '')
                result = self.search(db, user, q, key, scenario, include_inactive=True, limit=100)
                result['drafts'] = []
                for row in db.execute(f"""
                    SELECT {CARD_COLUMNS} FROM knowledge_cards c JOIN knowledge_spaces s ON s.id=c.space
                    JOIN knowledge_versions v ON v.card=c.id
                    LEFT JOIN knowledge_members m ON m.space=s.id AND m.uid=?
                    WHERE (s.owner=? OR (m.role IS NOT NULL AND (m.role='reviewer' OR c.author=?)))
                    AND NOT c.archived AND (? IS NULL OR c.space=?) AND v.status IN ('draft','pending','rejected')
                    AND v.version=(SELECT MAX(version) FROM knowledge_versions WHERE card=c.id)
                    ORDER BY c.created DESC
                    """, (user['id'], user['id'], user['id'], key, key)):
                    data = json.loads(row['data'])
                    if (not scenario or normalize(scenario) in normalize(data['scenario'])) and (
                        not q or normalize(q) in normalize(data['title'] + ' ' + data['rule'])):
                        result['drafts'].append(self.output(db, user, row, full=False))
                return result
            if route == 'card':
                card = self.get(db, user, query.get('id'), int(query['version']) if query.get('version') else None)
                if query.get('passage'):
                    card['citation'] = next(({'section': heading, 'excerpt': excerpt} for anchor, heading, excerpt
                                             in passages(card) if anchor == query['passage']), None)
                return card
            if route == 'source':
                self.string(query.get('document_id'), '文档 ID', 128, True)
                docs = self.storage.document(db, user, query.get('document_id'), None, None)
                self.require(len(docs) == 1, 404, '找不到来源文档。')
                return {'version': self.storage.version(docs[0][2])}
            if route == 'trial':
                client = query.get('client', '')
                self.require(any(item['id'] == client for item in self.connections(db, user, user['id'])),
                             403, '请选择已授权知识检索的连接。')
                self.require(db.execute("SELECT 1 FROM oauth_tokens WHERE uid=? AND client=? AND expires>? AND "
                                        "(' '||scopes||' ') LIKE '% knowledge:read %'",
                                        (user['id'], client, now())).fetchone(), 403, '此连接没有知识读取权限。')
                return self.search(db, user, query.get('q', ''), client=client, limit=5)
            if route == 'history':
                return {'versions': self.history(db, user, query.get('id'))}
            if route == 'inbox':
                return self.inbox(db, user)
            if route == 'members':
                return {'members': self.members(db, user, query.get('space'))}
            if route == 'connections':
                return {'clients': self.connections(db, user, query.get('space'))}
        if method == 'POST':
            key = body.get('space_id')
            card = body.get('card_id')
            version = body.get('version')
            if route == 'spaces':
                return self.create_space(db, user, body.get('kind'), body.get('name'))
            if route == 'members':
                return {'members': self.set_member(db, user, key, body.get('account'), body.get('role'))}
            if route == 'connections':
                return {'clients': self.authorize_client(db, user, key, body.get('client_id'), body.get('allowed'))}
            if route == 'submit':
                if body.get('publish_now') is True:
                    self.require(self.space(db, user, key)['kind'] == 'personal', 403, '共享知识请提交审核。')
                    draft = self.submit(db, user, key, body)
                    return self.review(db, user, draft['id'], draft['version'], 'publish', '')
                return self.submit(db, user, key, body)
            if route in ('contribute', 'review', 'archive', 'feedback'):
                self.require(type(version) is int and 0 < version <= 2**31 - 1, 400, '知识版本无效。')
                if route == 'contribute':
                    return self.contribute(db, user, card, version, key, body)
                if route == 'review':
                    return self.review(db, user, card, version, body.get('action'), body.get('note', ''))
                if route == 'archive':
                    return self.archive(db, user, card, version)
                return self.feedback(db, user, card, version, body.get('outcome'), body.get('note'), body.get('result', ''))
            if route == 'resolve':
                return self.resolve(db, user, body.get('id'), body.get('resolution'))
            packages = KnowledgePackages(self)
            if route == 'packages/export':
                return packages.export(db, user, key, body.get('changes'))
            if route == 'packages/preview':
                return packages.preview(db, user, body.get('archive'))[0]
            if route == 'packages/import':
                return packages.install(db, user, body.get('archive'), body.get('preview'))
        raise self.core.Problem(404, '知识接口不存在。')
