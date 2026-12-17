# 墨页 MCP 接入与部署

墨页账号服务与 MCP 共用一个端口。运行 `npm start` 后，本机可连接 `http://127.0.0.1:8765/moye/mcp`。线上必须使用客户端可以访问的 HTTPS 地址，例如 `https://moye.example.com/moye/mcp`。云端客户端访问不到用户电脑的回环地址。

在客户端添加自定义 MCP 服务，传输选 **Streamable HTTP**，认证选 **OAuth**。使用墨页登录页登录并确认请求的权限。看到「授权成功」后，点击「返回客户端」完成连接。墨页的「使用指南」可查看当前连接地址，头像菜单的「MCP 授权」可撤销连接。

## 目录设置

云盘随账号服务启用。服务器本地目录是部署服务器上由墨页管理的磁盘目录，可跨设备访问。用户通过浏览器选取的电脑目录仍只适用于当前设备。

服务器本地根目录须由部署者创建并授权给墨页服务的系统账号。在私有数据目录中的 `mcp.json` 添加配置，然后重启服务：

```json
{
  "server_roots": {
    "work": {
      "path": "/srv/moye-work",
      "users": ["替换为已授权账号的32位小写十六进制用户ID"]
    }
  },
  "oauth_clients": {},
  "client_metadata_urls": [],
  "browser_origins": []
}
```

用户 ID 可由部署者从私有 SQLite 数据库查询，也出现在管理员的用户列表接口。以该 ID 限制授权，账号改名后不改变目录归属。每个根目录下由墨页新建账号及目录子目录，并维护当前版本链接。备份时保留整个数据目录及已配置的服务器本地根目录。根目录应独立于源码和账号数据目录，由墨页系统账号独占写入。

## 工具调用

| 工具 | 参数与结果 |
| --- | --- |
| `list_folders` | 返回目录 ID、名称、存储类型和当前账号可选的服务器根目录别名。 |
| `create_folder` | `name`，可选 `storage_type`（`cloud` 默认或 `server-local`），可选授权别名 `root`。多个获准别名时需指定。 |
| `create_document` | `title`，可选 `folder_id` 或 `folder`、`content`。目录未指定时使用「默认目录」。 |
| `list_documents` | 可选 `folder_id` 或 `folder`、`title`、`limit`、`offset`，返回下一页偏移量。 |
| `get_document` | 传 `document_id`，或 `title` 加可选 `folder_id` 或 `folder`。返回正文、版本和网页链接。 |
| `update_document` | 同样定位文档，传回读取时的 `version`，提交 `content`，`mode` 可设为 `replace` 或 `append`。追加模式保留传入内容的换行。同名时改用 ID，版本冲突时先重新读取。 |
| `get_profile`、`update_profile` | 查询当前账号资料，或传入修改的 `name`、`email`、`phone`。 |
| `admin_reset_password` | `account` 和 `new_password`。仅限系统管理员为预注册的专用客户端确认改密授权后使用。目标账号旧会话和 MCP 授权失效。 |
| `html_to_markdown` | `html`，返回 Markdown 和表格处理统计。 |
| `search`、`fetch` | ChatGPT 检索约定，分别使用 `query` 和文档 `id`。引用链接打开墨页网页。 |

MCP 没有删除工具。普通文档及资料功能的授权范围为 `workspace:read workspace:write profile:read profile:write convert`。如需从 MCP 改密，在私有 `oauth_clients` 配置中预注册专用客户端，设置 `client_secret_basic` 或 `client_secret_post` 及客户端密钥，并在其 `scope` 中加入 `admin:password`。该客户端需明确请求此权限，由系统管理员在权限清单中确认。普通 Agent 的授权不含改密权限。新密码会经过发起调用的 Agent，请选择可信客户端。

## 线上 HTTPS

1. 用 Python 3.12 和 Node.js 24 LTS 安装依赖，保留现有 `MOYE_DATA_DIR`。
2. 设置 `MOYE_PUBLIC_BASE_URL=https://moye.example.com/moye`，在 Nginx 后启动墨页，继续监听 `127.0.0.1:8765`。
3. 在 HTTPS 虚拟主机引入 [Nginx 配置示例](../config/moye-nginx.conf)，转发站点和两条 OAuth 发现路由，运行 `nginx -t` 再重载。现有站点若已有 `/moye/` 路由，用示例中的代理设置更新该路由。
4. 核对访问 `/moye/mcp` 返回 `401` 和 OAuth 发现链接，随后从客户端完成授权并执行一次只读查询。

支持动态客户端注册。若客户端需要预注册，在私有配置的 `oauth_clients` 中用其客户端 ID 配置回调地址、令牌认证方式及允许的范围。例如公开客户端可填 `redirect_uris`、`token_endpoint_auth_method: "none"`、`grant_types: ["authorization_code", "refresh_token"]`、`response_types: ["code"]` 和 `scope`。使用客户端元数据文档的产品，需要将其确切的公开 HTTPS 元数据地址加入 `client_metadata_urls`。浏览器客户端若需直接发起跨域请求，可把确切的来源加入 `browser_origins`。

## 客户端接入与验证

| 客户端 | 配置入口或前提 | 验证状态 |
| --- | --- | --- |
| ChatGPT | 在允许自定义 MCP 的工作区添加 HTTPS 连接，并选 OAuth。知识检索使用只读工具。 | 待在 HTTPS 环境实测 |
| Claude Code | 执行 `claude mcp add --transport http moye <墨页MCP地址>`，然后在 `/mcp` 完成授权。 | 待在 HTTPS 环境实测 |
| Antigravity | MCP 配置中的 `serverUrl` 指向墨页地址，从客户端发起 OAuth 登录。 | 待在 HTTPS 环境实测 |
| Grok、WorkBuddy、豆包工作、千问办公 | 以当前产品版本是否允许添加自定义 Streamable HTTP MCP 并完成 OAuth 为准。可用时使用同一地址。 | 待逐产品确认入口和实测 |

在本机运行 `npm run test:mcp` 可验证旧版和新版 MCP 协议、OAuth、目录隔离及网页共用存储。标准协议通过与各 Agent 产品实测通过是两项独立的验证。

## 墨页知识 Skill

用 `python3 scripts/build-moye-skill.py` 生成 `dist/moye-skill-workbuddy.zip` 和
`dist/moye-skill.zip`，分别用于 WorkBuddy 和支持 Agent Skills 格式的宿主（如 ChatGPT）。
安装 ZIP 后，在对话中提出第一个墨页任务。Skill 打开墨页授权登录页，或提供可点击的登录入口。
核对页面上的一次性核对码，填写墨页账号和密码，点击「登录并授权」。返回原对话后继续任务。
可在网页的「MCP 授权」中撤销「墨页知识」连接。

Skill 使用 Python 3.9+，并要求宿主脚本可以访问所选墨页站点。
自部署时，将站点的 HTTPS 地址（以 `/moye` 结尾）告诉助手。
升级墨页服务后，OAuth 发现文档应公布 `device_authorization_endpoint`；
已有 Nginx 的 `/moye/` 转发会覆盖新增接口。
在可用的 ChatGPT、WorkBuddy 工作区用全新会话确认 ZIP 安装、脚本出网、授权入口和任务恢复后，再标注这些平台的实测兼容状态。

如需启用 Skill 的网页管理员改密，在私有 `mcp.json` 中设置
`"skill_admin_client": "专用客户端的ID"`。它引用已有的 `oauth_clients` 条目，
该客户端须配置客户端密钥并拥有 `admin:password` 权限。重启墨页后，
授权发现文档会公布改密端点。管理员在墨页确认页重新验证身份，核对目标账号并输入新密码。
服务端复用 MCP 改密规则，Skill 只收到执行状态。

## 知识工作台工具

远程客户端连接现有的 `/moye/mcp`，使用 Streamable HTTP 和 OAuth。检索用途只需 `knowledge:read`。在授权页选择只读知识库并勾选允许读取的空间。已在使用的文档连接可重新授权；此前按空间分配的权限可在「知识库 → 连接 AI」查看与调整。读者权限、所选知识库和发布状态共同决定检索范围。

| 工具 | 用途 | 权限 |
| --- | --- | --- |
| `list_knowledge_spaces` | 列出获准读取的知识空间 | `knowledge:read` |
| `search_knowledge` | 直接传业务问题。命中返回 `citation.section`、`excerpt`、固定版本的 `citation.url`、内容类型、条件和例外。可加 `space_id` 和 `scenario` | `knowledge:read` |
| `get_knowledge` | 使用 `card_id` 和可选 `version` 获取条件、规则、来源、有效状态与版本链接 | `knowledge:read` |
| `submit_knowledge` | 提交目标空间、场景、规则和证据。修订时增加 `card_id` 和 `base_version` | `knowledge:submit` |
| `submit_feedback` | 按卡片及引用版本记录采纳、调整、驳回或反例 | `knowledge:feedback` |

只使用通用 `search` 和 `fetch` 的只读知识客户端也能按业务问题检索，取得带固定版本链接的原文片段。有文档读取权限的连接沿用原有文档搜索行为。

文档证据的定位使用 `document_id`、`document_version`、可选的 `locator` 和逐字 `excerpt`，读取与验证原文需另有 `workspace:read`。关联卡片需 `knowledge:read`。已发布的摘录可在目标知识空间内引用，原文链接仍由原文权限控制。旧版本可按版本号追溯。对同一规则标识命中的多条规则，请核对其场景和适用范围。
