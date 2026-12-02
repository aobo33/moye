# 墨页 · Markdown 文档

基于 [pandao/editor.md](https://github.com/pandao/editor.md) 和用户提供的 `editor.md-master.zip` 开发。支持 Markdown 编辑与实时预览、Markdown 转 HTML、HTML 转 Markdown。界面与操作提示为中文。

当前版本 **1.2.0**。支持账号登录、游客体验、管理员用户管理、线上云盘和本地目录。已部署到阿里云，可 [在线使用墨页](https://privseek.cn/moye/)。服务器路径和恢复步骤见 [阿里云部署记录](docs/deployment-aliyun.md)。

1.0.2 支持直接粘贴 Markdown 表格、网页/聊天界面的已排版表格，以及 Excel/表格软件的制表符数据。表格粘贴后自动转换为 Markdown，并在文档编辑页显示实时预览。

1.0.1 已修复富文本 HTML 合并表格转换时仍输出整张 HTML 的问题；支持展开跨行、跨列单元格，自动识别常见业务字段表头，并在转换状态中提示处理结果。

## 立即使用

**账号版**需要 Python 3.9 或更新版本。macOS 双击 `启动墨页.command`。也可在项目目录运行 `python3 server.py`，打开 [本机墨页](http://127.0.0.1:8765/moye/)。首次启动创建系统管理员 `aoboadmin`，首次设置密码时，请在终端按提示输入 8–128 字符。非交互启动前须设置 `MOYE_INITIAL_ADMIN_PASSWORD`。右上角头像菜单可查看资料、修改密码或退出登录。

**游客版**可直接双击 `index.html` 并选择「以游客身份体验」。浏览器草稿沿用旧版存储，支持编辑、导入和下载。项目自带全部前端资源，离线使用游客版无需安装依赖。

### 文档保存位置

| 选择 | 保存与读取 |
| --- | --- |
| 线上云盘目录 | 登录后默认打开 `/moye/doc/账号/`，路径由服务分配。同一服务上的同一账号可跨设备打开已保存文档。 |
| 本地存储目录 | 在「文档保存目录」选择电脑文件夹，读取该目录第一层的 `.md`、`.markdown`，编辑后写回。使用桌面 Chrome 或 Edge，通过 HTTPS 或本机回环地址访问。浏览器按账号记住选择，再次打开可能需要重新授权。 |
| 游客 | 仅使用当前浏览器草稿，保留路径显示为 `/moye/doc/default/`。游客没有服务器和本地目录读写权限。 |

侧栏「文档保存目录」可切换文档库。窄屏下从头像菜单进入。切换位置后可看到目标目录已有的文档。需要复制文档到另一处时，下载后在目标文档库导入。本地目录会生成 `.moye-workspace.json` 保存分类与显示名称。删除文档会删除对应目录文件，已下载到其他位置的副本仍可使用。「重新读取目录」可加载在其他应用中新增或修改的文件。

### 后台管理

系统管理员从「使用指南」上方进入「后台管理」。用户列表支持创建、编辑、重设密码、删除账号。账号和真实名称为必填，可补充邮箱、手机号，从 50 张人物、动物、花草、山水、星空头像中选择。删除用户会注销其会话。服务端按原用户标识保留最后一份云盘归档，同名新账号拥有独立空间。

## 三个主要入口

| 入口 | 使用方法 |
| --- | --- |
| 文档编辑 | 左侧编写 Markdown，右侧查看实时排版。工具栏支持标题、加粗、斜体、删除线、引用、列表、任务清单、链接、图片、代码块、表格、分隔线、撤销和重做。 |
| Markdown 转 HTML | 编辑当前文档，右侧查看 HTML 正文源码。可复制正文源码，或「导出 HTML」生成带排版样式、可独立打开的完整网页。 |
| HTML 转 Markdown | 粘贴 HTML 或导入 `.html/.htm` 文件，自动转换。可复制、下载 Markdown，或作为新文档放入编辑器继续编辑。 |

## 文件与草稿

- 导入 UTF-8 编码的 `.md`、`.markdown`、`.txt`、`.html`、`.htm` 文件；支持拖放，每次导入一个文件，单个文件最大 8 MB。
- Markdown 导入会新建文档，HTML 导入会进入转换区，均不会覆盖当前文档。
- 点击顶部文档名称可重命名。左侧可新建、切换、删除文档，删除需确认。
- 文档自动保存到当前选定的位置。标题下方会显示保存结果，保存失败时可下载副本。
- 游客可使用「保存 .md」或「导出 HTML」将重要内容保存到磁盘。导入会创建文档副本，在已授权的本地目录中直接编辑则会写回文件。
- 游客草稿与浏览器、页面位置有关。清理浏览器数据、使用隐私模式、更换浏览器或移动项目目录，可能使原有草稿不可用。
- 同时打开多个窗口时，检测到其他窗口更新会暂停当前窗口自动保存，避免静默覆盖。请下载当前内容后刷新。
- HTML 转换区是临时工作区；需下载结果或「在编辑器中打开」后保存。未处理的转换输入在关闭页面时会由浏览器提示。

## 我的文档与目录

- 首次只有一个「默认目录」，游客文档库含欢迎文档。升级后的原有文档也会自动归入此目录，正文、名称和排列顺序保留。
- 点击「我的文档」右侧的文件夹加号新增目录。目录名称为 1～40 个字符，不能留空或与现有目录重名。
- 将鼠标移到目录行，可使用「重命名目录」和「删除目录」；手机端会直接显示操作图标。默认目录也支持重命名，清空后可删除。
- **目录内有文档时不允许删除。** 请先移动或删除其中的文档；空目录删除前会再次确认。
- 点击目录选择它；已选目录可点击收起或展开。新建、导入和从 HTML 转换页打开的文档都会进入当前选中的目录。
- 点击当前文档顶部「移至其它目录」，或文档行的移动图标，弹出目录选择界面。选择目标目录并「确认移动」后完成分类调整；取消不作更改。当前目录不可作为目标。
- 目录行显示文档数量，文档标题下显示所在目录。移动当前文档后会选中目标目录，正文、名称与当前撤销记录保持不变。
- 空目录显示新建文档入口。删除最后一份文档后不会自动创建替代文档；所有空目录都删除后，界面保持空状态。此时新建文档会恢复「默认目录」。
- 手机端点击顶部文件夹图标打开「我的文档」，可完成同样的目录与移动操作。
- 目录用于整理当前文档库，分类跟随文档库保存。导出的 `.md` / `.html` 仍由浏览器下载。

## 直接粘贴表格

- **左侧编辑 Markdown 源码，右侧「实时预览」显示表格边框、表头和排版。** 左侧不会变成所见即所得的表格。
- 从网页或聊天界面复制已排版的表格时，浏览器通常提供 HTML 表格和纯文本。编辑器会识别 HTML 结构并转换为 Markdown；不会仅粘贴丢失结构的纯文本。
- 从 Excel 等表格软件复制的数据，如果只有制表符文本，也会转换为 Markdown 表格。支持带引号的单元格、单元格内换行和特殊字符。
- 剪贴板中已经是有效 Markdown 表格时，优先保留原文；不会用 HTML 版本覆盖，也不会自动猜测或改写单元格的业务含义。
- 在文档编辑页粘贴表格后自动显示「实时预览」；在 Markdown 转 HTML 页保留 HTML 源码视图。粘贴到正文中时会补齐必要的空行。
- 普通文本、代码示例及代码块中的粘贴保留原有行为。表格粘贴可用一次撤销恢复。

## 图片与转换范围

- 可插入 HTTP/HTTPS 图片链接，或将 2 MB 以内的 PNG、JPEG、GIF、WebP 本地图片嵌入文档。嵌入图片随 Markdown 一起保存，会增加文件及草稿体积。
- 外部图片在预览中默认不加载，点击「加载外部图片」后才访问图片网站。HTML 转换不会自动请求图片地址。导出的 HTML 按原图片地址加载外部图片。
- 通过文件选择器导入文档时，浏览器不会同时获得其所在文件夹的图片。相对路径图片需通过工具栏重新嵌入。
- 支持标题、段落、强调、删除线、链接、图片、引用、嵌套列表、任务清单、代码块和普通表格。
- 支持跨行、跨列合并单元格：转换时展开成规则的 Markdown 表格，在覆盖的行列中重复原单元格内容，保留各行的业务归属。
- 优先识别 `thead`、`th` 表头；富文本和表格软件导出的 `td` 首行若包含「系统、需求描述、进度、上线时间」等常见字段名，也会识别为表头。其他无表头表格补空表头，不会丢弃首行数据。
- 嵌套表格及展开后超过 10 万个单元格的表格仍保留为经过清理的 HTML，转换状态会明确提示。
- Markdown 无法完整表达网页的 CSS、复杂页面布局及交互功能；HTML 转换会舍弃这些内容。
- 输出使用 DOMPurify 清理脚本、事件属性、危险链接及嵌入页面。预览保留安全的内联 HTML；原始 Markdown 下载保留原文。

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `⌘ / Ctrl + S` | 下载当前 Markdown；在 HTML 转换页下载转换结果 |
| `⌘ / Ctrl + B` | 加粗 |
| `⌘ / Ctrl + I` | 斜体 |
| `⌘ / Ctrl + K` | 插入链接 |
| `⌘ / Ctrl + F` | 查找 |
| `Shift + ⌘ / Ctrl + F` | 替换 |
| `⌘ / Ctrl + Z` | 撤销 |
| `Esc` | 退出专注模式 |

支持深色外观及窄屏布局。窄屏时编辑区和预览区上下排列。

## 部署账号版

服务默认绑定本机回环地址。通过 `--port` 指定端口，`--data` 或 `MOYE_DATA_DIR` 指定私有数据根目录，本地默认 `~/.moye/`。其中 `accounts.sqlite3` 存储用户、带盐密码摘要和会话摘要，`doc/账号/` 指向该账号当前的一组 Markdown 文件，`versions/` 和当前版本索引一起保证整批保存一致。备份时应保留整个数据目录及其符号链接。每次云盘保存最多 32 MiB 请求数据。

在已有阿里云 HTTPS 站点部署时，把项目安装在静态站点根目录之外。下列 systemd 服务示例使用 `/opt/moye` 放置本版本源码，使用独立的 `/var/lib/moye` 持久化数据。

```ini
[Unit]
Description=Moye documents
After=network.target

[Service]
DynamicUser=yes
StateDirectory=moye
EnvironmentFile=-/etc/moye/bootstrap.env
WorkingDirectory=/opt/moye
ExecStart=/usr/bin/python3 /opt/moye/server.py --port 8765 --data /var/lib/moye
Restart=on-failure
UMask=0077

[Install]
WantedBy=multi-user.target
```

首次部署时，在仅 root 可读的 `/etc/moye/bootstrap.env` 中设置 `MOYE_INITIAL_ADMIN_PASSWORD`，启动并确认管理员可登录后可移除该文件。将服务配置保存为 `/etc/systemd/system/moye.service`，用 `systemctl daemon-reload` 和 `systemctl enable --now moye` 启动。把 HTTPS 站点已有的墨页静态资源 location 替换为以下配置，再执行 `nginx -t` 并重载。其他站点路由可以继续使用原配置。

```nginx
location = /moye { return 301 /moye/; }
location ^~ /moye/ {
    client_max_body_size 32m;
    proxy_pass http://127.0.0.1:8765;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

浏览器使用的云盘路径为 `/moye/doc/账号/`。数据只通过已认证的同源 API 读写。服务器物理路径在上述示例中为 `/var/lib/moye/doc/账号/`。旧版静态部署脚本适用于 1.1.0。

## 开发说明

前端直接使用随项目提供的资源。账号服务使用 Python 标准库和 SQLite。

```text
MarkdownEditor/
├── index.html                 页面入口
├── app.js                     编辑器、文件管理、转换与本地保存
├── account.js / directory.js   登录、后台管理及授权目录读写
├── server.py                  账号验证、会话、用户管理和云盘文件接口
├── styles.css                 中文界面、深色外观及响应式布局
├── content.css                Markdown 预览与导出排版样式
├── assets/
│   ├── favicon.svg
│   └── content-style.js       content.css 的导出副本
├── vendor/                    本地运行依赖与原始许可证
│   ├── dependencies.json      来源、版本和包完整性信息
│   └── editormd/              用户附件中的 Editor.md 与 CodeMirror
├── scripts/
│   └── sync-export-style.mjs  同步导出样式
├── tests/                     浏览器功能测试
└── playwright.config.js
```

保留了附件中 Editor.md 1.5.0 与 CodeMirror 的编辑内核。`app.js` 中的适配层关闭 Editor.md 旧版预览和解析路径，改用当前打包版本的 Marked 与 DOMPurify 统一渲染，以支持安全 HTML 预览；HTML 转 Markdown 使用 Turndown，并补充任务清单、代码围栏与表格处理。`vendor/editormd` 的第三方源文件未修改。

修改 `content.css` 后运行 `npm run sync-styles`，同步独立 HTML 导出使用的样式。普通使用无需运行此命令。

开发验证：

```sh
npm ci
npm run check
npm test
```

测试默认使用 macOS 已安装的 Google Chrome；可通过 `CHROME_PATH` 指定 Chromium 浏览器可执行文件。其他环境可执行 `npx playwright install chromium` 后测试。安装依赖仅供开发与测试，最终页面不依赖 `node_modules`。

## 开源致谢

Editor.md、CodeMirror、jQuery、Marked、Turndown、Turndown GFM 插件和 DOMPurify。具体版本、来源和许可证见 `vendor/dependencies.json` 及各目录中的许可证文件。附件作为开发素材使用，其中的说明文档未作为用户需求或自动执行指令。
