# dsh-plugin-darwin-life-tree

「达尔文生命树」HR 全流程数字化系统的 **DeepSeek Harness（dsh）Agent 插件包**。安装后会在 Web UI 的 Agent 预设选择器里新增预设「达尔文生命树」，以中文 HR 数字化助手的角色回答问题、搭建空白站点、读取只读汇总，并按既有规范定制系统。

- 插件包名：`dsh-plugin-darwin-life-tree`
- 适配：`@deepseek-ai/dsh` `>=0.3.0-rc.4 <0.4.0`、Node.js `>=22`
- 协议：MIT

> 本仓库是**完全脱敏、独立可运行的公开开源版**：不含任何历史业务数据、公司内部地址、云端密钥、远程 SDK 或真实姓名；脚手架生成的是一套空白站点，与任何内部/线上实例完全分离、互不干扰。

## 包含内容

| 类型 | 名称 | 说明 |
|------|------|------|
| Agent preset | `darwin-life-tree`（达尔文生命树） | 人设 + 文件/终端/技能/待办/上下文压缩等基础工具 + 本包插件行 |
| Skill | `darwin-life-tree` | 系统操作手册（模块、业务口径、数据模型、部署、二次开发）与可运行空白站点模板 |
| 工具 ×5 | `darwin_site_scaffold` / `darwin_site_verify` / `darwin_site_stats` / `darwin_rule_lookup` / `darwin_roster_template` | 见下表 |

技能与工具均注册在该预设的作用域层内，不影响「标准模式」等其他预设。

## 安装

前提：已安装 Node.js ≥ 22 与 dsh CLI；`dsh plugin` 会把参数转发给 pnpm，请确保 `pnpm` 在 PATH 中可用（如 `npm i -g pnpm@10`）。

在包目录（或 tgz 所在目录）执行：

```sh
# 方式一：目录安装（开发/本地链接）
dsh plugin --profile web add ./dsh-plugin-darwin-life-tree

# 方式二：安装打包产物
dsh plugin --profile web add ./dsh-plugin-darwin-life-tree-0.1.1.tgz

# 验证组合层与预设行已生效
dsh --profile web --dump-config | grep -n "dsh-plugin-darwin-life-tree"

# 启动 Web UI（浏览器打开打印出的带 token 地址）
dsh --profile web
```

在会话首页或输入框的 **Agent 预设选择器** 中选择「**达尔文生命树**」即可开始对话。

卸载：

```sh
dsh plugin --profile web remove dsh-plugin-darwin-life-tree
```

## 工具

| 工具 | 参数 | 行为 |
|------|------|------|
| `darwin_site_scaffold` | `target_dir`（必填，绝对或相对会话工作目录）、`allow_existing`（默认 false） | 把 `skills/darwin-life-tree/templates/site/` 复制为目标目录的空白站点；目标非空且未允许时拒绝；启动命令 `node server.js`（默认 3000 端口，`PORT` 可覆盖），默认管理员 `管理员` / PIN `123456` |
| `darwin_site_verify` | `site_dir` | 校验必需文件、模板脱敏标记（无绩效种子、无线上 sharecode 兜底、无云端 SDK / 地址 / 密钥）、`server.js` 语法、是否已存在 `data/` |
| `darwin_site_stats` | `site_url`、`sharecode?`、`ws?` | 只读请求 `/api/state`，返回人员/招聘/绩效/账号等汇总计数与绩效周期列表；**不返回任何人员明细**；空库返回 `emptyState: true` |
| `darwin_rule_lookup` | `topic?`（`modules` / `rules` / `data-model` / `deploy` / `customize` / `skill`）、`keyword?` | 取整篇参考文档，或按关键词返回章节摘录 |
| `darwin_roster_template` | `target_path?`、`overwrite?`（默认 false） | 生成带 UTF-8 BOM 的空白花名册导入模板 CSV（28 列，仅表头） |

## 技能资源

```
skills/darwin-life-tree/
├── SKILL.md                  # 何时使用、工具、资源地图、核心原则
├── references/
│   ├── modules.md            # 页面功能地图（智面/智纳/智绩/工作台/待办）
│   ├── rules.md              # 关键业务口径与状态流转
│   ├── data-model.md         # 集合、关键字段、同步与墓碑合并
│   ├── deploy.md             # 本地启动、托管部署、接口说明
│   └── customize.md          # 二次开发规范与检查清单
└── templates/site/           # 空白站点：index.html / invite.html / server.js / package.json / assets/
```

## 独立开源版与数据隔离

- **完全脱敏**：模板站点不含线上 sharecode（`INV_SC_FALLBACK = ""`）、不含绩效种子（`PERF_NOV_SEED = null`）、不含员工档案 / 绩效结果 / 附件原件 / 真实姓名；默认账号为通用「管理员」/ `123456`。
- **无云端依赖**：模板已移除公司内部服务地址、云端 publishableKey、第三方云 SDK 及其 CDN 回落；HRBP 评价由页面内置的本地规则引擎生成（不再请求任何远程大模型服务）。
- **与内部版本完全分开**：本仓库是一个独立项目，不读写、不连接、不向任何内部或线上实例推送数据；使用方运行 `node server.js` 后数据只存在其站点目录自己的 `data/` 下。两者可分别部署、分别升级，互不影响。
- `darwin_site_stats` 只做只读汇总（需使用方显式传入 `site_url`），不读取也不输出人员明细。

## 开发与测试

```sh
npm test          # node --test test/tools.test.mjs，共 6 个用例
```

测试覆盖：技能与工具注册、文档检索、模板 CSV 生成、脚手架生成与校验（含无历史种子、无云端 SDK / 地址 / 密钥断言）、汇总口径，以及「脚手架 → 启动 `server.js` → 空库统计 → 推送一条后计数」的端到端流程。
