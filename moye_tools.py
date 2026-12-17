"""The MCP tool surface for a single authorized 墨页 account."""
import json
import re
import subprocess
import time
from contextlib import contextmanager
from typing import Annotated, Literal
from urllib.parse import urlencode

from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.auth.settings import AuthSettings
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import CallToolResult, TextContent, ToolAnnotations
from pydantic import Field
from starlette.concurrency import run_in_threadpool

from moye_oauth import ADMIN_PASSWORD, CONVERT, PROFILE_READ, PROFILE_WRITE, WORKSPACE_READ, WORKSPACE_WRITE
from moye_knowledge import FEEDBACK_SCOPE, READ_SCOPE, SUBMIT_SCOPE, passages
from moye_storage import normalized

PAGE_SIZE = Annotated[int, Field(ge=1, le=100)]
OFFSET = Annotated[int, Field(ge=0)]
READ = ToolAnnotations(readOnlyHint=True, openWorldHint=False)
CREATE = ToolAnnotations(readOnlyHint=False, destructiveHint=False, openWorldHint=False)
UPDATE = ToolAnnotations(readOnlyHint=False, destructiveHint=True, openWorldHint=False)
CODES = {400: 'INVALID_INPUT', 401: 'UNAUTHORIZED', 403: 'FORBIDDEN', 404: 'NOT_FOUND',
         409: 'CONFLICT', 413: 'TOO_LARGE', 503: 'UNAVAILABLE'}


def build_tools(core, oauth, storage, knowledge):
    mcp = MCPServer('moye', title='墨页文档', version='1.5.0', website_url=oauth.base + '/',
                    instructions='业务问题请用 search_knowledge 检索知识库，核对条件、例外，引用 citation.url。资料不足时说明缺少的依据。文档读写使用独立的工作区权限。',
                    token_verifier=oauth, auth=AuthSettings(issuer_url=oauth.base, resource_server_url=oauth.resource,
                                                          validate_token_resource=True))

    @contextmanager
    def access(scope):
        try:
            with core.LOCK, core.database() as db, db:
                user = oauth.require_user(db, get_access_token(), scope)
                yield db, user
        except core.Problem as error:
            raise ToolError(f'{CODES.get(error.code, "FAILED")}：{error.message}') from None
        except (OSError, UnicodeError, ValueError):
            raise ToolError('UNAVAILABLE：墨页存储暂时不可读写。') from None

    def document_url(doc_id):
        return oauth.base + '/?' + urlencode({'doc': doc_id})

    def results(db, user, folder_id, name, unavailable=None):
        query = normalized(name.strip()) if name else ''
        ordered = [storage.describe(doc, folder_name, key) for key, _, doc, folder_name in
                   storage.entries(db, user, folder_id, unavailable) if query in normalized(doc['title'])]
        return sorted(ordered, key=lambda entry: (normalized(entry['folder_name']), normalized(entry['title']), entry['id']))

    def locate(db, user, document_id, title, folder, folder_id):
        selected = storage.resolve_folder(db, user, folder, folder_id)['id'] if (folder or folder_id) else None
        candidates = storage.document(db, user, document_id, title, selected)
        core.require(candidates, 404, '找不到指定文档。')
        if len(candidates) > 1:
            choices = [storage.describe(doc, folder_name, key) for key, _, doc, folder_name in candidates[:20]]
            raise ToolError('AMBIGUOUS_DOCUMENT：请提供文档 ID。' + json.dumps(choices, ensure_ascii=False))
        return candidates[0]

    def read_document(db, user, document_id, title, folder, folder_id):
        key, _, doc, folder_name = locate(db, user, document_id, title, folder, folder_id)
        return dict(storage.describe(doc, folder_name, key), content=doc['content'], version=storage.version(doc),
                    url=document_url(doc['id']))

    @mcp.tool(annotations=READ)
    def list_folders() -> dict:
        """查询当前账号可供 MCP 使用的目录及服务器本地根目录别名。"""
        with access(WORKSPACE_READ) as (db, user):
            folders = sorted(storage.folders(db, user), key=lambda folder: normalized(folder['name']))
            return {'folders': folders, 'server_roots': storage.root_aliases(user)}

    @mcp.tool(annotations=CREATE)
    def create_folder(name: str, storage_type: Literal['cloud', 'server-local'] = 'cloud',
                      root: str | None = None) -> dict:
        """新增云盘目录，或在指定授权根目录下新增服务器本地目录。"""
        with access(WORKSPACE_WRITE) as (db, user):
            return storage.create_folder(db, user, name, storage_type, root)

    @mcp.tool(annotations=READ)
    def list_documents(folder: str | None = None, folder_id: str | None = None,
                       title: str | None = None, limit: PAGE_SIZE = 50, offset: OFFSET = 0) -> dict:
        """可选按目录名称或 ID 筛选，再按文档名称搜索。"""
        with access(WORKSPACE_READ) as (db, user):
            selected = storage.resolve_folder(db, user, folder, folder_id)['id'] if (folder or folder_id) else None
            unavailable = []
            docs = results(db, user, selected, title, unavailable)
            after = offset + limit
            return {'documents': docs[offset:after], 'next_offset': after if after < len(docs) else None,
                    'unavailable_folders': unavailable}

    @mcp.tool(annotations=READ)
    def get_document(document_id: str | None = None, title: str | None = None,
                     folder: str | None = None, folder_id: str | None = None) -> dict:
        """使用文档 ID，或使用文档名称和可选目录，读取 Markdown 和当前版本。"""
        with access(WORKSPACE_READ) as (db, user):
            return read_document(db, user, document_id, title, folder, folder_id)

    @mcp.tool(annotations=CREATE)
    def create_document(title: str, folder: str | None = None, folder_id: str | None = None,
                        content: str = '') -> dict:
        """在指定目录创建 Markdown 文档，目录未指定时使用默认目录。"""
        with access(WORKSPACE_WRITE) as (db, user):
            selected = storage.resolve_folder(db, user, folder, folder_id)
            return storage.create_document(db, user, selected, title, content)

    @mcp.tool(annotations=UPDATE)
    def update_document(content: str, version: str, document_id: str | None = None, title: str | None = None,
                        folder: str | None = None, folder_id: str | None = None,
                        mode: Literal['replace', 'append'] = 'replace') -> dict:
        """更新现有文档。使用 get_document 返回的版本。追加按原文写入，换行由调用者提供。"""
        with access(WORKSPACE_WRITE) as (db, user):
            key, snapshot, doc, folder_name = locate(db, user, document_id, title, folder, folder_id)
            core.require(version == storage.version(doc), 409, '文档版本已变更，请重新读取再修改。')
            updated = doc['content'] + content if mode == 'append' else content
            storage.document_size(updated)
            doc.update(content=updated, updatedAt=int(time.time() * 1000))
            result = dict(storage.describe(doc, folder_name, key), version=storage.version(doc))
            storage.save(db, user, key, snapshot)
            return result

    @mcp.tool(annotations=READ)
    def get_profile() -> dict:
        """查看当前授权账号的账号名、真实名称、邮箱、手机号。"""
        with access(PROFILE_READ) as (_, user):
            return {key: user[key] for key in ('account', 'name', 'email', 'phone')}

    @mcp.tool(annotations=UPDATE)
    def update_profile(name: str | None = None, email: str | None = None, phone: str | None = None) -> dict:
        """修改自己的真实名称、邮箱或手机号。未传入的字段不更改。"""
        fields = {key: value for key, value in {'name': name, 'email': email, 'phone': phone}.items() if value is not None}
        with access(PROFILE_WRITE) as (db, user):
            core.require(fields, 400, '请输入要修改的资料。')
            profile = core.update_profile(db, user, fields)
            return {key: profile[key] for key in ('account', 'name', 'email', 'phone')}

    @mcp.tool(annotations=UPDATE)
    def admin_reset_password(account: str, new_password: str) -> dict:
        """系统管理员直接重置指定账号的密码。需要额外改密授权，旧会话及 MCP 授权会失效。"""
        with access(ADMIN_PASSWORD) as (db, user):
            target = db.execute('SELECT id,account FROM users WHERE account=?', (account.strip(),)).fetchone()
            return core.admin_reset_password(db, user, target, new_password)

    def convert_html(html):
        try:
            reply = subprocess.run(['node', '--max-old-space-size=256', str(core.ROOT / 'scripts' / 'convert-html.cjs')],
                                   input=json.dumps({'html': html}), text=True, encoding='utf-8',
                                   capture_output=True, cwd=core.ROOT, timeout=12, check=True)
            return json.loads(reply.stdout)
        except (OSError, subprocess.SubprocessError, ValueError):
            raise ToolError('CONVERSION_FAILED：转换失败，请检查 HTML 内容或将内容分段后重试。') from None

    @mcp.tool(annotations=READ)
    async def html_to_markdown(html: str) -> dict:
        """离线转换 HTML 字符串，返回 Markdown 和表格处理提示。"""
        with access(CONVERT):
            core.require(len(html.encode()) <= 2 * 1024 * 1024, 413, '转换的 HTML 最多 2 MiB。')
        return await run_in_threadpool(convert_html, html)

    @mcp.tool(annotations=READ)
    def search(query: str) -> CallToolResult:
        """检索墨页文档。只读知识连接可直接传业务问题，取得固定版本的引用。"""
        token = get_access_token()
        if READ_SCOPE in token.scopes and WORKSPACE_READ not in token.scopes:
            with access(READ_SCOPE) as (db, user):
                hits = knowledge.search(db, user, query, client=token.client_id, limit=30)
                payload = {'results': [{'id': f"kb:{i['id']}:{i['version']}:{i['citation']['passage']}",
                                        'title': i['title'], 'url': i['citation']['url']} for i in hits['results']]}
        else:
            with access(WORKSPACE_READ) as (db, user):
                items = results(db, user, None, query, [])[:30]
                payload = {'results': [{'id': doc['id'], 'title': doc['title'], 'url': document_url(doc['id'])}
                                       for doc in items]}
        return CallToolResult(content=[TextContent(type='text', text=json.dumps(payload, ensure_ascii=False))])

    @mcp.tool(annotations=READ)
    def fetch(id: str) -> CallToolResult:
        """使用 search 的结果 ID 读取 Markdown 文档或被引用的知识段落。"""
        ref = re.fullmatch(r'kb:([0-9a-f]{32}):([0-9]{1,10}):([a-z0-9-]{1,80})', id)
        if ref:
            with access(READ_SCOPE) as (db, user):
                key, version, anchor = ref.groups()
                card = knowledge.get(db, user, key, int(version), get_access_token().client_id, documents=False)
                excerpt = next((text for a, _, text in passages(card) if a == anchor), None)
                core.require(excerpt is not None, 404, '找不到引用段落。')
                payload = {'id': id, 'title': card['title'], 'text': excerpt,
                           'url': card['url'] + '&' + urlencode({'passage': anchor}),
                           'metadata': {'version': card['version'], 'content_type': card['content_type'],
                                        'availability': card['availability'], 'conditions': card['conditions'],
                                        'exceptions': card['exceptions']}}
        else:
            with access(WORKSPACE_READ) as (db, user):
                doc = read_document(db, user, id, None, None, None)
                payload = {'id': doc['id'], 'title': doc['title'], 'text': doc['content'], 'url': doc['url']}
        return CallToolResult(content=[TextContent(type='text', text=json.dumps(payload, ensure_ascii=False))])

    @mcp.tool(annotations=READ)
    def list_knowledge_spaces() -> dict:
        """列出此 Agent 获准读取的个人、企业与行业知识空间。"""
        with access(READ_SCOPE) as (db, user):
            return {'spaces': knowledge.spaces(db, user, get_access_token().client_id)}

    @mcp.tool(annotations=READ)
    def search_knowledge(query: str, space_id: str | None = None, scenario: str = '',
                         limit: PAGE_SIZE = 20) -> dict:
        """直接传入业务问题。使用 citation.excerpt 和 citation.url 引用命中的生效版本。核对条件、例外和冲突，缺少依据时指出待核对信息。"""
        with access(READ_SCOPE) as (db, user):
            return knowledge.search(db, user, query, space_id, scenario, limit, get_access_token().client_id)

    @mcp.tool(annotations=READ)
    def get_knowledge(card_id: str, version: Annotated[int, Field(ge=1, le=2**31-1)] | None = None) -> dict:
        """读取发布版本的规则、例外、来源及引用链接。历史版本可用于追溯。"""
        with access(READ_SCOPE) as (db, user):
            token = get_access_token()
            return knowledge.get(db, user, card_id, version, token.client_id,
                                 documents=WORKSPACE_READ in token.scopes)

    @mcp.tool(annotations=CREATE)
    def submit_knowledge(space_id: str, rule: str, title: str = '', scenario: str = '', summary: str = '',
                         conditions: str = '', exceptions: str = '', sources: list[dict] | None = None,
                         questions: str = '', cases: str = '', rule_key: str = '',
                         effective_on: str = '', expires_on: str = '', related: list[dict] | None = None,
                         card_id: str | None = None, base_version: int | None = None,
                         content_type: Literal['document', 'rule'] = 'rule') -> dict:
        """提交需人工审核的知识草稿。来源包含 title、excerpt、可选 locator，亦可传 document_id 和 document_version。"""
        body = dict(locals())
        body['related'] = related or []
        body['sources'] = sources or []
        with access(SUBMIT_SCOPE) as (db, user):
            token = get_access_token()
            if body['related']:
                oauth.require_user(db, token, READ_SCOPE)
            return knowledge.submit(db, user, space_id, body, token.client_id,
                                    documents=WORKSPACE_READ in token.scopes)

    @mcp.tool(annotations=CREATE)
    def submit_feedback(card_id: str, version: Annotated[int, Field(ge=1, le=2**31-1)],
                        outcome: Literal['accepted', 'adjusted', 'rejected', 'counterexample'],
                        note: str, result: str = '') -> dict:
        """对引用的发布版本提交应用反馈，记录原因和可选的实际业务结果。"""
        with access(FEEDBACK_SCOPE) as (db, user):
            return knowledge.feedback(db, user, card_id, version, outcome, note, result, get_access_token().client_id)

    return mcp
