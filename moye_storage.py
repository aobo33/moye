"""Shared server storage for the editor and MCP tools."""
import hashlib
import json
import re
import shutil
import time
import unicodedata
import uuid
from contextlib import suppress
from pathlib import Path


def normalized(value):
    return unicodedata.normalize('NFC', value).casefold()


def empty_workspace(folder=None):
    return {
        'version': 1, 'theme': 'light', 'folders': [folder] if folder else [], 'documents': [],
        'activeFolderId': folder['id'] if folder else None, 'activeId': None, 'collapsedFolderIds': [],
    }


class Storage:
    def __init__(self, core, roots):
        self.core = core
        self.roots = {}
        for alias, entry in roots.items():
            path = Path(entry['path'])
            if not re.fullmatch(r'[a-zA-Z0-9_-]{1,48}', alias) or not path.is_absolute():
                raise ValueError('服务器本地根目录必须配置有效别名和绝对路径。')
            path = path.resolve()
            if any(path == protected or protected in path.parents or path in protected.parents
                   for protected in (core.ROOT, core.DATA)):
                raise ValueError('服务器本地根目录需独立于源码及账号数据目录。')
            users = entry['users']
            if not isinstance(users, list) or not all(re.fullmatch(r'[0-9a-f]{32}', item) for item in users):
                raise ValueError('服务器本地根目录授权须使用墨页用户 ID。')
            self.roots[alias] = (path, frozenset(users))

    def root_aliases(self, user):
        return sorted(alias for alias, (_, users) in self.roots.items() if user['id'] in users)

    def local_folders(self, db, user):
        allowed = self.root_aliases(user)
        return [
            {'id': row['id'], 'name': row['name'], 'storage': 'server-local', 'root': row['root']}
            for row in db.execute('SELECT * FROM server_folders WHERE uid=?', (user['id'],))
            if row['root'] in allowed
        ]

    def local_location(self, db, user, folder_id):
        record = db.execute('SELECT * FROM server_folders WHERE uid=? AND id=?',
                            (user['id'], folder_id)).fetchone()
        self.core.require(record and record['root'] in self.root_aliases(user), 404, '找不到该服务器本地目录。')
        self.core.require(re.fullmatch(r'srv-[0-9a-f]{32}', folder_id) and re.fullmatch(r'[0-9a-f]{32}', user['id']),
                          500, '目录标识无效。')
        root = self.roots[record['root']][0]
        location = root / user['id'] / folder_id
        versions = location / 'versions'
        self.core.require(root.is_dir() and location.is_dir() and location.resolve() == location
                          and versions.is_dir() and versions.resolve() == versions, 503, '服务器本地目录不可用。')
        return record, location, versions

    def local_get(self, db, user, folder_id):
        _, location, versions = self.local_location(db, user, folder_id)
        saved = self.core.workspace_get(location / 'current', versions)
        self.core.require(saved['workspace'] is not None, 503, '服务器本地目录不可用。')
        return saved

    def local_put(self, db, user, folder_id, body):
        record, location, versions = self.local_location(db, user, folder_id)
        workspace = body.get('workspace')
        self.core.workspace_valid(workspace)
        self.core.require(len(workspace['folders']) == 1 and workspace['folders'][0]['id'] == folder_id,
                          400, '文档必须属于当前服务器本地目录。')
        name = self.folder_name(workspace['folders'][0]['name'])
        if record['name'] != name:
            self.check_folder_name(db, user, name, folder_id)
        workspace['folders'] = [{'id': folder_id, 'name': name}]
        saved = self.core.workspace_put(location / 'current', versions, body)
        if record['name'] != name:
            db.execute('UPDATE server_folders SET name=? WHERE id=? AND uid=?', (name, folder_id, user['id']))
        return saved

    def local_remove(self, db, user, folder_id, revision):
        snapshot = self.local_get(db, user, folder_id)
        self.core.require(revision == snapshot['revision'], 409, '目录版本已变更，请重新读取。')
        self.core.require(not snapshot['workspace']['documents'], 409, '目录中还有文档，无法删除。')
        db.execute('DELETE FROM server_folders WHERE id=? AND uid=?', (folder_id, user['id']))
        return {}

    def cloud_snapshot(self, user):
        saved = self.core.cloud_get(user['account'])
        if saved['workspace'] is None:
            saved['workspace'] = empty_workspace({'id': 'default', 'name': '默认目录'})
        return saved

    def folders(self, db, user):
        cloud = self.cloud_snapshot(user)
        return [dict(folder, storage='cloud') for folder in cloud['workspace']['folders']] + self.local_folders(db, user)

    def folder_name(self, name):
        name = unicodedata.normalize('NFC', name.strip())
        self.core.require(0 < len(name) <= 40 and not re.search(r'[\x00-\x1f\x7f]', name),
                          400, '请输入 1～40 个字符的目录名称。')
        return name

    def check_folder_name(self, db, user, name, exclude=None):
        self.core.require(not any(f['id'] != exclude and normalized(f['name']) == normalized(name)
                                  for f in self.folders(db, user)), 409, '已存在同名目录。')

    def create_folder(self, db, user, name, storage, root):
        name = self.folder_name(name)
        self.check_folder_name(db, user, name)
        folder_id = uuid.uuid4().hex
        if storage == 'cloud':
            self.core.require(root is None, 400, '云盘目录无需指定服务器根目录。')
            folder = {'id': 'folder-' + folder_id, 'name': name}
            snapshot = self.cloud_snapshot(user)
            snapshot['workspace']['folders'].append(folder)
            self.core.cloud_put(user, snapshot)
            return dict(folder, storage='cloud')
        self.core.require(user['account'].lower() != 'guest', 403, 'guest 不能选择服务器本地目录。')
        roots = self.root_aliases(user)
        if root is None and len(roots) == 1:
            root = roots[0]
        self.core.require(bool(roots), 403, '此账号没有获准使用服务器本地目录。')
        self.core.require(root is not None, 400, '请指定服务器本地根目录别名。')
        self.core.require(root in roots, 403, '未获准使用该服务器本地根目录。')
        base = self.roots[root][0]
        parent = base / user['id']
        self.core.require(base.is_dir() and base.resolve() == base and parent.resolve() == parent,
                          503, '服务器本地根目录不可用。')
        parent.mkdir(exist_ok=True)
        folder = {'id': 'srv-' + folder_id, 'name': name}
        location = parent / folder['id']
        location.mkdir()
        try:
            self.core.workspace_put(location / 'current', location / 'versions',
                                    {'revision': None, 'workspace': empty_workspace(folder)})
            db.execute('INSERT INTO server_folders VALUES(?,?,?,?)', (folder['id'], user['id'], root, name))
            db.commit()
        except BaseException:
            shutil.rmtree(location, ignore_errors=True)
            raise
        return dict(folder, storage='server-local', root=root)

    def snapshots(self, db, user, folder_id=None, unavailable=None):
        cloud = self.cloud_snapshot(user)
        if folder_id is None or any(f['id'] == folder_id for f in cloud['workspace']['folders']):
            yield 'cloud', cloud
        for folder in self.local_folders(db, user):
            if folder_id is None or folder['id'] == folder_id:
                try:
                    saved = self.local_get(db, user, folder['id'])
                except (self.core.Problem, OSError, ValueError):
                    if folder_id is not None or unavailable is None:
                        raise
                    unavailable.append(folder)
                else:
                    yield folder['id'], saved

    def resolve_folder(self, db, user, name, folder_id):
        self.core.require(not (name and folder_id), 400, '目录名称和 ID 只需提供其中一个。')
        candidates = [f for f in self.folders(db, user)
                      if (f['id'] == folder_id if folder_id else normalized(f['name']) == normalized(name or '默认目录'))]
        self.core.require(candidates, 404, '找不到指定目录。')
        self.core.require(len(candidates) == 1, 409, '目录重名，请用目录 ID。')
        return candidates[0]

    def entries(self, db, user, folder_id=None, unavailable=None):
        for key, snapshot in self.snapshots(db, user, folder_id, unavailable):
            folders = {f['id']: f['name'] for f in snapshot['workspace']['folders']}
            for doc in snapshot['workspace']['documents']:
                if folder_id is None or doc['folderId'] == folder_id:
                    yield key, snapshot, doc, folders[doc['folderId']]

    def document(self, db, user, document_id, title, folder_id):
        self.core.require(bool(document_id) != bool(title), 400, '请提供文档 ID 或文档名称。')
        unavailable = []
        candidates = [entry for entry in self.entries(db, user, folder_id, unavailable)
                      if (entry[2]['id'] == document_id if document_id else normalized(entry[2]['title']) == normalized(title))]
        self.core.require(not unavailable or (document_id and candidates), 503,
                          '部分服务器目录暂不可用，请指定可用目录或文档 ID。')
        return candidates

    def save(self, db, user, key, snapshot):
        self.core.require(len(json.dumps(snapshot, ensure_ascii=False).encode()) <= self.core.MAX_BODY,
                          413, '保存内容超过大小限制。')
        if key == 'cloud':
            return self.core.cloud_put(user, snapshot)
        return self.local_put(db, user, key, snapshot)

    def document_size(self, content):
        self.core.require(len(content.encode()) <= 8 * 1024 * 1024, 413, '单篇文档最多 8 MiB。')

    def create_document(self, db, user, folder, title, content):
        title = unicodedata.normalize('NFC', title.strip())
        self.core.require(0 < len(title) <= 255 and not re.search(r'[\x00-\x1f\x7f]', title),
                          400, '文档名称无效。')
        self.document_size(content)
        key, snapshot = next(self.snapshots(db, user, folder['id']))
        documents = snapshot['workspace']['documents']
        self.core.require(not any(d['folderId'] == folder['id'] and normalized(d['title']) == normalized(title)
                                  for d in documents), 409, '该目录已有同名文档。')
        doc = {'id': uuid.uuid4().hex, 'title': title, 'content': content, 'folderId': folder['id'],
               'updatedAt': int(time.time() * 1000)}
        documents.append(doc)
        info = self.describe(doc, folder['name'], key)
        self.save(db, user, key, snapshot)
        return info

    @staticmethod
    def describe(doc, folder_name, key):
        return {
            'id': doc['id'], 'title': doc['title'], 'folder_id': doc['folderId'], 'folder_name': folder_name,
            'storage': 'cloud' if key == 'cloud' else 'server-local', 'updated_at': doc.get('updatedAt'),
        }

    @staticmethod
    def version(doc):
        values = [doc['id'], doc['title'], doc['folderId'], doc['content'], doc.get('updatedAt')]
        return hashlib.sha256(json.dumps(values, ensure_ascii=False).encode()).hexdigest()
