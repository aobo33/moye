"""One revocable capability per cloud document. Never accept a recipient-supplied owner or document ID."""
import re
import secrets
import time

SCHEMA = """
CREATE TABLE IF NOT EXISTS document_shares (
    uid TEXT NOT NULL, document_id TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE, permission TEXT NOT NULL,
    days INTEGER NOT NULL, expires INTEGER,
    PRIMARY KEY(uid, document_id)
);
"""
INVALID = '分享链接已失效'


def remove_missing(db, uid, workspace):
    # A document moved out of the cloud must not revive a link if moved back later.
    ids = {doc['id'] for doc in workspace['documents']}
    removed = [(uid, row[0]) for row in db.execute(
        'SELECT document_id FROM document_shares WHERE uid=?', (uid,)) if row[0] not in ids]
    db.executemany('DELETE FROM document_shares WHERE uid=? AND document_id=?', removed)


def manage(storage, db, user, base, method, document_id, body):
    check = storage.core.require
    check(isinstance(document_id, str) and 0 < len(document_id) <= 128, 400, '请选择云盘文档。')
    key = (user['id'], document_id)
    now = int(time.time())
    share = db.execute('SELECT * FROM document_shares WHERE uid=? AND document_id=?', key).fetchone()
    if share and share['expires'] is not None and share['expires'] <= now:
        db.execute('DELETE FROM document_shares WHERE uid=? AND document_id=?', key)
        share = None

    def describe(row):
        return {'permission': row['permission'], 'days': row['days'], 'expires': row['expires'],
                'url': base + '/share#' + row['token']}

    if method == 'GET':
        return {'share': describe(share) if share else None}
    if method == 'POST':
        check(not share, 409, '已有有效分享，请重新打开分享设置。')
        docs = storage.cloud_snapshot(user)['workspace']['documents']
        check(any(d['id'] == document_id for d in docs), 404, '找不到这篇云盘文档。')
    else:
        check(share and body.get('token') == share['token'], 409, '分享已变更，请重新打开分享设置。')
        if method == 'DELETE':
            db.execute('DELETE FROM document_shares WHERE uid=? AND document_id=?', key)
            return {'share': None}
    permission, days = body.get('permission'), body.get('days')
    check(permission in ('view', 'edit') and type(days) is int and days in (1, 7, 30, 0),
          400, '请选择有效的权限和有效期。')
    expires = share['expires'] if share and share['days'] == days else (now + days * 86400 if days else None)
    token = share['token'] if share else secrets.token_urlsafe(32)
    db.execute('''INSERT INTO document_shares(uid,document_id,token,permission,days,expires)
                  VALUES(?,?,?,?,?,?) ON CONFLICT(uid,document_id) DO UPDATE SET
                  token=excluded.token,permission=excluded.permission,days=excluded.days,expires=excluded.expires''',
               (*key, token, permission, days, expires))
    return {'share': describe(dict(token=token, permission=permission, days=days, expires=expires))}


def access(storage, db, method, headers, body):
    core = storage.core
    token = headers.get('X-Moye-Share', '')
    core.require(method in ('GET', 'PUT'), 405, '不支持该操作。')
    core.require(re.fullmatch(r'[A-Za-z0-9_-]{43}', token), 404, INVALID)
    row = db.execute('''SELECT u.id,u.account,s.document_id,s.permission,s.expires
                        FROM document_shares s JOIN users u ON s.uid=u.id
                        WHERE s.token=? AND (s.expires IS NULL OR s.expires>?)''',
                     (token, int(time.time()))).fetchone()
    core.require(row, 404, INVALID)
    if method == 'PUT':
        core.require(row['permission'] == 'edit', 403, '当前分享仅允许查看，无法保存修改。')
        core.require(set(body) == {'version', 'content'} and isinstance(body['content'], str)
                     and isinstance(body['version'], str), 400, '仅允许修改文档正文。')
        storage.document_size(body['content'])
        snapshot = storage.cloud_snapshot(row)
    else:
        # Polling a share must not read any other document bodies.
        snapshot = core.workspace_get(core.DATA / 'doc' / row['account'], core.DATA / 'versions' / row['id'],
                                      only_document=row['document_id'])
    docs = (snapshot['workspace'] or {}).get('documents', [])
    doc = next((d for d in docs if d['id'] == row['document_id']), None)
    core.require(doc, 404, INVALID)
    version = storage.version(doc)
    result = {'permission': row['permission'], 'expires': row['expires'], 'version': version}
    if method == 'PUT':
        core.require(body['version'] == version, 409, '文档已有新版本，当前修改尚未保存。')
        if doc['content'] != body['content']:
            core.limit_requests(db, 'share-write:' + core.token_key(token), 60, 60)
            doc.update(content=body['content'], updatedAt=int(time.time() * 1000))
            result['version'] = storage.version(doc)
            storage.save(db, row, 'cloud', snapshot)
    elif headers.get('X-Moye-Version') != version:
        result.update(title=doc['title'], content=doc['content'])
    return result
