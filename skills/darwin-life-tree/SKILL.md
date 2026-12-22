---
name: darwin-life-tree
description: >
  Darwin Life Tree HR suite skill. Use when users ask how to operate or configure the Darwin Life Tree
  HR system (recruitment, onboarding, employee roster, performance, offboarding), need a clean runnable
  site, or want to extend and customize its modules.
---

# 达尔文生命树 · HR 全流程数字化系统

达尔文生命树是一套面向 HR 团队的人才全周期单页系统：三大板块 + 首页工作台 + 待办助手。

| 板块 | 说明 | 页面 |
|------|------|------|
| 智面 | 招聘全流程 | 候选人、人才库、岗位画像、面试安排、面试评价、Offer |
| 智纳 | 入职 · 档案 · 用工 · 离职 · 功勋 | 入职收集、资料归档、花名册（正式员工/实习生/离职人员三册）、用工事务、离职、功勋值 |
| 智绩 | 绩效：指标 · 核定 · 应用 · 模板 | 工作台、指标确认、月度核定、结果应用、模板中心 |

另有「数据看板」「使用问答」两个辅助页面。

## 何时使用本技能

- 用户询问某页面怎么操作、某条业务规则/状态怎么算 → 读 `references/modules.md`、`references/rules.md`
- 用户要部署/搭建一套 HR 系统，或把达尔文生命树跑起来 → 读 `references/deploy.md`，用工具 `darwin_site_scaffold` 生成站点
- 用户要新增模块/字段/导出、调整页面或排查数据问题 → 读 `references/data-model.md`、`references/customize.md`

## 配套工具（本 Agent 专属）

| 工具 | 用途 |
|------|------|
| `darwin_site_scaffold` | 在指定目录生成一套**空白**站点（干净模板，无历史数据） |
| `darwin_site_verify` | 校验站点文件、脱敏标记、`server.js` 语法 |
| `darwin_site_stats` | 只读读取某个运行中站点的汇总计数（需 `site_url`，托管平台带 `sharecode`） |
| `darwin_rule_lookup` | 按 `topic` 或 `keyword` 查阅本技能的参考文档 |
| `darwin_roster_template` | 生成空白花名册导入模板 CSV（28 列） |

也可以直接用文件工具读取本技能目录下的 `references/` 与 `templates/site/`。

## 资源地图

| 路径 | 内容 |
|------|------|
| `references/modules.md` | 页面功能地图：每个页面的定位、关键操作与产出 |
| `references/rules.md` | 关键业务口径与状态流转（待入职、待评价、转正日期、绩效算分、离职等） |
| `references/data-model.md` | 数据集合、关键字段、同步与墓碑合并机制 |
| `references/deploy.md` | 本地启动、托管部署、接口说明、首次使用 |
| `references/customize.md` | 二次开发规范：新增页面/集合/模块卡片、命名与检查清单 |
| `templates/site/` | 可运行的空白站点：`index.html` / `invite.html` / `server.js` / `package.json` / `assets/` |

## 快速部署

1. 调用 `darwin_site_scaffold`（或把 `templates/site/` 复制到目标目录）。
2. 在目标目录执行 `node server.js`（Node.js 18+，零第三方依赖，无需 `npm install`；默认端口 3000，可用 `PORT` 覆盖）。
3. 浏览器打开 `http://localhost:3000`，用默认管理员账号登录（姓名 `管理员`，初始 PIN `123456`），登录后立即在「账号分发与管理」修改 PIN 并添加成员账号。
4. 业务数据保存在浏览器本地并同步到服务端 `./data/state.json`，上传的附件保存到 `./data/files/`。

> 模板为**空白独立系统**：不含任何员工档案、绩效记录、附件原件、线上 sharecode、云端地址/密钥或远程 SDK；初始为空库，由使用方自行录入。

## 核心原则（回答时必须遵守）

1. **口径唯一**：同一个业务概念只使用系统内的唯一口径函数/字段（见 `rules.md`），不要凭直觉另造规则。
2. **先结论后步骤**：先一句话回答结论，再给操作步骤或字段说明；操作路径写到页面名 + 按钮名。
3. **引用而非臆造**：不确定的数字或字段先说明统计口径；不编造不存在的页面或功能。
4. **改动前先读现状**：涉及定制时先备份，再小步修改，最后说明验证与回滚方式。
5. **保护隐私**：不输出、不猜测真实员工个人信息与绩效结果；Agent 自身不携带任何历史数据。
