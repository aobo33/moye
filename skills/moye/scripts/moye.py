"""墨页知识 client. Requires Python 3.9+, HTTPS and the Python standard library."""
import argparse
import contextlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser

DEFAULT_SITE = 'https://privseek.cn/moye'
CLIENT_ID = 'moye-knowledge-skill'
DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code'
PASSWORD_SCOPE = 'skill:password-request'
VERSION = '2025-11-25'
ERRORS = {
    'authorization_required': '请先登录并授权墨页。',
    'access_denied': '用户取消了授权。',
    'expired_token': '授权已过期，请重新打开墨页登录页。',
    'account_changed': '本次登录的墨页账号与原授权不同，请明确切换账号后再试。',
    'network_error': '无法访问墨页站点，请检查 HTTPS 地址和宿主网络权限。',
    'device_authorization_unavailable': '此站点尚未启用墨页知识设备授权。',
    'admin_reset_unavailable': '此站点尚未启用墨页知识管理员改密。',
}
TOOLS = {
    'list_folders': 'workspace:read', 'list_documents': 'workspace:read', 'get_document': 'workspace:read',
    'search': 'workspace:read', 'fetch': 'workspace:read', 'create_folder': 'workspace:write',
    'create_document': 'workspace:write', 'update_document': 'workspace:write', 'get_profile': 'profile:read',
    'update_profile': 'profile:write', 'html_to_markdown': 'convert',
    'list_knowledge_spaces': 'knowledge:read', 'search_knowledge': 'knowledge:read',
    'get_knowledge': 'knowledge:read', 'submit_knowledge': 'knowledge:submit',
    'submit_feedback': 'knowledge:feedback',
}


class Failure(Exception):
    def __init__(self, code, message=None):
        super().__init__(message or ERRORS.get(code, code))
        self.code = code


def normalize_site(value):
    try:
        parts = urllib.parse.urlsplit(value.strip().rstrip('/'))
        if not parts.hostname or parts.username or parts.password or parts.query or parts.fragment:
            raise ValueError()
        if not re.fullmatch(r'(?:[A-Za-z0-9._-]+|\[[A-Fa-f0-9:]+\])(?::[0-9]{1,5})?', parts.netloc):
            raise ValueError()
        if parts.scheme != 'https' and not (parts.scheme == 'http' and parts.hostname in ('127.0.0.1', 'localhost', '::1')):
            raise ValueError()
        if parts.path not in ('', '/moye'):
            raise ValueError()
        return f'{parts.scheme}://{parts.netloc.lower()}/moye'
    except ValueError as error:
        raise Failure('invalid_site', '请指定墨页站点的 HTTPS 地址，路径为 /moye。') from error


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def http(url, form=None, payload=None, headers=None, method=None):
    headers = dict(headers or {})
    data = None
    if form is not None:
        data = urllib.parse.urlencode(form).encode()
        headers['Content-Type'] = 'application/x-www-form-urlencoded'
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode()
        headers['Content-Type'] = 'application/json'
    request = urllib.request.Request(url, data, headers, method=method)
    try:
        try:
            response = urllib.request.build_opener(NoRedirect()).open(request, timeout=30)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            status = response.code
            raw = response.read(20 * 1024 * 1024 + 1)
            if len(raw) > 20 * 1024 * 1024:
                raise Failure('response_too_large', '墨页返回内容超过客户端的大小限制。')
            try:
                result = json.loads(raw) if raw else {}
            except ValueError:
                if status < 300:
                    raise Failure('invalid_response', '墨页返回了无法解析的响应。') from None
                result = {}
            if not isinstance(result, dict):
                raise Failure('invalid_response', '墨页返回了无法解析的响应。')
            return status, result, response.headers
    except (OSError, urllib.error.URLError):
        raise Failure('network_error') from None


def unwrap(response):
    status, result, _ = response
    if 200 <= status < 300:
        return result
    raise Failure(result.get('error', 'http_' + str(status)))


class State:
    def __init__(self, site, session):
        self.site = site
        self.path = None
        if session:
            directory = Path(session)
            info = directory.lstat()
            if not stat.S_ISDIR(info.st_mode) or (os.name == 'posix' and
                    (info.st_uid != os.getuid() or info.st_mode & 0o077)):
                raise Failure('unsafe_session', '请选择当前用户的私有会话目录。')
            self.path = directory / 'moye-state.json'
        elif sys.platform != 'darwin':
            raise Failure('session_required', '先创建私有会话目录，然后在同一会话的调用中复用该目录。')
        else:
            directory = Path.home() / 'Library' / 'Caches' / CLIENT_ID
            directory.mkdir(mode=0o700, exist_ok=True)
        self.lock_path = directory / 'moye-state.lock'
        self.all = {}
        self.data = {}

    @contextlib.contextmanager
    def locked(self):
        flags = os.O_CREAT | os.O_RDWR | getattr(os, 'O_NOFOLLOW', 0)
        with os.fdopen(os.open(self.lock_path, flags, 0o600), 'r+b') as lock:
            if os.name == 'nt':
                import msvcrt
                msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX)
            self.load()
            yield self

    def load(self):
        if self.path is not None:
            try:
                with os.fdopen(os.open(self.path, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0)), 'r') as file:
                    self.all = json.load(file)
            except FileNotFoundError:
                self.all = {}
            self.data = self.all.setdefault(self.site, {})
        else:
            reply = subprocess.run(['/usr/bin/security', 'find-generic-password', '-s', CLIENT_ID,
                                    '-a', self.site, '-w'], capture_output=True, text=True)
            if reply.returncode not in (0, 44):
                raise Failure('keychain_error', '无法读取 macOS 登录钥匙串，可用私有会话目录重新授权。')
            self.data = json.loads(reply.stdout) if reply.returncode == 0 else {}

    def save(self):
        if self.path is not None:
            with tempfile.NamedTemporaryFile(mode='w', dir=self.path.parent, delete=False) as file:
                temporary = Path(file.name)
                if self.data:
                    self.all[self.site] = self.data
                else:
                    self.all.pop(self.site, None)
                try:
                    json.dump(self.all, file, separators=(',', ':'))
                    file.close()
                    os.replace(temporary, self.path)
                finally:
                    temporary.unlink(missing_ok=True)
            return

        # Pass the secret over stdin to the macOS Keychain utility and suppress its echo.
        # Hex input avoids command parsing or escaping of the serialized state.
        state_hex = json.dumps(self.data, separators=(',', ':')).encode().hex()
        command = f'add-generic-password -U -s {CLIENT_ID} -a {self.site} -X {state_hex}\n'
        subprocess.run(['/usr/bin/security', '-i'], input=command, text=True, capture_output=True)
        check = subprocess.run(['/usr/bin/security', 'find-generic-password', '-s', CLIENT_ID,
                                '-a', self.site, '-w'], capture_output=True, text=True)
        if check.returncode or check.stdout.strip() != bytes.fromhex(state_hex).decode():
            raise Failure('keychain_error', '无法保存 macOS 登录钥匙串，可用私有会话目录重新授权。')


def discovery(site):
    origin = site.removesuffix('/moye')
    metadata = unwrap(http(origin + '/.well-known/oauth-authorization-server/moye'))
    routes = {
        'issuer': site, 'token_endpoint': site + '/oauth/token',
        'device_authorization_endpoint': site + '/oauth/device_authorization',
        'revocation_endpoint': site + '/oauth/revoke',
    }
    if 'device_authorization_endpoint' not in metadata:
        raise Failure('device_authorization_unavailable')
    for key, expected in routes.items():
        if metadata.get(key) != expected:
            raise Failure('invalid_authorization_site', '墨页返回的授权地址与所选站点不一致。')
    return metadata


def open_link(site, url, path, auto_open):
    parts = urllib.parse.urlsplit(url)
    if url.split('?', 1)[0] != site + path or parts.fragment:
        raise Failure('invalid_authorization_site', '墨页返回的确认页不属于所选站点。')
    if auto_open:
        try:
            return webbrowser.open(url, new=2)
        except webbrowser.Error:
            return False
    return False


def login(state, scopes, switch, auto_open):
    site = state.site
    metadata = discovery(site)
    active = state.data.get('active', {})
    wanted = set(scopes) | (set() if switch else set(active.get('scope', '').split()))
    pending = state.data.get('device', {})
    if (pending.get('expires', 0) <= time.time() or set(pending.get('scope', [])) != wanted
            or pending.get('switch') != switch):
        issued = unwrap(http(metadata['device_authorization_endpoint'],
                             form={'client_id': CLIENT_ID, 'scope': ' '.join(sorted(wanted)),
                                   'resource': site + '/mcp'}))
        pending = {'code': issued['device_code'], 'user_code': issued['user_code'],
                   'url': issued['verification_uri_complete'], 'scope': sorted(wanted), 'switch': switch,
                   'expires': time.time() + issued['expires_in'], 'interval': issued['interval'],
                   'next_poll': time.time()}
        state.data['device'] = pending
        state.save()
    opened = open_link(site, pending['url'], '/oauth/device', auto_open)
    return {'status': 'authorization_pending', 'verification_uri': pending['url'],
            'user_code': pending['user_code'], 'opened': opened}


def revoke(site, token):
    unwrap(http(site + '/oauth/revoke', form={'client_id': CLIENT_ID, 'token': token,
                                             'token_type_hint': 'refresh_token'}))


def poll_login(state):
    pending = state.data.get('device')
    now = time.time()
    if not pending or pending['expires'] <= now:
        state.data.pop('device', None)
        state.save()
        raise Failure('expired_token')
    if pending['next_poll'] > now:
        return {'status': 'authorization_pending', 'retry_after': max(1, int(pending['next_poll'] - now + 1))}
    status, result, _ = http(state.site + '/oauth/token',
                             form={'grant_type': DEVICE_GRANT, 'client_id': CLIENT_ID,
                                   'device_code': pending['code'], 'resource': state.site + '/mcp'})
    if status != 200:
        error = result.get('error', 'http_' + str(status))
        if error in ('authorization_pending', 'slow_down'):
            if error == 'slow_down':
                pending['interval'] += 5
            pending['next_poll'] = time.time() + pending['interval']
            state.save()
            return {'status': 'authorization_pending', 'retry_after': pending['interval']}
        if error in ('expired_token', 'access_denied', 'invalid_grant'):
            del state.data['device']
            state.save()
        raise Failure(error)

    old = state.data.get('active')
    del state.data['device']
    if old and not pending['switch'] and old['moye_subject'] != result['moye_subject']:
        state.save()
        revoke(state.site, result['refresh_token'])
        raise Failure('account_changed')
    result['expires'] = time.time() + result['expires_in']
    state.data['active'] = result
    state.save()
    if old:
        try:
            revoke(state.site, old['refresh_token'])
        except Failure:
            pass
    return {'status': 'authorized', 'scopes': result['scope'].split()}


def access(state, scope, force=False):
    token = state.data.get('active')
    if not token or scope not in token['scope'].split():
        raise Failure('authorization_required')
    if not force and token['expires'] > time.time() + 10:
        return token['access_token']
    status, result, _ = http(state.site + '/oauth/token', form={
        'grant_type': 'refresh_token', 'client_id': CLIENT_ID, 'refresh_token': token['refresh_token'],
        'resource': state.site + '/mcp',
    })
    if status != 200:
        if result.get('error') == 'invalid_grant':
            del state.data['active']
            state.save()
            raise Failure('authorization_required')
        raise Failure(result.get('error', 'http_' + str(status)))
    result['expires'] = time.time() + result['expires_in']
    result['moye_subject'] = token['moye_subject']
    state.data['active'] = result
    state.save()
    return result['access_token']


def mcp_call(state, name, arguments):
    scope = TOOLS[name]
    url = state.site + '/mcp'
    headers = {'Accept': 'application/json, text/event-stream', 'Authorization': 'Bearer ' + access(state, scope)}

    def rpc(method, params, number=None):
        data = {'jsonrpc': '2.0', 'method': method, 'params': params}
        if number is not None:
            data['id'] = number
        return http(url, payload=data, headers=headers)

    init = {'protocolVersion': VERSION, 'capabilities': {}, 'clientInfo': {'name': 'moye', 'version': '1.0.0'}}
    reply = rpc('initialize', init, 1)
    if reply[0] == 401:
        headers['Authorization'] = 'Bearer ' + access(state, scope, force=True)
        reply = rpc('initialize', init, 1)
    initialized = unwrap(reply)
    info = initialized.get('result', {})
    if 'protocolVersion' not in info:
        raise Failure('mcp_initialize_failed', '墨页 MCP 初始化失败。')
    headers['MCP-Protocol-Version'] = info['protocolVersion']
    headers['Mcp-Session-Id'] = reply[2].get('Mcp-Session-Id', '')
    try:
        unwrap(rpc('notifications/initialized', {}))
        response = unwrap(rpc('tools/call', {'name': name, 'arguments': arguments}, 2))
        if 'error' in response:
            raise Failure('mcp_error', response['error'].get('message', '工具调用失败。'))
        result = response['result']
        if result.get('isError'):
            raise Failure('tool_error', result.get('content', [{}])[0].get('text', '工具调用失败。'))
        return result
    finally:
        if headers['Mcp-Session-Id']:
            try:
                http(url, headers=headers, method='DELETE')
            except Failure:
                pass


def start_reset(state, account, auto_open):
    metadata = discovery(state.site)
    route = '/oauth/skill/password-reset'
    if metadata.get('moye_skill_password_reset_endpoint') != state.site + route:
        raise Failure('admin_reset_unavailable')
    token = access(state, PASSWORD_SCOPE)
    result = unwrap(http(state.site + route, form={'account': account},
                         headers={'Authorization': 'Bearer ' + token}))
    opened = open_link(state.site, result['verification_uri'], route + '/confirm', auto_open)
    state.data['reset'] = result['status_code']
    state.save()
    return {'status': 'confirmation_pending', 'verification_uri': result['verification_uri'], 'opened': opened}


def reset_status(state):
    code = state.data.get('reset')
    if not code:
        raise Failure('no_reset_pending', '没有等待确认的密码重置请求。')
    result = unwrap(http(state.site + '/oauth/skill/password-reset/status', form={'status_code': code}))
    if result['status'] != 'pending':
        del state.data['reset']
        state.save()
    return result


def main():
    parser = argparse.ArgumentParser(description='墨页知识')
    parser.add_argument('--site', default=DEFAULT_SITE)
    parser.add_argument('--session-dir')
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('session')
    login_parser = commands.add_parser('login')
    login_parser.add_argument('scopes', nargs='+', choices=sorted({*TOOLS.values(), PASSWORD_SCOPE}))
    login_parser.add_argument('--switch', action='store_true')
    login_parser.add_argument('--open-browser', action='store_true')
    poll_parser = commands.add_parser('poll')
    poll_parser.add_argument('--wait', type=int, choices=range(1, 46), metavar='1–45', default=1)
    call_parser = commands.add_parser('call')
    call_parser.add_argument('tool', choices=TOOLS)
    reset_parser = commands.add_parser('reset-password')
    reset_parser.add_argument('account')
    reset_parser.add_argument('--open-browser', action='store_true')
    commands.add_parser('reset-status')
    commands.add_parser('logout')
    args = parser.parse_args()
    if args.command == 'session':
        return {'session_dir': tempfile.mkdtemp(prefix='moye-skill-')}

    state = State(normalize_site(args.site), args.session_dir)
    if args.command == 'poll':
        deadline = time.monotonic() + args.wait
        while True:
            with state.locked():
                result = poll_login(state)
            delay = result.get('retry_after')
            if not delay or time.monotonic() + delay >= deadline:
                return result
            time.sleep(delay)

    with state.locked():
        if args.command == 'login':
            return login(state, args.scopes, args.switch, args.open_browser)
        if args.command == 'call':
            content = json.load(sys.stdin)
            if not isinstance(content, dict):
                raise Failure('invalid_arguments', '请用 JSON 对象提供工具参数。')
            return mcp_call(state, args.tool, content)
        if args.command == 'reset-password':
            return start_reset(state, args.account, args.open_browser)
        if args.command == 'reset-status':
            return reset_status(state)
        token = state.data.get('active')
        if token:
            revoke(state.site, token['refresh_token'])
        state.data.clear()
        state.save()
        return {'status': 'disconnected'}


if __name__ == '__main__':
    try:
        result = main()
        print(json.dumps(result, ensure_ascii=False))
    except Failure as error:
        print(json.dumps({'error': error.code, 'message': str(error)}, ensure_ascii=False))
        sys.exit(1)
    except (OSError, ValueError, KeyError, TypeError):
        print(json.dumps({'error': 'client_error', 'message': '无法读取墨页会话、参数或服务响应。'}, ensure_ascii=False))
        sys.exit(1)
