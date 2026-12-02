# 墨页 · 阿里云部署记录

## 1.2.0 账号版（2026-12-02）

[在线使用墨页](https://privseek.cn/moye/)。账号版部署在 PrivSeek 使用的阿里云服务器 `aobo33`，保留原 `/moye/` 入口。Nginx 通过 `/etc/nginx/snippets/moye-privseek.conf` 将该路径代理到 `127.0.0.1:8765`。

| 用途 | 路径 |
| --- | --- |
| 程序目录 | `/opt/moye/current`，指向 `/opt/moye/releases/1.2.0-20261202T074130Z` |
| 持久化数据 | `/var/lib/moye`，包含 SQLite 账号库、文档和索引，归 `moye` 系统用户所有 |
| 服务 | `/etc/systemd/system/moye.service`，随系统启动 |
| 切换前的 Nginx 路由 | `/var/backups/moye/1.2.0-20261202T074130Z/moye-privseek.conf` |

首次部署创建管理员 `aoboadmin` 并生成独立初始密码。服务以独立的 `moye` 系统用户运行。备份账号和云盘时应保留 `/var/lib/moye` 整个目录和其中的符号链接。游客草稿仍使用原浏览器的存储。

本地 41 项浏览器测试全部通过。公网验证了 Chrome 登录页和游客编辑、管理员登录、云盘文档权限、服务重启后的读取，以及 PrivSeek `/ready` 正常。

如需恢复旧静态版，应先恢复路由并确认 Nginx 重载成功，再停止账号服务。恢复时保留 `/var/lib/moye`，以便重新启用账号版时继续使用现有文档和账号。

```sh
sudo cp -a /var/backups/moye/1.2.0-20261202T074130Z/moye-privseek.conf /etc/nginx/snippets/moye-privseek.conf
sudo nginx -t && sudo systemctl reload nginx && sudo systemctl disable --now moye.service
```

## 1.1.0 静态版历史记录

- 部署日期：2026-12-01（北京时间）
- 版本：1.1.0
- 访问地址：https://privseek.cn/moye/
- 服务器：阿里云轻量应用服务器 `aobo33`，华东 2（上海），Ubuntu 24.04 LTS
- 服务：复用 PrivSeek 所在服务器的 Nginx 与 HTTPS 入口；无需额外应用进程或数据库

### 服务器位置

| 用途 | 路径 |
| --- | --- |
| 当前网站入口 | `/var/www/moye/current`（指向已发布版本的符号链接） |
| 已发布版本 | 以服务器 `/var/www/moye/releases/` 中时间戳最新的目录为准 |
| 墨页路由配置 | `/etc/nginx/snippets/moye-privseek.conf` |
| PrivSeek 网站配置 | `/etc/nginx/sites-available/privseek.cn` 和 `/etc/nginx/sites-available/privseek-ip-access` |
| 部署程序 | 本地 `deploy/privseek-aliyun-install.sh`，运行时临时上传到服务器 |

墨页通过独立的 `/moye/` 路径提供服务，原 `/` 路径继续由 PrivSeek 工作台处理。域名入口与公网 IP 入口均可访问墨页。Nginx 原本已设置开机启动。

### 部署与验证

仅上传 `index.html`、`app.js`、`styles.css`、`content.css`、`assets/`、`vendor/` 中的 29 个运行文件，包含第三方许可证。开发依赖、测试、文档和部署程序未放入网站公开目录。

部署包 SHA-256：

```text
2796731e458ca9d4762fb82645451dbe552f96dea12805a1c2bbbc9e547575aa
```

部署程序先校验压缩包并备份配置，再发布到独立版本目录、切换入口链接及重载 Nginx。检查失败时自动恢复之前的配置与入口。Nginx 重载后等待新进程实际提供新版本，随后进行检查。

本次发布版本为 `1.1.0-20261201T091043Z`，发布目录位于 `/var/www/moye/releases/1.1.0-20261201T091043Z`，部署前配置备份位于 `/var/backups/moye/1.1.0-20261201T091043Z`。

已完成：

- 本地语法及导出样式检查通过；现有 36 项浏览器功能测试全部通过。
- 服务器端和公网端分别逐一检查 29 个运行文件，内容与本地文件一致。
- JavaScript 响应类型正常；不存在的资源返回 404。
- PrivSeek 的 `/ready` 健康状态在部署前后保持一致，数据库和运行时宿主均正常。
- 域名和公网 IP 两个 HTTPS 入口均逐一校验墨页运行文件，静态资源和 MIME 类型正常。
- 页面预览见同目录的 `aliyun-live-preview.jpg`。

### 数据说明

这是静态网站部署，没有新增云同步服务。文档和目录仍保存在访问者当前浏览器中，不会自动上传到服务器。

原来的 `file://` 本地页面与新网站地址使用不同的浏览器存储。需要迁移已有文档时，在原页面下载 `.md` 文件，再到新网站导入。不同浏览器、设备、IP 或域名也不会自动共享草稿。

### 维护与恢复

本地 `deploy/privseek-aliyun-install.sh` 用于当前 PrivSeek 服务器的独立版本发布。部署时传入运行包及其 SHA-256 校验值；新版本使用独立版本目录及入口链接发布，避免覆盖已发布版本。

部署失败时，脚本会自动恢复 PrivSeek 的两份 Nginx 配置及墨页入口链接。如需手工撤销，可将对应时间戳备份中的 `privseek.cn` 和 `privseek-ip-access` 恢复至 `/etc/nginx/sites-available/`，并移出 `/etc/nginx/snippets/moye-privseek.conf` 后重载 Nginx：

```sh
sudo cp -a /var/backups/moye/RUN_ID/privseek.cn /etc/nginx/sites-available/privseek.cn
sudo cp -a /var/backups/moye/RUN_ID/privseek-ip-access /etc/nginx/sites-available/privseek-ip-access
sudo mv /etc/nginx/snippets/moye-privseek.conf /var/backups/moye/RUN_ID/moye-privseek.conf.disabled
sudo nginx -t && sudo systemctl reload nginx
```

以上恢复方法对应本次部署状态。服务器后续若有其他网站配置变更，应先核对差异，再决定恢复方式。
