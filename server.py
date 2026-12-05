"""墨页账户与文档服务。仅公开编辑器运行所需的静态文件。"""
import argparse
import getpass
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import shutil
import smtplib
import ssl
import sqlite3
import sys
import tempfile
import threading
import time
import unicodedata
import uuid
from contextlib import closing
from email.headerregistry import Address
from email.message import EmailMessage
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent
FIELDS = 'id,account,name,email,phone,avatar,admin'
UNKNOWN_USER_HASH = (secrets.token_hex(16), secrets.token_hex(32))
MAX_BODY = 32 * 1024 * 1024
LOCK = threading.RLock()


class Problem(Exception):
    def __init__(self, code, message):
        self.code, self.message = code, message


def require(condition, code, message):
    if not condition:
        raise Problem(code, message)


def digest(password, salt):
    return hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(salt), 600000).hex()


def require_password_self_service(account):
    require(account.strip().lower() != 'guest', 403, 'guest 账号不能自行修改密码。')


def new_password(value):
    require(isinstance(value, str) and 8 <= len(value) <= 128, 400, '密码长度须为 8 至 128 个字符。')
    salt = secrets.token_hex(16)
    return salt + ':' + digest(value, salt)


def initialize():
    DATA.mkdir(parents=True, exist_ok=True)
    (DATA / 'doc').mkdir(exist_ok=True)
    (DATA / 'versions').mkdir(exist_ok=True)
    with closing(sqlite3.connect(DATA / 'accounts.sqlite3')) as db, db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, account TEXT UNIQUE COLLATE NOCASE,
                name TEXT, email TEXT, phone TEXT, avatar INTEGER, admin INTEGER, hash TEXT);
            CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, uid TEXT, expires INTEGER);
            CREATE INDEX IF NOT EXISTS session_user ON sessions(uid);
            CREATE TABLE IF NOT EXISTS attempts (key TEXT PRIMARY KEY, amount INTEGER, until INTEGER);
        """)
        if not db.execute('SELECT 1 FROM users WHERE admin=1').fetchone():
            initial = os.environ.get('MOYE_INITIAL_ADMIN_PASSWORD')
            if initial is None and sys.stdin.isatty():
                initial = getpass.getpass('请设置墨页初始管理员密码（8–128 字符）：')
            if initial is None:
                raise Problem(400, '首次启动请设置 MOYE_INITIAL_ADMIN_PASSWORD。')
            password_hash = new_password(initial)
            db.execute('INSERT INTO users VALUES(?,?,?,?,?,?,?,?)', (uuid.uuid4().hex, 'admin', '系统管理员', '', '', 1, 1, password_hash))


def user_fields(body):
    result = {}
    for field, limit in [('account', 48), ('name', 80), ('email', 254), ('phone', 32)]:
        value = body.get(field, '')
        require(isinstance(value, str) and len(value.strip()) <= limit, 400, '用户资料格式不正确。')
        result[field] = value.strip()
    require(re.fullmatch(r'[a-zA-Z0-9_-]{1,48}', result['account']) and result['account'].lower() != 'default', 400, '账号可使用字母、数字、下划线和短横线，default 为保留名称。')
    require(result['name'], 400, '请填写真实名称。')
    require(not result['email'] or re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', result['email']), 400, '邮箱格式不正确。')
    require(not result['phone'] or re.fullmatch(r'[+()0-9 -]{3,32}', result['phone']), 400, '手机号格式不正确。')
    avatar = body.get('avatar')
    require(type(avatar) is int and 1 <= avatar <= 50, 400, '请选择头像。')
    result['avatar'] = avatar
    return result


def check_contacts(db, data, current=None):
    def phone_key(value):
        return re.sub(r'[() -]', '', value or '')

    email = data['email'].casefold()
    phone = phone_key(data['phone'])
    check_email = email and (current is None or email != (current['email'] or '').casefold())
    check_phone = phone and (current is None or phone != phone_key(current['phone']))
    if not check_email and not check_phone:
        return
    for other in db.execute('SELECT email, phone FROM users WHERE id != ?', (current['id'] if current else '',)):
        if check_email and email == (other['email'] or '').casefold():
            raise Problem(409, '该邮箱已被其他账号使用，请更换邮箱。')
        if check_phone and phone == phone_key(other['phone']):
            raise Problem(409, '该手机号码已被其他账号使用，请更换手机号码。')


def create_user(db, body, registration=False):
    data = user_fields(body)
    if registration:
        require(data['email'], 400, '请填写找回密码使用的邮箱。')
    require(not db.execute('SELECT 1 FROM users WHERE account=?', (data['account'],)).fetchone(), 409, '账号已存在。')
    check_contacts(db, data)
    user = {'id': uuid.uuid4().hex, 'account': data['account']}
    password_hash = new_password(body.get('password'))
    revision = None
    try:
        with db:
            db.execute('INSERT INTO users VALUES(?,?,?,?,?,?,?,?)',
                       (user['id'], *data.values(), 0, password_hash))
            revision = create_welcome_workspace(user)
    except BaseException:
        if revision is not None:
            (DATA / 'doc' / user['account']).unlink(missing_ok=True)
            shutil.rmtree(DATA / 'versions' / user['id'] / revision, ignore_errors=True)
        raise
    return {}


def limit_requests(db, key, limit, seconds):
    now = int(time.time())
    db.execute('DELETE FROM attempts WHERE until<=?', (now,))
    row = db.execute('SELECT amount FROM attempts WHERE key=?', (key,)).fetchone()
    require(not row or row[0] < limit, 429, '操作频繁，请稍后再试。')
    db.execute('INSERT INTO attempts VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET amount=amount+1',
               (key, now + seconds))
    db.commit()


def mail_settings():
    path = DATA / 'smtp.json'
    require(path.is_file(), 503, '尚未配置发件邮箱，请联系管理员。')
    try:
        config = json.loads(path.read_text('utf-8'))
        require(isinstance(config, dict) and all(isinstance(config.get(k), str) and config[k] for k in ('host', 'sender')), 503, '发件邮箱配置不完整。')
        config['mode'] = config.get('mode', 'ssl')
        require(config['mode'] in ('ssl', 'starttls') or
                (config['mode'] == 'local' and config['host'] in ('127.0.0.1', '::1')), 503, '发件邮箱加密设置无效。')
        config['port'] = int(config.get('port', 465 if config['mode'] == 'ssl' else 587))
        return config
    except (ValueError, OSError, TypeError) as err:
        raise Problem(503, '无法读取发件邮箱配置。') from err


def send_password(config, user, password):
    message = EmailMessage()
    message['From'] = Address('墨页文档', addr_spec=config['sender'])
    message['To'] = Address(addr_spec=user['email'])
    message['Subject'] = '墨页文档｜登录密码重置通知'
    message.set_content(f"尊敬的{user['name']}：\n\n您好！您的墨页文档账号已申请重置登录密码。请使用以下信息登录。\n\n"
                        f"用户账号：{user['account']}\n用户名称：{user['name']}\n登录密码：{password}\n\n"
                        "登录后，请在右上角用户名菜单中选择“修改密码”，设置您本人的密码。请妥善保管此邮件。"
                        "如非本人申请，请联系系统管理员。\n\n墨页文档服务团队")
    context = ssl.create_default_context()
    args = (config['host'], config['port'])
    client = smtplib.SMTP_SSL(*args, context=context, timeout=12) if config['mode'] == 'ssl' else smtplib.SMTP(*args, timeout=12)
    with client:
        if config['mode'] == 'starttls':
            client.starttls(context=context)
        if config.get('username'):
            client.login(config['username'], config['password'])
        client.send_message(message)


def recover_password(db, body, client_ip):
    account, email = body.get('account'), body.get('email')
    require(isinstance(account, str) and 0 < len(account.strip()) <= 48 and
            isinstance(email, str) and 0 < len(email.strip()) <= 254, 400, '请填写账号和注册邮箱。')
    require_password_self_service(account)
    config = mail_settings()
    with LOCK:
        limit_requests(db, 'recover-ip:' + client_ip, 20, 300)
        user = db.execute('SELECT * FROM users WHERE account=?', (account.strip(),)).fetchone()
        if not user or not user['email'] or user['email'].casefold() != email.strip().casefold():
            return {}
        limit_requests(db, 'recover:' + user['id'], 1, 60)
    password = secrets.token_urlsafe(15)
    password_hash = new_password(password)
    try:
        send_password(config, user, password)
    except (OSError, smtplib.SMTPException, ValueError, KeyError) as err:
        raise Problem(503, '邮件发送失败，原密码仍可使用。请稍后重试或联系管理员。') from err
    with LOCK, db:
        updated = db.execute('UPDATE users SET hash=? WHERE id=? AND hash=? AND email=? AND account=?',
                             (password_hash, user['id'], user['hash'], user['email'], user['account']))
        require(updated.rowcount == 1, 409, '账号资料已变更，请重新申请找回密码。')
        db.execute('DELETE FROM sessions WHERE uid=?', (user['id'],))
        db.execute('DELETE FROM attempts WHERE key=?', (user['account'].lower(),))
    return {}


def workspace_valid(w):
    require(isinstance(w, dict) and w.get('version') == 1 and isinstance(w.get('documents'), list) and isinstance(w.get('folders'), list), 400, '文档目录格式错误。')
    def ids(items, label):
        require(all(isinstance(i, dict) and isinstance(i.get('id'), str) and 0 < len(i['id']) <= 128 and isinstance(i.get(label), str) and 0 < len(i[label]) <= 255 for i in items), 400, '文档名称或标识无效。')
        group = {i['id'] for i in items}
        require(len(group) == len(items), 400, '文档或目录标识重复。')
        return group
    folders = ids(w['folders'], 'name')
    ids(w['documents'], 'title')
    require(all(isinstance(d.get('content'), str) and d.get('folderId') in folders for d in w['documents']), 400, '文档内容或所属目录无效。')


def cloud_get(account):
    current = DATA / 'doc' / account
    if not current.exists():
        return {'revision': None, 'workspace': None}
    state = json.loads((current / '.workspace.json').read_text('utf-8'))
    for doc in state['documents']:
        doc['content'] = (current / doc.pop('file')).read_bytes().decode('utf-8')
    return {'revision': current.resolve().name, 'workspace': state}


def cloud_put(user, body):
    current = DATA / 'doc' / user['account']
    previous = current.resolve() if current.is_symlink() else None
    require('revision' in body and body['revision'] == (previous.name if previous else None), 409, '云盘已在其他窗口更新，请先下载当前文档，再刷新页面。')
    w = body.get('workspace')
    workspace_valid(w)
    versions = DATA / 'versions' / user['id']
    versions.mkdir(exist_ok=True)
    generation = Path(tempfile.mkdtemp(dir=versions))
    link = versions / ('link-' + uuid.uuid4().hex)
    try:
        used = set()
        for doc in w['documents']:
            stem = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', doc['title']).strip(' .') or '文档'
            stem = stem.encode('utf-8')[:180].decode('utf-8', 'ignore')
            name = stem + '.md'
            suffix = 1
            while unicodedata.normalize('NFC', name).casefold() in used:
                suffix += 1
                name = f'{stem} ({suffix}).md'
            used.add(unicodedata.normalize('NFC', name).casefold())
            (generation / name).write_bytes(doc.pop('content').encode('utf-8'))
            doc['file'] = name
        (generation / '.workspace.json').write_text(json.dumps(w, ensure_ascii=False), 'utf-8')
        link.symlink_to(os.path.relpath(generation, current.parent))
        os.replace(link, current)
    except BaseException:
        link.unlink(missing_ok=True)
        shutil.rmtree(generation, ignore_errors=True)
        raise
    if previous:
        shutil.rmtree(previous, ignore_errors=True)
    return {'revision': generation.name}


def create_welcome_workspace(user):
    # A classic script also makes the shared Markdown available when opened offline.
    source = (ROOT / 'assets' / 'welcome.js').read_text('utf-8').strip()
    template = json.loads(source.removeprefix('const MoyeWelcome = ').removesuffix(';'))
    folder = {'id': 'default', 'name': '默认目录'}
    document = {
        'id': uuid.uuid4().hex,
        'title': template['title'],
        'content': '\n'.join([*template['intro'], '', *template['topics'], '']),
        'folderId': folder['id'],
        'updatedAt': int(time.time() * 1000),
    }
    workspace = {
        'version': 1, 'theme': 'light', 'folders': [folder], 'documents': [document],
        'activeFolderId': folder['id'], 'activeId': document['id'], 'collapsedFolderIds': [],
    }
    return cloud_put(user, {'revision': None, 'workspace': workspace})['revision']


class Handler(BaseHTTPRequestHandler):
    def send_data(self, code, payload, mime='application/json; charset=utf-8', frame='DENY'):
        if not isinstance(payload, bytes):
            payload = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', frame)
        if getattr(self, 'cookie', None):
            self.send_header('Set-Cookie', self.cookie)
        self.end_headers()
        self.wfile.write(payload)

    def set_cookie(self, token, age):
        secure = '; Secure' if self.headers.get('X-Forwarded-Proto') == 'https' else ''
        self.cookie = f'moye_session={token}; Path=/moye/; HttpOnly; SameSite=Strict; Max-Age={age}{secure}'

    def handle_request(self):
        try:
            path = unquote(urlsplit(self.path).path)
            if self.command == 'GET' and path in ('/', '/moye'):
                self.send_response(302)
                self.send_header('Location', '/moye/')
                self.end_headers()
                return
            if not path.startswith('/moye/api/'):
                relative = path.removeprefix('/moye/') or 'index.html'
                allowed = relative in ('index.html', 'app.js', 'account.js', 'directory.js', 'styles.css', 'accounts.css', 'content.css') or relative.startswith(('vendor/', 'assets/'))
                require(self.command == 'GET' and path.startswith('/moye/') and allowed and not any(p in ('.','..','') for p in relative.split('/')), 404, '文件不存在。')
                file = ROOT / relative
                require(file.is_file() and ROOT in file.resolve().parents, 404, '文件不存在。')
                mime = mimetypes.guess_type(file.name)[0] or {'.eot': 'application/vnd.ms-fontobject'}.get(file.suffix.lower(), 'application/octet-stream')
                # The draw.io adapter is embedded by the editor page itself.
                self.send_data(200, file.read_bytes(), mime, 'SAMEORIGIN' if relative == 'vendor/drawio/drawio.html' else 'DENY')
                return
            body = {}
            if self.command != 'GET':
                require(self.headers.get('Content-Type', '').split(';')[0] == 'application/json' and self.headers.get('X-Moye-Request') == '1', 403, '请求来源无效。')
                origin = self.headers.get('Origin')
                require(not origin or urlsplit(origin).netloc == self.headers.get('Host'), 403, '请求来源无效。')
                size = int(self.headers.get('Content-Length', '0'))
                require(0 < size <= MAX_BODY, 413, '保存内容超过大小限制。')
                body = json.loads(self.rfile.read(size))
                require(isinstance(body, dict), 400, '请求内容无效。')
            with closing(sqlite3.connect(DATA / 'accounts.sqlite3')) as db:
                db.row_factory = sqlite3.Row
                if self.command == 'POST' and path == '/moye/api/recover':
                    result = recover_password(db, body, self.client_address[0])
                else:
                    with LOCK, db:
                        result = self.api(db, path[10:], body)
            self.send_data(200, result)
        except Problem as e:
            self.send_data(e.code, {'error': e.message})
        except (ValueError, TypeError, RecursionError):
            self.send_data(400, {'error': '请求格式无效。'})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            self.log_error('request failed', )
            self.send_data(500, {'error': '服务器读写失败，请检查存储并重试。'})

    def api(self, db, route, b):
        method = self.command
        now = int(time.time())
        cookies = SimpleCookie()
        cookies.load(self.headers.get('Cookie', ''))
        raw = cookies['moye_session'].value if 'moye_session' in cookies else ''
        token = hashlib.sha256(raw.encode()).hexdigest()
        session = db.execute('SELECT u.* FROM users u JOIN sessions s ON s.uid=u.id WHERE s.token=? AND s.expires>?', (token, now)).fetchone()
        def public(u):
            return {k: u[k] for k in FIELDS.split(',')}
        if (method, route) == ('GET', 'session'):
            return {'user': public(session) if session else None}
        if (method, route) == ('POST', 'register'):
            limit_requests(db, 'register:' + self.client_address[0], 20, 300)
            return create_user(db, b, registration=True)
        if (method, route) == ('POST', 'login'):
            account, password = b.get('account'), b.get('password')
            require(isinstance(account, str) and len(account) <= 48 and isinstance(password, str) and len(password) <= 128, 400, '登录信息格式无效。')
            key = account.lower()
            db.execute('DELETE FROM attempts WHERE until<=?', (now,))
            attempt = db.execute('SELECT amount FROM attempts WHERE key=?', (key,)).fetchone()
            require(not attempt or attempt[0] < 10, 429, '尝试次数过多，请稍后再试。')
            user = db.execute('SELECT * FROM users WHERE account=?', (account,)).fetchone()
            salt, expected = user['hash'].split(':') if user else UNKNOWN_USER_HASH
            if not hmac.compare_digest(digest(password, salt), expected) or not user:
                db.execute('INSERT INTO attempts VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET amount=amount+1', (key, now + 300))
                db.commit()
                raise Problem(401, '账号或密码错误。')
            db.execute('DELETE FROM attempts WHERE key=?', (key,))
            db.execute('DELETE FROM sessions WHERE expires<=? OR token=?', (now, token))
            raw = secrets.token_urlsafe(32)
            db.execute('INSERT INTO sessions VALUES(?,?,?)', (hashlib.sha256(raw.encode()).hexdigest(), user['id'], now+43200))
            self.set_cookie(raw, 43200)
            return {'user': public(user)}
        require(session, 401, '登录已失效，请重新登录。')
        require(self.headers.get('X-Moye-User') == session['id'], 403, '登录账号已变更，请重新打开编辑器。')
        if (method, route) == ('POST', 'logout'):
            db.execute('DELETE FROM sessions WHERE token=?', (token,))
            self.set_cookie('', 0)
            return {}
        if (method, route) == ('PUT', 'password'):
            require_password_self_service(session['account'])
            db.execute('UPDATE users SET hash=? WHERE id=?', (new_password(b.get('password')), session['id']))
            db.execute('DELETE FROM sessions WHERE uid=? AND token<>?', (session['id'], token))
            return {}
        if (method, route) == ('PUT', 'profile'):
            require(session['account'].lower() != 'guest', 403, 'guest 账号不能修改用户信息。')
            require(b.keys() <= {'name', 'email', 'phone'}, 400, '仅可修改真实名称、邮箱和手机号码。')
            data = user_fields({**public(session), **b})
            check_contacts(db, data, session)
            db.execute('UPDATE users SET name=?, email=?, phone=? WHERE id=?',
                       (data['name'], data['email'], data['phone'], session['id']))
            return {'user': {**public(session), **data}}
        if route == 'workspace':
            if method == 'GET':
                return cloud_get(session['account'])
            if method == 'PUT':
                return cloud_put(session, b)
        require(route == 'users' or re.fullmatch(r'users/[0-9a-f]{32}', route), 404, '接口不存在。')
        require(session['admin'], 403, '仅系统管理员可以使用后台管理。')
        if route == 'users' and method == 'GET':
            return {'users': [dict(u) for u in db.execute(f'SELECT {FIELDS} FROM users ORDER BY admin DESC, account')]}
        if route == 'users' and method == 'POST':
            return create_user(db, b)
        target = db.execute('SELECT * FROM users WHERE id=?', (route.split('/')[-1],)).fetchone()
        require(target, 404, '用户不存在。')
        if method == 'DELETE':
            require(not target['admin'], 400, '系统管理员账号需保留。')
            db.execute('DELETE FROM sessions WHERE uid=?', (target['id'],))
            db.execute('DELETE FROM users WHERE id=?', (target['id'],))
            # Keep the data generation under the old immutable user ID for recovery.
            (DATA / 'doc' / target['account']).unlink(missing_ok=True)
            return {}
        if method == 'PUT':
            data = user_fields(b)
            check_contacts(db, data, target)
            require(not target['admin'] or data['account'] == target['account'], 400, '系统管理员的登录账号不可修改。')
            require(not db.execute('SELECT 1 FROM users WHERE account=? AND id<>?', (data['account'], target['id'])).fetchone(), 409, '账号已存在。')
            if b.get('password'):
                db.execute('UPDATE users SET hash=? WHERE id=?', (new_password(b['password']), target['id']))
            if b.get('password') or data['account'] != target['account']:
                db.execute('DELETE FROM sessions WHERE uid=? AND token<>?', (target['id'], token))
            db.execute('UPDATE users SET account=?, name=?, email=?, phone=?, avatar=? WHERE id=?', (*data.values(), target['id']))
            current = DATA / 'doc' / target['account']
            if target['account'] != data['account'] and current.is_symlink():
                current.rename(DATA / 'doc' / data['account'])
            return {}
        raise Problem(405, HTTPStatus.METHOD_NOT_ALLOWED.phrase)

    do_GET = do_POST = do_PUT = do_DELETE = handle_request


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=8765)
    parser.add_argument('--data', default=os.environ.get('MOYE_DATA_DIR', str(Path.home() / '.moye')))
    args = parser.parse_args()
    os.umask(0o077)
    DATA = Path(args.data).resolve()
    if DATA == ROOT or ROOT in DATA.parents:
        parser.error('数据目录必须位于网站源码目录之外。')
    try:
        initialize()
    except Problem as error:
        parser.error(error.message)
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f'墨页 http://{args.host}:{server.server_port}/moye/', flush=True)
    server.serve_forever()
