"""Single HTTP listener for 墨页, OAuth and the MCP transport."""
import base64
import binascii
import hmac
import io
import json
import mimetypes
import re
import time
import zipfile
from contextlib import asynccontextmanager
from urllib.parse import parse_qsl, unquote_plus, urlsplit

from mcp.server.auth.handlers.authorize import AuthorizationHandler
from mcp.server.auth.handlers.register import RegistrationHandler
from mcp.server.auth.handlers.revoke import RevocationHandler
from mcp.server.auth.handlers.token import TokenHandler
from mcp.server.auth.middleware.client_auth import AuthenticationError, ClientAuthenticator
from mcp.server.auth.routes import build_metadata
from mcp.server.auth.settings import ClientRegistrationOptions, RevocationOptions
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import AnyHttpUrl
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import FormData
from starlette.middleware.cors import CORSMiddleware
from starlette.responses import FileResponse, JSONResponse, RedirectResponse, Response
from starlette.routing import Route, request_response

from moye_oauth import DEFAULT_SCOPES, SCOPE_LABELS, SKILL_PASSWORD_REQUEST, OAuth, secure_url
from moye_skill_auth import DEVICE_GRANT, DEVICE_PATH, PASSWORD_PATH, SkillAuthorization
from moye_knowledge import Knowledge
from moye_storage import Storage
from moye_tools import build_tools

SECURE_HEADERS = {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
                  'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer'}
PUBLIC_FILES = {'index.html', 'app.js', 'account.js', 'directory.js', 'styles.css', 'accounts.css', 'content.css'}


class StandardClientAuth(ClientAuthenticator):
    async def authenticate_request(self, request):
        form = await request.form()
        client_id = form.get('client_id')
        secret = form.get('client_secret')
        authorization = request.headers.get('authorization', '')
        mode = 'client_secret_post' if secret is not None else 'none'
        if authorization:
            try:
                scheme, encoded = authorization.split()
                if scheme.lower() != 'basic' or secret is not None:
                    raise ValueError()
                raw_id, raw_secret = base64.b64decode(encoded, validate=True).decode().split(':', 1)
                raw_id = unquote_plus(raw_id)
                if client_id is not None and client_id != raw_id:
                    raise ValueError()
                client_id, secret, mode = raw_id, unquote_plus(raw_secret), 'client_secret_basic'
            except (ValueError, UnicodeError, binascii.Error):
                raise AuthenticationError('Invalid client authentication') from None
        client = await self.provider.get_client(client_id) if isinstance(client_id, str) else None
        if not client or client.token_endpoint_auth_method != mode:
            raise AuthenticationError('Invalid client authentication')
        if mode != 'none' and (not isinstance(secret, str) or not client.client_secret or
                               not hmac.compare_digest(secret.encode(), client.client_secret.encode())):
            raise AuthenticationError('Invalid client authentication')
        if client.client_secret_expires_at and client.client_secret_expires_at <= time.time():
            raise AuthenticationError('Client secret has expired')
        # The SDK's grant and revocation models include form fields even for HTTP Basic.
        normalized_form = dict(form)
        normalized_form.setdefault('client_id', client_id)
        normalized_form.setdefault('client_secret', '')
        request._form = FormData(normalized_form)
        return client


def create_app(core, base, port):
    base = base.rstrip('/')
    parts = urlsplit(base)
    if not secure_url(base) or parts.path != '/moye' or parts.query:
        raise ValueError('MOYE_PUBLIC_BASE_URL 必须是墨页的 HTTPS（或本机 HTTP）访问地址，并以 /moye 结尾。')
    canonical_origin = f'{parts.scheme}://{parts.netloc}'
    config_path = core.DATA / 'mcp.json'
    config = json.loads(config_path.read_text('utf-8')) if config_path.is_file() else {}
    origins = list(dict.fromkeys([canonical_origin, f'http://127.0.0.1:{port}', f'http://localhost:{port}',
                                  *config.get('browser_origins', [])]))
    if any(urlsplit(origin).path or urlsplit(origin).query or not secure_url(origin) for origin in origins):
        raise ValueError('browser_origins 必须是 HTTPS 或回环来源，不包含路径。')
    hosts = [parts.netloc, f'127.0.0.1:{port}', f'localhost:{port}']
    oauth = OAuth(core, base, config)
    skill = SkillAuthorization(oauth, config.get('skill_admin_client'))
    storage = Storage(core, config.get('server_roots', {}))
    knowledge = Knowledge(core, storage, base)
    oauth.knowledge = knowledge
    mcp = build_tools(core, oauth, storage, knowledge)
    mcp_http = mcp.streamable_http_app(streamable_http_path='/moye/mcp', json_response=True,
                                       max_request_body_size=16 * 1024 * 1024, max_sessions=256,
                                       transport_security=TransportSecuritySettings(allowed_hosts=hosts,
                                                                                  allowed_origins=origins))
    mcp_endpoint = CORSMiddleware(mcp_http, allow_origins=origins, allow_methods=['GET', 'POST', 'DELETE'],
                                   allow_headers=['Authorization', 'Content-Type', 'Mcp-Session-Id',
                                                  'MCP-Protocol-Version', 'Mcp-Method', 'Mcp-Name', 'Last-Event-ID'],
                                   expose_headers=['WWW-Authenticate', 'Mcp-Session-Id', 'MCP-Protocol-Version'])
    registration_options = ClientRegistrationOptions(enabled=True, valid_scopes=list(SCOPE_LABELS),
                                                       default_scopes=DEFAULT_SCOPES)
    oauth_metadata = build_metadata(AnyHttpUrl(base), None, registration_options, RevocationOptions(enabled=True))
    metadata = oauth_metadata.model_dump(mode='json', exclude_none=True)
    metadata['token_endpoint_auth_methods_supported'] = ['none', 'client_secret_basic', 'client_secret_post']
    metadata['revocation_endpoint_auth_methods_supported'] = metadata['token_endpoint_auth_methods_supported']
    metadata['client_id_metadata_document_supported'] = bool(oauth.metadata_urls)
    metadata['device_authorization_endpoint'] = base + '/oauth/device_authorization'
    metadata['grant_types_supported'].append(DEVICE_GRANT)
    if skill.admin_enabled:
        metadata['scopes_supported'].append(SKILL_PASSWORD_REQUEST)
        metadata['moye_skill_password_reset_endpoint'] = base + '/oauth/skill/password-reset'
    for name in ('authorization_endpoint', 'token_endpoint', 'registration_endpoint', 'revocation_endpoint'):
        metadata[name] = base + '/oauth/' + metadata[name].rsplit('/', 1)[-1]
    authenticator = StandardClientAuth(oauth)
    authorize = AuthorizationHandler(oauth)
    register = RegistrationHandler(oauth, registration_options)
    token = TokenHandler(oauth, authenticator)
    revoke = RevocationHandler(oauth, authenticator)

    def error(status, message):
        return JSONResponse({'error': message}, status_code=status)

    async def read_body(request, limit):
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > limit:
                raise core.Problem(413, '请求内容超过大小限制。')
            body.extend(chunk)
        return bytes(body)

    async def web_api(request):
        request_parts = request.path_params['route']
        try:
            body = {}
            if request.method != 'GET':
                origin = request.headers.get('Origin')
                mtype = request.headers.get('Content-Type', '').split(';')[0]
                core.require(mtype == 'application/json' and request.headers.get('X-Moye-Request') == '1'
                             and (not origin or urlsplit(origin).netloc == request.headers.get('Host')),
                             403, '请求来源无效。')
                body = json.loads(await read_body(request, core.MAX_BODY))
                core.require(isinstance(body, dict), 400, '请求内容无效。')

            def run():
                handler = core.WebAPI(request, base, storage, knowledge)
                with core.database() as db:
                    if request.method == 'POST' and request_parts == 'recover':
                        return core.recover_password(db, body, handler.client_ip), None
                    with core.LOCK, db:
                        return handler.api(db, request_parts, body), handler.cookie

            result, cookie = await run_in_threadpool(run)
            return JSONResponse(result, headers={'Set-Cookie': cookie} if cookie else {})
        except core.Problem as exc:
            return error(exc.code, exc.message)
        except (ValueError, TypeError, RecursionError):
            return error(400, '请求格式无效。')
        except Exception:
            return error(500, '服务器读写失败，请检查存储并重试。')

    def privseek_connector(request):
        endpoint = base + '/mcp'
        zh = '在授权的墨页知识库中按业务问题查找经验和规则，引用带版本的原文段落。'
        en = 'Find practices and rules in authorized Moye libraries and cite the original versioned passage.'
        metadata = {
            'name': '墨页知识库', 'name_zh': '墨页知识库', 'name_en': 'Moye Knowledge',
            'description': en, 'description_zh': zh, 'description_en': en,
            'source': 'moye-knowledge', 'type': 'mcp', 'auth_mode': 'server-side', 'version': '1.0.0',
            'examples_zh': ['查询销量翻倍时的补货判断依据，并引用原文。', '查找一次性团购订单的复核规则。'],
            'examples_en': ['Find guidance on replenishment after a sales spike and cite its source.',
                            'Find the review rules for one-off group orders.'],
            'server_auth': {'auth_type': 'mcp_oauth', 'data': {'mcp_oauth': {'server_url': endpoint}}},
        }
        config = {'mcpServers': {'moye': {'type': 'streamableHttp', 'url': endpoint, 'timeout': 30000,
                                          'headers': {'Content-Type': 'application/json'}}}}
        data = io.BytesIO()
        with zipfile.ZipFile(data, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
            for filename, content in [('connector-meta.json', metadata), ('mcp.json', config)]:
                archive.writestr('moye-knowledge/' + filename, json.dumps(content, ensure_ascii=False, indent=2))
            archive.writestr('moye-knowledge/con.svg', (core.ROOT / 'assets/favicon.svg').read_bytes())
        return Response(data.getvalue(), media_type='application/zip',
                        headers={'Content-Disposition': 'attachment; filename="moye-knowledge.zip"'})

    def share_page(request):
        shell = (core.ROOT / 'index.html').read_text('utf-8')
        shell = shell.replace('<body class="at-login">', '<body class="share-page share-loading">')
        return Response(shell, media_type='text/html', headers={'X-Robots-Tag': 'noindex, nofollow'})

    def static_file(request):
        relative = request.path_params.get('relative') or 'index.html'
        allowed = relative in PUBLIC_FILES or relative.startswith(('vendor/', 'assets/'))
        file = core.ROOT / relative
        if (not allowed or any(p in ('.', '..', '') for p in relative.split('/'))
                or not file.is_file() or core.ROOT not in file.resolve().parents):
            return error(404, '文件不存在。')
        if file.suffix == '.eot':
            mime = 'application/vnd.ms-fontobject'
        else:
            mime = mimetypes.guess_type(file.name)[0]
        return FileResponse(file, media_type=mime,
                            headers={'X-Frame-Options': 'SAMEORIGIN'} if relative == 'vendor/drawio/drawio.html' else {})

    def oauth_error(code, status=400):
        return JSONResponse({'error': code}, status_code=status)

    async def form_fields(request, limit=32768, field_limit=32):
        core.require(request.headers.get('content-type', '').split(';')[0] == 'application/x-www-form-urlencoded',
                     400, '请求格式无效。')
        fields = parse_qsl((await read_body(request, limit)).decode(), keep_blank_values=True,
                          max_num_fields=field_limit)
        values = dict(fields)
        core.require(len(fields) == len(values), 400, '请求字段重复。')
        return values

    async def oauth_form(request, handler, *, is_token=False):
        try:
            values = await form_fields(request)
            if values.get('resource') not in (None, oauth.resource):
                return oauth_error('invalid_target')
            if is_token and values.get('grant_type') == DEVICE_GRANT:
                if request.headers.get('authorization'):
                    return oauth_error('invalid_client', 401)
                return await run_in_threadpool(skill.exchange_device, values)
            if (is_token and values.get('grant_type') == 'authorization_code'
                    and not re.fullmatch(r'[A-Za-z0-9._~-]{43,128}', values.get('code_verifier', ''))):
                return oauth_error('invalid_grant')
            request._form = FormData(values)
            return await handler.handle(request)
        except core.Problem as exc:
            return oauth_error('invalid_request', exc.code)
        except (ValueError, UnicodeError):
            return oauth_error('invalid_request')

    async def oauth_token(request):
        return await oauth_form(request, token, is_token=True)

    async def oauth_revoke(request):
        return await oauth_form(request, revoke)

    async def oauth_authorize(request):
        if len(request.url.query) > 16384:
            return oauth_error('invalid_request')
        return await authorize.handle(request)

    async def oauth_dcr(request):
        try:
            if request.headers.get('content-type', '').split(';')[0] != 'application/json':
                return oauth_error('invalid_client_metadata')
            body = await read_body(request, 32768)
            def rate_limit():
                with core.LOCK, core.database() as db, db:
                    core.limit_requests(db, 'oauth-register:' + (request.client.host if request.client else 'unknown'), 60, 60)
            await run_in_threadpool(rate_limit)
            request._body = body
            return await register.handle(request)
        except core.Problem as exc:
            return oauth_error('invalid_client_metadata', exc.code)
        except (ValueError, TypeError):
            return oauth_error('invalid_client_metadata')

    async def browser_form(request, handler):
        if request.method == 'GET':
            return await run_in_threadpool(handler, request)
        origin = request.headers.get('origin')
        if origin != canonical_origin and not (origin in (None, 'null') and request.headers.get('sec-fetch-site') == 'same-origin'):
            return error(403, '授权表单来源无效。')
        try:
            return await run_in_threadpool(handler, request, await form_fields(request, 32768, 512))
        except core.Problem as exc:
            return error(exc.code, exc.message)
        except ValueError:
            return oauth_error('invalid_request')

    async def consent(request):
        return await browser_form(request, oauth.consent)

    async def skill_device(request):
        return await browser_form(request, skill.device_page)

    async def skill_device_authorization(request):
        try:
            values = await form_fields(request)
            if values.get('resource') not in (None, oauth.resource):
                return oauth_error('invalid_target')
            if request.headers.get('authorization') or 'client_secret' in values:
                return oauth_error('invalid_client', 401)
            ip = request.client.host if request.client else 'unknown'
            return await run_in_threadpool(skill.issue_device, values, ip)
        except core.Problem as exc:
            return oauth_error('slow_down' if exc.code == 429 else 'invalid_request', exc.code)
        except ValueError:
            return oauth_error('invalid_request')

    async def skill_password_reset(request):
        try:
            values = await form_fields(request)
            return await run_in_threadpool(skill.start_password_reset,
                                           request.headers.get('authorization', ''), values.get('account'))
        except core.Problem as exc:
            return oauth_error('slow_down' if exc.code == 429 else 'invalid_request', exc.code)
        except ValueError:
            return oauth_error('invalid_request')

    async def skill_password_status(request):
        try:
            values = await form_fields(request)
            return await run_in_threadpool(skill.password_status, values.get('status_code', ''))
        except (ValueError, core.Problem):
            return oauth_error('invalid_request')

    async def skill_password_confirm(request):
        return await browser_form(request, skill.password_page)

    def discovery(request):
        return JSONResponse(metadata)

    def resource_discovery(request):
        return JSONResponse({'resource': oauth.resource, 'authorization_servers': [base],
                             'scopes_supported': list(SCOPE_LABELS), 'bearer_methods_supported': ['header']})

    def redirect_to_home(request):
        return RedirectResponse('/moye/', status_code=302)

    def public_route(path, endpoint, method):
        cors = CORSMiddleware(request_response(endpoint), allow_origins=['*'], allow_methods=[method],
                              allow_headers=['Authorization', 'MCP-Protocol-Version', 'Content-Type'])
        return Route(path, cors, methods=[method, 'OPTIONS'])

    @asynccontextmanager
    async def lifespan(app):
        async with mcp.session_manager.run():
            yield

    application = Starlette(lifespan=lifespan, routes=[
        Route('/', redirect_to_home),
        Route('/moye', redirect_to_home),
        Route('/moye/share', share_page),
        Route('/moye/mcp', mcp_endpoint, methods=['GET', 'POST', 'DELETE', 'OPTIONS']),
        public_route('/.well-known/oauth-authorization-server/moye', discovery, 'GET'),
        public_route('/.well-known/oauth-protected-resource/moye/mcp', resource_discovery, 'GET'),
        Route('/moye/oauth/authorize', oauth_authorize),
        public_route('/moye/oauth/register', oauth_dcr, 'POST'),
        public_route('/moye/oauth/token', oauth_token, 'POST'),
        public_route('/moye/oauth/revoke', oauth_revoke, 'POST'),
        Route('/moye/oauth/consent', consent, methods=['GET', 'POST']),
        public_route('/moye/oauth/device_authorization', skill_device_authorization, 'POST'),
        Route(DEVICE_PATH, skill_device, methods=['GET', 'POST']),
        Route('/moye/oauth/skill/password-reset', skill_password_reset, methods=['POST']),
        Route('/moye/oauth/skill/password-reset/status', skill_password_status, methods=['POST']),
        Route(PASSWORD_PATH, skill_password_confirm, methods=['GET', 'POST']),
        Route('/moye/api/{route:path}', web_api, methods=['GET', 'POST', 'PUT', 'DELETE']),
        Route('/moye/connectors/privseek.zip', privseek_connector),
        Route('/moye/{relative:path}', static_file),
    ])

    async def app(scope, receive, send):
        if scope['type'] != 'http':
            await application(scope, receive, send)
            return

        async def send_secure(message):
            if message['type'] == 'http.response.start':
                headers = message.get('headers', [])
                names = {key.lower() for key, _ in headers}
                message['headers'] = headers + [(key.lower().encode(), value.encode()) for key, value in SECURE_HEADERS.items()
                                                if key.lower().encode() not in names]
            await send(message)

        host = next((value.decode('latin-1') for key, value in scope['headers'] if key == b'host'), '')
        if host not in hosts:
            await error(400, '墨页访问地址无效。')(scope, receive, send_secure)
            return
        await application(scope, receive, send_secure)

    return app
