# 数据模型与同步机制

## 1. 总体结构

- 前端：单文件 `index.html`（HTML + CSS + 内联 JS），无构建依赖；外部大资源放 `assets/`（`jszip.min.js`、`pdf.worker.js`、`pdf-fonts.js`、`pdf-cmaps.js`）按需加载。
- 后端：`server.js`，零第三方依赖的 Node HTTP 服务；`/api/state` 读、`/api/push` 写（逐条合并）、`/api/file` 附件、`/api/sysinfo` 版本信息、`/api/invite*` 扫码填写。
- 存储：浏览器 `localStorage`（`ivx_session` 登录态、`ivx_accounts` 账号小缓存、业务主库）为主；服务端把合并后的数据存到 `./data/state.json`，上传附件存 `./data/files/<id>`（同名 `.json` 记录 mime 等元数据）。

## 2. 主数据集合（DB 对象）

`DB`（`window.DB`）包含以下主要数组/对象（`id` 为主键，删除通过 `meta.del` 墓碑传播）：

| 集合 | 说明 | 主要字段 |
|------|------|----------|
| `positions` | 岗位 | `id, name, dept, jd, 评级标准` |
| `candidates` | 候选人 | `id, name, phone, email, dept, posId, status, src, resume, 来源` |
| `schedules` | 面试安排 | `id, candId, round, interviewers[], at, form, status` |
| `evaluations` | 面试评价 | `id, candId, scheduleId, round, scores, comment, evalAt, by` |
| `offers` | Offer 与入职单 | `id, candId, name, stage, status, confirmed, obAt(入职日), obInfo, dates` |
| `employees` | 员工档案 | `id (emp:<offerId> 或 emp:...), name, empNo, dept, posName, status, onboardAt, regAt, leaveAt, probation, internMark, internAt, contracts[], pin, src, post` |
| `obMats` | 入职材料 | `id, offerId, empId, type, name, dataUrl` |
| `offboardings` | 离职单 | `id, empId, name, type, lastDay, steps[], finished, finishedAt` |
| `offStdFiles` | 离职标准文件最新版本 | `id (offstd:<k>), name, mime, size, dataUrl, updatedAt, updatedBy` |
| `perfTemplates` | 绩效模板 | `id (pt:goal / pt:eval / pt:x<uid>), kind (goal/eval/extra), name, dataUrl, title` |
| `perfGoals` | 绩效指标确认 | `id, cycle (YYYY-MM), empId, dept, items[], status, source, 存档时间` |
| `perfEvals` | 绩效月度核定 | `id, cycle, empId, dept, items[], score, grade, status, source, itemsScored` |
| `merits` | 功勋记录 | `id (mp_YYYYMM_工号), empId, cycle, points, manualEdit, reason` |
| `meritSettles` | 功勋结算 | `id, year, ...` |
| `empInvites` | 扫码填写邀请 | `id, token, name, phone, status, expAt` |
| `inviteSubs` | 扫码提交 | `id, token, data, at` |
| `templates` / `tickets` / `faqExtra` | 问答与消息模板 | 略 |
| `logs` | 操作日志（始终按 `at` 升序） | `at, type, act, target, detail, user, post` |
| `settings` | 键值设置 | 账号 `accounts`、HRBP `perfBps`、导入标记 `perfImportYYYYMM` 等 |
| `meta` | 元信息 | `created, fresh, del[] (墓碑), me` |

> 新增一个集合必须**四处登记**：建库迁移（`migrate` / `repairDB`）、远端合并（`mergeRemote`）、集合合并（`mergeColl`）、服务端 `SYNC_COLLS`；否则同步后会丢失。

## 3. 状态与关键字段速查

- 员工 `status`：`待入职 / 试用 / 正式 / 待离职 / 已离职`（实习生底层为 `试用`，展示「实习」）。
- Offer `stage`：候选人 → 面试 → 评价 → Offer → 入职等阶段（由 `offerSyncStage` 统一推进）；`status` 可含「已拒绝 / 已放弃」等。
- 试用期：`probation`（如 "3个月" 或起止日期文本），`probationEndAt` 计算结束日。
- 转正：`regAt`（实际转正日）、`regBy`；入职日 `onboardAt`；离职日 `leaveAt`。
- 离职单 `steps`：`[{key:"handover",status},{key:"settle",...},{key:"cert",...},{key:"access",...}]`；`finished` 表示流程结束。
- 绩效：`cycle` 为 `YYYY-MM`；`status` 包含 `draft / submitted / hr_ok / ceo_ok / archived / returned` 等（以页面代码为准）；`source: "import"` 表示资料导入的最终结果。

## 4. 同步机制（为什么这样设计）

- 每 5 秒 `syncPull` 拉取云端状态，900ms 防抖 `syncPush` 推送本地库。
- `/api/push` **不是整库覆盖**：服务端按 `id` + `updatedAt` 逐条合并，云端有而推送里没有的记录保留；删除靠墓碑并集传播；`evaluations`、`schedules` 有专门的字段合并函数（`mergeEvalRec`、`mergeSchedRec`）；`logs` 合并后按 `at` 升序排序。
- 目的：避免后台标签页、断网重连或旧缓存的一次推送把别人刚提交的记录抹掉。
- 自愈：`repairFlowData` 修复流程数据并由 `pushHealBack` 回推；`repairDB` 补齐缺失集合与默认值；`slimSnapshot` 控制推送体积（日志保留末尾一段）。
- `server.js` 的 `preserveAccounts` 保证合并时不会丢账号 `post` 岗位字段。

## 5. 日志规范

- 所有写操作通过 `logAction(type, act, target, detail)` 写 `DB.logs`，字段 `at, type, act, target, detail, user, post`。
- 日志必须保持 `at` 升序；「最近动态」取末尾若干条并显式排序展示，非当天记录带月/日。
- 日志中的 `post` 取当前账号岗位（`logPostOf`），便于审计与留痕导出。
