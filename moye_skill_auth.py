"""Device authorization and browser-confirmed password resets for 墨页知识."""
import html
import re
import secrets
import time
from urllib.parse import urlencode

from starlette.responses import JSONResponse

from moye_knowledge import FEEDBACK_SCOPE, READ_SCOPE, SUBMIT_SCOPE
from moye_oauth import (ADMIN_PASSWORD, DEFAULT_SCOPES, FLOW_SECONDS, REFRESH_SECONDS, SCOPE_LABELS,
                        SKILL_CLIENT, SKILL_CLIENT_NAME, SKILL_PASSWORD_REQUEST, hmac_equal)

DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code'
DEVICE_INTERVAL = 5
DEVICE_COOKIE = 'moye_skill_device'
PASSWORD_COOKIE = 'moye_skill_password'
USER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
DEVICE_PATH = '/moye/oauth/device'
PASSWORD_PATH = '/moye/oauth/skill/password-reset/confirm'
SECRET_PATTERN = r'[A-Za-z0-9_-]{43}'

SKILL_SCOPES = {*DEFAULT_SCOPES, SKILL_PASSWORD_REQUEST, READ_SCOPE, SUBMIT_SCOPE, FEEDBACK_SCOPE}


def auth_error(code, status=400):
    return JSONResponse({'error': code}, status_code=status)


class SkillAuthorization:
    def __init__(self, oauth, admin_client_id):
        self.oauth = oauth
        self.core = oauth.core
        self.admin_client_id = admin_client_id
        if admin_client_id is not None and (not isinstance(admin_client_id, str) or not self.admin_enabled):
            raise ValueError('skill_admin_client 必须指向获准改密的专用 OAuth 客户端。')

    @property
    def admin_enabled(self):
        client = self.oauth.clients.get(self.admin_client_id)
        return bool(client and (not client.client_secret_expires_at or client.client_secret_expires_at > time.time())
                    and ADMIN_PASSWORD in self.oauth._allowed_scopes(self.admin_client_id, [ADMIN_PASSWORD]))

    def issue_device(self, values, ip):
        if values.get('client_id') != SKILL_CLIENT:
            return auth_error('invalid_client', 401)
        scopes = list(dict.fromkeys(values.get('scope', '').split()))
        if not scopes or not set(scopes) <= SKILL_SCOPES:
            return auth_error('invalid_scope')
        if SKILL_PASSWORD_REQUEST in scopes and not self.admin_enabled:
            return auth_error('admin_reset_unavailable', 403)

        device_code = secrets.token_urlsafe(32)
        now = int(time.time())
        with self.core.LOCK, self.core.database() as db, db:
            self.core.limit_requests(db, 'skill-device:' + ip, 30, 60)
            db.execute('DELETE FROM skill_device_grants WHERE expires<=?', (now,))
            while True:
                code = ''.join(secrets.choice(USER_CODE_ALPHABET) for _ in range(8))
                user_code = code[:4] + '-' + code[4:]
                result = db.execute(
                    'INSERT OR IGNORE INTO skill_device_grants VALUES(?,?,?,?,?,?,NULL,?,NULL)',
                    (self.core.token_key(device_code), self.core.token_key(user_code),
                     ' '.join(scopes), now + FLOW_SECONDS, DEVICE_INTERVAL, now, 'pending'))
                if result.rowcount:
                    break

        verification_url = self.oauth.base + '/oauth/device'
        return JSONResponse({'device_code': device_code, 'user_code': user_code,
                             'verification_uri': verification_url,
                             'verification_uri_complete': verification_url + '?' + urlencode({'user_code': user_code}),
                             'expires_in': FLOW_SECONDS, 'interval': DEVICE_INTERVAL})

    def exchange_device(self, values):
        if values.get('client_id') != SKILL_CLIENT or 'client_secret' in values:
            return auth_error('invalid_client', 401)
        code = values.get('device_code', '')
        if not re.fullmatch(SECRET_PATTERN, code):
            return auth_error('invalid_grant')
        now = int(time.time())
        key = self.core.token_key(code)
        with self.core.LOCK, self.core.database() as db, db:
            record = db.execute('SELECT * FROM skill_device_grants WHERE device_key=?', (key,)).fetchone()
            if not record:
                return auth_error('expired_token')
            if record['expires'] <= now or record['state'] == 'denied':
                db.execute('DELETE FROM skill_device_grants WHERE device_key=?', (key,))
                return auth_error('expired_token' if record['expires'] <= now else 'access_denied')
            if record['state'] == 'pending':
                too_soon = record['next_poll'] > now
                interval = record['interval'] + (5 if too_soon else 0)
                db.execute('UPDATE skill_device_grants SET interval=?, next_poll=? WHERE device_key=?',
                           (interval, now + interval, key))
                return auth_error('slow_down' if too_soon else 'authorization_pending')
            scopes = record['scopes'].split()
            db.execute('DELETE FROM skill_device_grants WHERE device_key=?', (key,))
            if not self.oauth._valid_user(db, record['uid'], scopes):
                return auth_error('invalid_grant')
            token = self.oauth._issue(db, SKILL_CLIENT, record['uid'], scopes,
                                      secrets.token_hex(16), now + REFRESH_SECONDS)
            return JSONResponse({**token.model_dump(mode='json', exclude_none=True), 'moye_subject': record['uid']})

    def device_page(self, request, form=None):
        code = (request.query_params if form is None else form).get('user_code', '').strip().upper()
        try:
            if not code and form is None:
                return self.oauth._login_page(
                    '连接墨页知识',
                    '<h2>连接墨页知识</h2><form method="get" action="' + DEVICE_PATH + '">'
                    '<label for="user-code">一次性核对码</label>'
                    '<input id="user-code" class="dialog-input" name="user_code" maxlength="9" required>'
                    '<button class="button button-primary">继续</button></form>', form_action="'self'")
            self.core.require(re.fullmatch(rf'[{USER_CODE_ALPHABET}]{{4}}-[{USER_CODE_ALPHABET}]{{4}}', code),
                              400, '核对码无效。')
            key = self.core.token_key(code)
            with self.core.LOCK, self.core.database() as db, db:
                row = db.execute('SELECT * FROM skill_device_grants WHERE user_key=? AND expires>?',
                                 (key, int(time.time()))).fetchone()
                self.core.require(row and row['state'] == 'pending', 400, '授权链接失效，请返回助手重新连接。')
                if form is None:
                    return self._device_form(db, key, code, row)
                self._check_csrf(request, form, row, DEVICE_COOKIE)
                if form.get('decision') == 'deny':
                    db.execute("UPDATE skill_device_grants SET state='denied', csrf=NULL WHERE user_key=?", (key,))
                    return self._result('已拒绝授权', DEVICE_COOKIE, DEVICE_PATH)
                self.core.require(form.get('decision') == 'approve', 400, '请选择是否授权。')
                try:
                    user = self.core.authenticate(db, form.get('username'), form.get('password'))
                    scopes = row['scopes'].split()
                    if user['account'].lower() == 'guest':
                        scopes = [scope for scope in scopes if scope != 'profile:write']
                    self.core.require(scopes, 403, '此账号没有请求的权限。')
                    if SKILL_PASSWORD_REQUEST in scopes:
                        self.core.require(self.admin_enabled and user['admin'], 403, '仅管理员可以申请重置密码。')
                except self.core.Problem as error:
                    return self._device_form(db, key, code, row, error.message, form.get('username', '')[:48])
                db.execute("UPDATE skill_device_grants SET state='approved', uid=?, scopes=?, csrf=NULL WHERE user_key=?",
                           (user['id'], ' '.join(scopes), key))
                return self._result('授权成功', DEVICE_COOKIE, DEVICE_PATH)
        except self.core.Problem as error:
            return self._problem_page(error)

    def _device_form(self, db, key, code, row, error='', username=''):
        csrf = secrets.token_urlsafe(32)
        db.execute('UPDATE skill_device_grants SET csrf=? WHERE user_key=?', (self.core.token_key(csrf), key))
        labels = {**SCOPE_LABELS, SKILL_PASSWORD_REQUEST: '发起由管理员在墨页网页确认的重置密码请求'}
        permissions = ''.join('<li>' + html.escape(labels[scope]) + '</li>' for scope in row['scopes'].split())
        context = ('<p>确认此核对码与助手显示的一致 <strong>' + code + '</strong></p>'
                   '<details class="mcp-permissions" open><summary>请求的权限</summary><ul>' + permissions +
                   '</ul></details>')
        fields = self.oauth.login_fields.replace('name="username"',
                                                 'name="username" value="' + html.escape(username) + '"', 1)
        return self._form('登录并授权墨页知识', DEVICE_PATH, DEVICE_COOKIE, csrf, 'user_code', code,
                          fields, context, '登录并授权', error)

    def start_password_reset(self, authorization, account):
        if not self.admin_enabled:
            return auth_error('admin_reset_unavailable', 403)
        match = re.fullmatch(r'Bearer (' + SECRET_PATTERN + r')', authorization, re.IGNORECASE)
        if not match:
            return auth_error('invalid_token', 401)
        if not isinstance(account, str) or not 1 <= len(account.strip()) <= 48:
            return auth_error('invalid_request')

        with self.core.LOCK, self.core.database() as db, db:
            token = self.oauth._token(db, match[1], 'access')
            if not token:
                return auth_error('invalid_token', 401)
            if token['client'] != SKILL_CLIENT or SKILL_PASSWORD_REQUEST not in token['scopes'].split():
                return auth_error('insufficient_scope', 403)
            target = db.execute('SELECT id,account FROM users WHERE account=?', (account.strip(),)).fetchone()
            if not target:
                return auth_error('account_not_found', 404)
            self.core.limit_requests(db, 'skill-reset:' + token['uid'], 10, 60)
            db.execute('DELETE FROM skill_password_requests WHERE expires<=?', (int(time.time()),))
            browser_code, status_code = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
            db.execute('INSERT INTO skill_password_requests VALUES(?,?,?,?,?,?,NULL,?)',
                       (self.core.token_key(browser_code), self.core.token_key(status_code), token['uid'],
                        token['grant_id'], target['id'], int(time.time()) + FLOW_SECONDS, 'pending'))
        return JSONResponse({'verification_uri': self.oauth.base + '/oauth/skill/password-reset/confirm?' +
                             urlencode({'request': browser_code}), 'status_code': status_code,
                             'expires_in': FLOW_SECONDS})

    def password_status(self, status_code):
        if not re.fullmatch(SECRET_PATTERN, status_code):
            return auth_error('invalid_request')
        with self.core.database() as db:
            item = db.execute('SELECT state FROM skill_password_requests WHERE status_key=? AND expires>?',
                              (self.core.token_key(status_code), int(time.time()))).fetchone()
        return JSONResponse({'status': item['state'] if item else 'expired'})

    def password_page(self, request, form=None):
        code = (request.query_params if form is None else form).get('request', '')
        try:
            self.core.require(self.admin_enabled, 403, '此站点尚未启用墨页知识管理员改密。')
            self.core.require(re.fullmatch(SECRET_PATTERN, code), 400, '改密请求无效。')
            key = self.core.token_key(code)
            with self.core.LOCK, self.core.database() as db, db:
                record = db.execute('SELECT * FROM skill_password_requests WHERE browser_key=? AND expires>?',
                                    (key, int(time.time()))).fetchone()
                self.core.require(record and record['state'] == 'pending', 400, '改密请求已结束或过期。')
                ua = db.execute('SELECT id,account,admin FROM users WHERE id=?', (record['uid'],)).fetchone()
                target = db.execute('SELECT id,account FROM users WHERE id=?', (record['target_uid'],)).fetchone()
                active = db.execute(
                    '''SELECT 1 FROM oauth_tokens WHERE grant_id=? AND uid=? AND client=? AND resource=?
                       AND expires>? AND kind='refresh' AND instr(' ' || scopes || ' ', ?) > 0''',
                    (record['grant_id'], record['uid'], SKILL_CLIENT, self.oauth.resource, int(time.time()),
                     ' ' + SKILL_PASSWORD_REQUEST + ' ')).fetchone()
                self.core.require(active and ua and ua['admin'], 403, '管理员授权已失效。')
                self.core.require(target, 404, '找不到指定账号。')
                if form is None:
                    return self._password_form(db, key, code, ua, target)
                self._check_csrf(request, form, record, PASSWORD_COOKIE)
                if form.get('decision') == 'deny':
                    db.execute("UPDATE skill_password_requests SET state='denied', csrf=NULL WHERE browser_key=?", (key,))
                    return self._result('已取消密码重置', PASSWORD_COOKIE, PASSWORD_PATH)
                self.core.require(form.get('decision') == 'approve', 400, '请选择是否重置密码。')
                try:
                    actor = self.core.authenticate(db, ua['account'], form.get('password'))
                    self.core.admin_reset_password(db, actor, target, form.get('new_password'))
                except self.core.Problem as error:
                    return self._password_form(db, key, code, ua, target, error.message)
                db.execute("UPDATE skill_password_requests SET state='updated', csrf=NULL WHERE browser_key=?", (key,))
                return self._result('密码重置成功', PASSWORD_COOKIE, PASSWORD_PATH)
        except self.core.Problem as error:
            return self._problem_page(error)

    def _password_form(self, db, key, code, user, target, error=''):
        csrf = secrets.token_urlsafe(32)
        db.execute('UPDATE skill_password_requests SET csrf=? WHERE browser_key=?', (self.core.token_key(csrf), key))
        context = ('<p>管理员 <strong>' + html.escape(user['account']) + '</strong></p>'
                   '<p>重置账号 <strong>' + html.escape(target['account']) + '</strong> 的密码</p>')
        fields = ('<label for="login-password">管理员密码</label>'
                  '<input id="login-password" name="password" type="password" class="dialog-input" required '
                  'autocomplete="current-password" maxlength="128">'
                  '<label for="new-password">目标账号的新密码</label>'
                  '<input id="new-password" name="new_password" type="password" class="dialog-input" required '
                  'autocomplete="new-password" minlength="8" maxlength="128">')
        return self._form('确认密码重置', PASSWORD_PATH, PASSWORD_COOKIE, csrf, 'request', code,
                          fields, context, '确认重置', error)

    def _form(self, title, path, cookie, csrf, field, value, fields, context, approve, error):
        card = (f'<h2>{title}</h2><form id="login-form" method="post" action="{path}">'
                f'<input type="hidden" name="{field}" value="{value}"><input type="hidden" name="csrf" value="{csrf}">'
                + context + fields + '<div id="login-error" role="alert">' + html.escape(error) + '</div>'
                '<div class="mcp-consent-actions"><button class="button button-primary" name="decision" value="approve">'
                + approve + '</button><button class="button button-outline" name="decision" value="deny" formnovalidate>'
                '取消</button></div></form>')
        response = self.oauth._login_page(title, card, form_action="'self'")
        response.set_cookie(cookie, csrf, max_age=FLOW_SECONDS, path=path, httponly=True,
                            secure=self.oauth.secure, samesite='lax')
        return response

    def _check_csrf(self, request, form, row, cookie):
        csrf = form.get('csrf', '')
        self.core.require(csrf and row['csrf'] and hmac_equal(csrf, request.cookies.get(cookie, ''))
                          and hmac_equal(self.core.token_key(csrf), row['csrf']), 403, '请重新打开请求页面。')

    def _result(self, title, cookie, path):
        response = self.oauth._login_page(title, '<div class="mcp-authorized"><h2>' + title +
                                          '</h2><p>请返回 AI 助手。</p></div>')
        response.delete_cookie(cookie, path=path, httponly=True, secure=self.oauth.secure, samesite='lax')
        return response

    def _problem_page(self, error):
        return self.oauth._login_page('墨页知识',
                                      '<h2>无法继续</h2><p role="alert">' + html.escape(error.message) + '</p>',
                                      status=error.code)
