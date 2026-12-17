"""OAuth grants backed by the existing 墨页 account database."""
import html
import hmac
import http.client
import ipaddress
import json
import re
import secrets
import socket
import ssl
import time
from urllib.parse import urlsplit

from mcp.server.auth.provider import (AccessToken, AuthorizationCode, AuthorizationParams, AuthorizeError,
                                      RefreshToken, RegistrationError, TokenError, construct_redirect_uri)
from mcp.shared.auth import OAuthClientInformationFull, OAuthToken
from starlette.concurrency import run_in_threadpool
from starlette.responses import HTMLResponse, RedirectResponse

from moye_knowledge import FEEDBACK_SCOPE, READ_SCOPE, SUBMIT_SCOPE

WORKSPACE_READ = 'workspace:read'
WORKSPACE_WRITE = 'workspace:write'
PROFILE_READ = 'profile:read'
PROFILE_WRITE = 'profile:write'
CONVERT = 'convert'
ADMIN_PASSWORD = 'admin:password'
SKILL_CLIENT = 'moye-knowledge-skill'
SKILL_CLIENT_NAME = '墨页知识'
SKILL_PASSWORD_REQUEST = 'skill:password-request'
SCOPE_LABELS = {
    READ_SCOPE: '查看已发布的知识卡片',
    SUBMIT_SCOPE: '提交待审核的知识卡片',
    FEEDBACK_SCOPE: '提交知识应用反馈',
    WORKSPACE_READ: '查看目录和文档',
    WORKSPACE_WRITE: '新增目录、创建和修改文档',
    PROFILE_READ: '查看个人资料',
    PROFILE_WRITE: '修改个人资料',
    CONVERT: 'HTML 转 Markdown',
    ADMIN_PASSWORD: '管理员重置账号密码',
}
DEFAULT_SCOPES = [WORKSPACE_READ, WORKSPACE_WRITE, PROFILE_READ, PROFILE_WRITE, CONVERT, READ_SCOPE]
ACCESS_SECONDS = 15 * 60
REFRESH_SECONDS = 30 * 24 * 60 * 60
FLOW_SECONDS = 10 * 60
CODE_SECONDS = 3 * 60
LOOPBACK = {'127.0.0.1', 'localhost', '::1'}
CLIENT_METHODS = {'none', 'client_secret_post', 'client_secret_basic'}
FLOW_COOKIE = 'moye_oauth'


def login_fragment(source, name):
    _, opening, rest = source.partition(f'<!-- moye:{name} -->')
    fragment, closing, _ = rest.partition(f'<!-- /moye:{name} -->')
    if not (opening and closing):
        raise ValueError(f'墨页登录模板缺少 {name}。')
    return opening + fragment + closing, fragment


def secure_url(value, *, allow_loopback=True):
    parts = urlsplit(value)
    return (bool(parts.hostname) and not (parts.username or parts.password or parts.fragment)
            and bool(re.fullmatch(r'(?:[A-Za-z0-9._-]+|\[[A-Fa-f0-9:]+\])(?::[0-9]{1,5})?', parts.netloc))
            and (parts.scheme == 'https' or
                 (allow_loopback and parts.scheme == 'http' and parts.hostname in LOOPBACK)))


def read_client_metadata(url):
    parts = urlsplit(url)
    port = parts.port or 443
    addresses = socket.getaddrinfo(parts.hostname, port, type=socket.SOCK_STREAM)
    if not addresses or any(not ipaddress.ip_address(row[4][0]).is_global for row in addresses):
        raise ValueError('客户端元数据地址必须是公网 HTTPS。')
    ip = addresses[0][4][0]
    tls = ssl.create_default_context()

    class PinnedConnection(http.client.HTTPSConnection):
        def connect(self):
            with socket.create_connection((ip, port), timeout=5) as raw:
                # The TLS socket owns a separate descriptor after leaving this context.
                self.sock = tls.wrap_socket(raw.dup(), server_hostname=parts.hostname)

    connection = PinnedConnection(parts.hostname, port, timeout=5)
    try:
        connection.request('GET', parts.path + ('?' + parts.query if parts.query else ''),
                           headers={'Accept': 'application/json'})
        response = connection.getresponse()
        if response.status != 200:
            raise ValueError('无法读取受信任的客户端元数据。')
        value = response.read(32 * 1024 + 1)
        if len(value) > 32 * 1024:
            raise ValueError('客户端元数据过大。')
        return json.loads(value)
    finally:
        connection.close()


class OAuth:
    def __init__(self, core, base, config):
        self.core = core
        self.base = base
        self.resource = base + '/mcp'
        self.secure = base.startswith('https:')
        source = (core.ROOT / 'index.html').read_text('utf-8')
        _, self.login_shell = login_fragment(source, 'login-shell')
        self.login_card, card = login_fragment(self.login_shell, 'login-card')
        _, fields = login_fragment(card, 'login-fields')
        recovery, _ = login_fragment(fields, 'recovery')
        self.login_fields = fields.replace(recovery, '', 1)
        self.clients = {}
        for client_id, metadata in config.get('oauth_clients', {}).items():
            if client_id == SKILL_CLIENT:
                raise ValueError('墨页知识的客户端标识由服务端保留。')
            client = OAuthClientInformationFull.model_validate({**metadata, 'client_id': client_id})
            self.validate_client(client)
            self.clients[client_id] = client
        self.metadata_urls = frozenset(config.get('client_metadata_urls', []))
        if any(not secure_url(url, allow_loopback=False) or not urlsplit(url).path for url in self.metadata_urls):
            raise ValueError('客户端元数据须配置完整的 HTTPS 地址。')

    @staticmethod
    def validate_client(client):
        if not client.redirect_uris or len(client.redirect_uris) > 10 or any(
                not secure_url(str(uri)) for uri in client.redirect_uris):
            raise RegistrationError('invalid_redirect_uri', '回调地址必须使用 HTTPS 或本机回环地址。')
        if (client.token_endpoint_auth_method not in CLIENT_METHODS or
                not set(client.grant_types) <= {'authorization_code', 'refresh_token'} or
                set(client.response_types) != {'code'}):
            raise RegistrationError('invalid_client_metadata', '客户端必须使用授权码流程。')

    async def get_client(self, client_id):
        if client_id == SKILL_CLIENT:
            return OAuthClientInformationFull(client_id=SKILL_CLIENT, client_name=SKILL_CLIENT_NAME,
                                              token_endpoint_auth_method='none', grant_types=['refresh_token'])
        if client_id in self.clients:
            return self.clients[client_id]
        with self.core.database() as db:
            result = db.execute('SELECT metadata FROM oauth_clients WHERE id=?', (client_id,)).fetchone()
        if result is not None:
            return OAuthClientInformationFull.model_validate_json(result['metadata'])
        if client_id not in self.metadata_urls:
            return None
        try:
            data = await run_in_threadpool(read_client_metadata, client_id)
            if data.get('client_id') != client_id or data.get('token_endpoint_auth_method') != 'none':
                return None
            client = OAuthClientInformationFull.model_validate(data)
            self.validate_client(client)
            return client
        except (OSError, http.client.HTTPException, ValueError, AttributeError, RegistrationError):
            return None

    async def register_client(self, client_info):
        self.validate_client(client_info)
        with self.core.LOCK, self.core.database() as db, db:
            db.execute('INSERT INTO oauth_clients VALUES(?,?)',
                       (client_info.client_id, client_info.model_dump_json()))

    def _allowed_scopes(self, client_id, requested):
        client = self.clients.get(client_id)
        if (client and client.client_secret and client.token_endpoint_auth_method != 'none'
                and ADMIN_PASSWORD in (client.scope or '').split()):
            return requested
        return [scope for scope in requested if scope != ADMIN_PASSWORD]

    async def authorize(self, client, params):
        if client.client_id == SKILL_CLIENT:
            raise AuthorizeError('unauthorized_client', '墨页知识使用设备授权流程。')
        if params.resource not in (None, self.resource):
            raise AuthorizeError('invalid_target', '授权目标不是此墨页 MCP 服务。')
        if not re.fullmatch(r'[A-Za-z0-9_-]{43}', params.code_challenge):
            raise AuthorizeError('invalid_request', '需要有效的 PKCE S256 参数。')
        scopes = params.scopes or DEFAULT_SCOPES
        if not set(scopes) <= SCOPE_LABELS.keys():
            raise AuthorizeError('invalid_scope', '授权范围无效。')
        scopes = self._allowed_scopes(client.client_id, scopes)
        if not scopes:
            raise AuthorizeError('invalid_scope', '此客户端没有可授权的权限。')
        params = params.model_copy(update={'scopes': scopes, 'resource': self.resource})
        flow = secrets.token_urlsafe(32)
        now = int(time.time())
        with self.core.LOCK, self.core.database() as db, db:
            db.execute('DELETE FROM oauth_flows WHERE expires<=?', (now,))
            db.execute('DELETE FROM oauth_codes WHERE expires<=?', (now,))
            pending = db.execute('SELECT COUNT(*) FROM oauth_flows WHERE client=?', (client.client_id,)).fetchone()[0]
            if pending >= 30:
                raise AuthorizeError('temporarily_unavailable', '授权请求过多，请稍后重试。')
            db.execute('INSERT INTO oauth_flows VALUES(?,?,?,?,NULL)',
                       (self.core.token_key(flow), client.client_id, params.model_dump_json(), now + FLOW_SECONDS))
        return self.base + '/oauth/consent?flow=' + flow

    def _flow(self, db, flow):
        if not isinstance(flow, str) or not re.fullmatch(r'[A-Za-z0-9_-]{43}', flow):
            raise self.core.Problem(400, '授权请求无效。')
        row = db.execute('SELECT * FROM oauth_flows WHERE key=? AND expires>?',
                         (self.core.token_key(flow), int(time.time()))).fetchone()
        self.core.require(row, 400, '授权请求已过期，请从 Agent 重新连接。')
        return row

    def consent(self, request, form=None):
        flow = request.query_params.get('flow') if form is None else form.get('flow')
        try:
            with self.core.LOCK, self.core.database() as db, db:
                record = self._flow(db, flow)
                params = AuthorizationParams.model_validate_json(record['params'])
                scopes = self._allowed_scopes(record['client'], params.scopes or [])
                self.core.require(scopes, 403, '此客户端没有可授权的权限。')
                params = params.model_copy(update={'scopes': scopes})
                session = self.core.session_user(db, self.core.token_key(request.cookies.get('moye_session', '')))
                if form is None:
                    return self._render_consent(db, record, flow, params, session)
                csrf = str(form.get('csrf', ''))
                self.core.require(csrf and record['csrf'] and hmac_equal(csrf, request.cookies.get(FLOW_COOKIE, ''))
                                  and hmac_equal(self.core.token_key(csrf), record['csrf']), 403, '请重新打开授权页面。')
                if form.get('decision') == 'deny':
                    db.execute('DELETE FROM oauth_flows WHERE key=?', (record['key'],))
                    return self._callback(params, error='access_denied')
                self.core.require(form.get('decision') == 'approve', 400, '请选择是否授权。')
                try:
                    user = None
                    saved = json.loads(record['params'])
                    verified = saved.get('library_user')
                    shown_user = saved.get('consent_user')
                    if shown_user:
                        self.core.require(session and session['id'] == shown_user, 403, '登录账号已变更，请重新确认授权。')
                        user = session
                    elif verified:
                        user = db.execute('SELECT * FROM users WHERE id=?', (verified,)).fetchone()
                        self.core.require(user, 403, '授权账号不可用。')
                    else:
                        user = self.core.authenticate(db, form.get('username'), form.get('password'))
                    narrow = (scopes == [READ_SCOPE] or form.get('access_mode') == 'library' or verified)
                    if narrow:
                        self.core.require(READ_SCOPE in scopes, 403, '此客户端未请求知识读取。')
                        if not saved.get('libraries_shown'):
                            return self._render_consent(db, record, flow, params, session, library_user=user)
                        scopes = [READ_SCOPE]
                        chosen = {k[6:] for k, value in form.items() if k.startswith('space_') and value == 'on'}
                        available = {s['id'] for s in self.knowledge.spaces(db, user)}
                        self.core.require(chosen and chosen <= available, 400, '请至少选择一个有权访问的知识库。')
                        # Replacing this connection with read-only access must invalidate its earlier write grants.
                        db.execute('DELETE FROM oauth_tokens WHERE uid=? AND client=?', (user['id'], record['client']))
                        db.execute("DELETE FROM oauth_codes WHERE uid=? AND json_extract(params,'$.client_id')=?",
                                   (user['id'], record['client']))
                        db.execute('INSERT OR IGNORE INTO knowledge_client_filters VALUES(?,?)', (user['id'], record['client']))
                        db.execute('DELETE FROM knowledge_clients WHERE uid=? AND client=?', (user['id'], record['client']))
                        db.executemany('INSERT INTO knowledge_clients VALUES(?,?,?)',
                                       [(key, user['id'], record['client']) for key in chosen])
                    if ADMIN_PASSWORD in scopes:
                        self.core.require(user['admin'], 403, '仅系统管理员可以授予改密权限。')
                    if user['account'].lower() == 'guest':
                        scopes = [scope for scope in scopes if scope != PROFILE_WRITE]
                    self.core.require(scopes, 403, '此账号没有请求的权限。')
                except self.core.Problem as error:
                    return self._render_consent(db, record, flow, params, session, error.message,
                                                library_user=user if saved.get('libraries_shown') and user is not None else None)
                code = secrets.token_urlsafe(32)
                expiry = int(time.time()) + CODE_SECONDS
                data = AuthorizationCode(code='', scopes=scopes, expires_at=expiry, client_id=record['client'],
                                         code_challenge=params.code_challenge, redirect_uri=params.redirect_uri,
                                         redirect_uri_provided_explicitly=params.redirect_uri_provided_explicitly,
                                         resource=self.resource, subject=user['id'])
                db.execute('DELETE FROM oauth_flows WHERE key=?', (record['key'],))
                db.execute('INSERT INTO oauth_codes VALUES(?,?,?,?)',
                           (self.core.token_key(code), user['id'], data.model_dump_json(), expiry))
                return self._success(params, code)
        except self.core.Problem as error:
            return self._login_page('墨页 MCP 授权', '<h2>无法继续授权</h2><p role="alert">'
                                    + html.escape(error.message) + '</p>', status=error.code)

    def _login_page(self, title, card, *, form_action="'none'", referrer_policy='no-referrer', status=200):
        page = ('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
                '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + html.escape(title) +
                '</title><link rel="icon" href="/moye/assets/favicon.svg" type="image/svg+xml">'
                '<link rel="stylesheet" href="/moye/styles.css"><link rel="stylesheet" href="/moye/accounts.css">'
                '<link rel="stylesheet" href="/moye/assets/mcp-consent.css"></head><body class="at-login">'
                + self.login_shell.replace(self.login_card, card, 1) + '</body></html>')
        return HTMLResponse(page, status_code=status, headers={
            'Content-Security-Policy': f"default-src 'none'; img-src 'self'; style-src 'self'; form-action {form_action}; frame-ancestors 'none'; base-uri 'none'",
            'Referrer-Policy': referrer_policy,
        })

    def _success(self, params, code):
        callback = construct_redirect_uri(str(params.redirect_uri), state=params.state, iss=self.base, code=code)
        response = self._login_page(
            '授权成功 · 墨页',
            '<div class="mcp-authorized"><div class="mcp-success-icon" aria-hidden="true">✓</div>'
            '<h2>授权成功</h2><p>墨页已确认授权。请返回客户端完成连接。</p>'
            '<a class="button button-primary" id="mcp-return" href="' + html.escape(callback, quote=True) +
            '" rel="noreferrer">返回客户端</a></div>')
        response.delete_cookie(FLOW_COOKIE, path='/moye/oauth', secure=self.secure, httponly=True, samesite='lax')
        return response

    def _callback(self, params, **values):
        response = RedirectResponse(construct_redirect_uri(str(params.redirect_uri), state=params.state,
                                                           iss=self.base, **values), status_code=303)
        response.delete_cookie(FLOW_COOKIE, path='/moye/oauth', secure=self.secure, httponly=True, samesite='lax')
        return response

    def _render_consent(self, db, record, flow, params, session, error='', library_user=None):
        csrf = secrets.token_urlsafe(32)
        data = params.model_dump(mode='json', exclude={'consent_user', 'library_user', 'libraries_shown'})
        if library_user is None and session and params.scopes == [READ_SCOPE]:
            library_user = session
        data['consent_user'] = session['id'] if session else None
        if library_user:
            data['libraries_shown'] = True
            data['library_user'] = library_user['id']
        db.execute('UPDATE oauth_flows SET csrf=?, params=? WHERE key=?',
                   (self.core.token_key(csrf), json.dumps(data), record['key']))
        row = db.execute('SELECT metadata FROM oauth_clients WHERE id=?', (record['client'],)).fetchone()
        configured = self.clients.get(record['client'])
        name = configured.client_name if configured else json.loads(row['metadata']).get('client_name') if row else None
        scopes = ''.join('<li>' + html.escape(SCOPE_LABELS[scope]) + '</li>' for scope in params.scopes)
        fields = '<p>授权账号：<strong>' + html.escape(session['account']) + '</strong></p>' if session else self.login_fields
        if library_user:
            choices = ''.join('<label><input type="checkbox" name="space_' + item['id'] + '"> ' +
                              html.escape(item['name']) + '</label>' for item in self.knowledge.spaces(db, library_user))
            fields = '<p>授权账号：' + html.escape(library_user['account']) + '</p><fieldset><legend>允许读取的知识库</legend>' + choices + '</fieldset>'
            scopes = '<li>仅检索和引用所选知识库的已发布内容</li>'
        elif READ_SCOPE in params.scopes and params.scopes != [READ_SCOPE]:
            fields += ('<label>连接用途<select name="access_mode"><option value="library">只读知识库（下一步选择）</option>'
                       '<option value="requested">按下方权限连接</option></select></label>')
        title = '确认授权' if session or library_user else '账号登录'
        approve = '确认授权' if session or library_user else '登录并授权'
        card = ('<h2>' + title + '</h2><p class="mcp-client">授权给 <strong>' + html.escape(name or record['client']) +
                '</strong></p><form id="login-form" method="post" action="/moye/oauth/consent">'
                '<input type="hidden" name="flow" value="' + flow + '"><input type="hidden" name="csrf" value="' + csrf +
                '">' + fields + '<details class="mcp-permissions" open><summary>请求的权限</summary><ul>' + scopes +
                '</ul><p>回调地址：<code>' + html.escape(str(params.redirect_uri)) + '</code></p>' +
                '</details><div id="login-error" role="alert">' + html.escape(error) + '</div>'
                '<div class="mcp-consent-actions"><button class="button button-primary" name="decision" value="approve">'
                + approve + '</button><button class="button button-outline" name="decision" value="deny" formnovalidate>'
                '拒绝</button></div></form>')
        callback = urlsplit(str(params.redirect_uri))
        callback_origin = f'{callback.scheme}://{callback.netloc}'
        response = self._login_page('授权墨页 MCP', card, form_action=f"'self' {callback_origin}",
                                    referrer_policy='same-origin')
        response.set_cookie(FLOW_COOKIE, csrf, max_age=FLOW_SECONDS, path='/moye/oauth', httponly=True,
                            secure=self.secure, samesite='lax')
        return response

    async def load_authorization_code(self, client, authorization_code):
        with self.core.database() as db:
            row = db.execute('SELECT params FROM oauth_codes WHERE key=? AND expires>?',
                             (self.core.token_key(authorization_code), int(time.time()))).fetchone()
        if row:
            result = AuthorizationCode.model_validate_json(row['params'])
            if result.client_id == client.client_id and result.resource == self.resource:
                return result.model_copy(update={'code': authorization_code})
        return None

    async def exchange_authorization_code(self, client, authorization_code):
        with self.core.LOCK, self.core.database() as db, db:
            consumed = db.execute('DELETE FROM oauth_codes WHERE key=? AND uid=? AND expires>?',
                                  (self.core.token_key(authorization_code.code), authorization_code.subject, int(time.time())))
            if consumed.rowcount != 1:
                raise TokenError('invalid_grant', '授权码无效或已使用。')
            return self._issue(db, client.client_id, authorization_code.subject, authorization_code.scopes,
                               secrets.token_hex(16), int(time.time()) + REFRESH_SECONDS)

    def _valid_user(self, db, uid, scopes):
        user = db.execute('SELECT * FROM users WHERE id=?', (uid,)).fetchone()
        if user and (not {ADMIN_PASSWORD, SKILL_PASSWORD_REQUEST}.intersection(scopes) or user['admin']) and (
                PROFILE_WRITE not in scopes or user['account'].lower() != 'guest'):
            return user
        return None

    def _issue(self, db, client_id, uid, scopes, grant, refresh_expiry):
        now = int(time.time())
        if not self._valid_user(db, uid, scopes):
            raise TokenError('invalid_grant', '账号授权已失效。')
        db.execute('DELETE FROM oauth_tokens WHERE expires<=?', (now,))
        access, refresh = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        lifetime = min(ACCESS_SECONDS, refresh_expiry - now)
        shared = (grant, uid, client_id, self.resource, ' '.join(scopes))
        db.executemany('INSERT INTO oauth_tokens VALUES(?,?,?,?,?,?,?,?)', [
            (self.core.token_key(access), 'access', *shared, now + lifetime),
            (self.core.token_key(refresh), 'refresh', *shared, refresh_expiry),
        ])
        return OAuthToken(access_token=access, token_type='Bearer', expires_in=lifetime,
                          refresh_token=refresh, scope=' '.join(scopes))

    def _token(self, db, token, kind):
        if not re.fullmatch(r'[A-Za-z0-9_-]{43}', token):
            return None
        row = db.execute('SELECT * FROM oauth_tokens WHERE key=? AND kind=? AND resource=? AND expires>?',
                         (self.core.token_key(token), kind, self.resource, int(time.time()))).fetchone()
        if row and self._valid_user(db, row['uid'], row['scopes'].split()):
            return row
        return None

    async def load_refresh_token(self, client, refresh_token):
        with self.core.database() as db:
            row = self._token(db, refresh_token, 'refresh')
        if row and row['client'] == client.client_id:
            return RefreshToken(token=refresh_token, client_id=row['client'], scopes=row['scopes'].split(),
                                expires_at=row['expires'], resource=row['resource'], subject=row['uid'])
        return None

    async def exchange_refresh_token(self, client, refresh_token, scopes):
        with self.core.LOCK, self.core.database() as db, db:
            row = self._token(db, refresh_token.token, 'refresh')
            if not row or row['client'] != client.client_id or not set(scopes) <= set(row['scopes'].split()):
                raise TokenError('invalid_grant', '刷新令牌无效或已使用。')
            db.execute('DELETE FROM oauth_tokens WHERE grant_id=?', (row['grant_id'],))
            return self._issue(db, client.client_id, row['uid'], scopes, row['grant_id'], row['expires'])

    async def load_access_token(self, token):
        with self.core.database() as db:
            row = self._token(db, token, 'access')
        if row:
            return AccessToken(token=token, client_id=row['client'], scopes=row['scopes'].split(),
                               expires_at=row['expires'], resource=row['resource'], subject=row['uid'],
                               claims={'iss': self.base})
        return None

    verify_token = load_access_token

    async def revoke_token(self, token):
        with self.core.LOCK, self.core.database() as db, db:
            row = db.execute('SELECT uid,client,grant_id FROM oauth_tokens WHERE key=?',
                             (self.core.token_key(token.token),)).fetchone()
            if row:
                db.execute('DELETE FROM oauth_tokens WHERE grant_id=?', (row['grant_id'],))
                db.execute('''DELETE FROM knowledge_clients WHERE uid=? AND client=? AND NOT EXISTS (
                    SELECT 1 FROM oauth_tokens t WHERE t.uid=knowledge_clients.uid
                    AND t.client=knowledge_clients.client AND t.expires>?)''', (row['uid'], row['client'], time.time()))

    def require_user(self, db, token, scope):
        row = self._token(db, token.token, 'access') if token else None
        self.core.require(row, 401, '墨页授权已失效，请重新连接。')
        scopes = row['scopes'].split()
        self.core.require(scope in scopes, 403, '缺少所需的 MCP 授权。')
        return self._valid_user(db, row['uid'], scopes)


def hmac_equal(left, right):
    return hmac.compare_digest(left.encode(), right.encode())
