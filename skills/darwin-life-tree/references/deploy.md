# 部署与运行

## 1. 本地快速启动（templates/site）

前置：Node.js ≥ 18（无需 `npm install`，服务端零第三方依赖）。

```bash
# 1) 复制模板到目标目录
# 2) 启动服务
cd <目标目录>
node server.js
# 默认监听 3000 端口，输出：darwin tree server on 3000
# 指定端口：PORT=8080 node server.js（Windows PowerShell: $env:PORT=8080; node server.js）
```

浏览器访问 `http://localhost:3000/`。首次打开是登录页：

- 首次启动会自动创建一个默认管理员账号（姓名：`管理员`，初始 PIN：`123456`）。
- 登录后请在「账号分发与管理」中修改 PIN、添加成员账号并设置岗位（HRD / HRBP / SSC / 招聘专员 / 面试官 / 人事专员 等）。
- 岗位决定可办理的事项：如离职办理需要 HRD/HRBP/SSC（或管理员），绩效查看与模板上传需要 HRD/HRBP/SSC，模板上传仅 HRD。

> 模板是干净版：不含任何真实员工、绩效与附件数据；初始为空库。

## 2. 目录与数据

```
site/
├── index.html      主应用（单文件：HTML + CSS + JS）
├── invite.html     扫码填写页（候选人/新员工填姓名、手机号等）
├── server.js       零依赖 Node 服务（静态资源 + 同步接口）
├── package.json    name: darwin-interview / scripts.start = node server.js
├── assets/         jszip.min.js、pdf.worker.js、pdf-fonts.js、pdf-cmaps.js（按需加载）
├── data/           运行时生成：state.json（同步数据）、files/（上传附件）
└── originals/      可选：随包发布的只读附件回退目录（模板未附带）
```

- 数据落盘：`./data/state.json`（约 300ms 防抖持久化）；附件落盘 `./data/files/<id>` 与同名 `.json`（mime 元数据）。
- 备份/迁移：直接备份整个 `data/` 目录即可。
- 清除测试数据：停止服务后删除 `data/`（会清空全部业务数据，谨慎操作）。

## 3. 服务端接口

| 路径 | 方法 | 说明 |
|------|------|------|
| `/api/state` | GET | 读取当前云端状态（`{ rev, data }`）；可用 `?ws=default&me=` 透传 |
| `/api/push` | POST | 推送本地库；服务端按 id + `updatedAt` 逐条合并、墓碑并集，不整库覆盖 |
| `/api/file` | POST | 上传附件（返回 `/api/file?id=...`）；请求体为二进制/表单，大于 64MB 拒绝 |
| `/api/file?id=` | GET | 读取附件（优先 `data/files`，回退 `originals/`） |
| `/api/sysinfo` | GET | 版本与状态信息（rev、条目数、运行时长等） |
| `/api/invite?token=` | GET | 扫码填写页按 token 取邀请信息（公开） |
| `/api/invite/submit` | POST | 扫码提交（服务端强制要求 `name && phone`） |
| `/api/invite/inbox` / `/api/invite/ack` | GET / POST | 扫码提交收件箱与已读确认 |

- 同步节奏：前端约 5s 拉取一次、900ms 防抖推送；多标签页/多端靠「服务器逐条合并」保持一致。
- 若部署在带网关的应用托管平台，页面与 `/api/*` 需带上应用分配的 `sharecode` 查询参数；`index.html` 里的 `INV_SC_FALLBACK` 用于扫码链接兜底（模板中已置空，部署后按平台实际 sharecode 填写，或保持从当前地址读取）。

## 4. 托管部署要点

1. 打包目录包含：`index.html`、`invite.html`、`server.js`、`package.json`、`assets/`。**不要**把本机 `data/` 与 `originals/` 打进公开包。
2. 运行配置：Node 语言环境；启动命令 `node server.js`；无需安装依赖。
3. 健康检查：`GET /api/sysinfo` 返回 JSON 即正常；页面能打开即静态资源正常。
4. 发布后验证：打开首页 → 登录 → 首页 3 张模块卡可见 → 花名册/绩效等页面可打开 → 新增一条测试记录并刷新后仍在（同步正常）→ 删除测试数据。

## 5. 常见问题排查

| 现象 | 排查 |
|------|------|
| 页面能开但登录不了 | 清掉站点 `localStorage` 后重试；或检查账号是否被停用 / PIN 是否被修改 |
| 修改后刷新丢失 | 检查 `/api/push` 是否 200；附件是否超过大小限制；浏览器 `localStorage` 是否被清理 |
| 多端数据不一致 | 看 `/api/state` 的 `rev` 是否递增；确认 `server.js` 的 `SYNC_COLLS` 已包含对应集合；等待 5s 拉取或刷新 |
| 扫码链接打不开 | 链接必须形如 `/invite?t=<token>&sharecode=<sharecode>`；检查 `INV_SC_FALLBACK` 与网关 sharecode 是否一致 |
| 页面样式错乱 | 确认 `assets/` 目录完整（JSZip/PDF 资源按需加载，缺失只影响对应功能，不影响页面框架） |
