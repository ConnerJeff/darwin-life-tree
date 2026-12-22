# 二次开发与定制规范

> 适用于在 `templates/site/`（或基于它的实际项目）上新增页面、模块卡片、数据集合、导出与待办项。原则：**先读现状、先备份、小步改、可回滚**。

## 1. 代码组织约定

- `index.html` 是单文件应用：`<style>` 样式 + 内联 `<script>`。常用查找入口：
  - `NAV_META`（页面标题与副标题）、`NAV_GROUPS`（左侧分组与子菜单）、`TAB_ICON`（图标）、`go(tab)`（切换页面）、`render()`（重绘）。
  - 各页面渲染函数通常以 `v` 开头（如 `vDash`、`vStaff`、`vTiming`、`vPerf`）；表单弹窗用 `openEmpForm`、`closeModal`、`toast`。
  - 业务工具：`logAction`（操作日志）、`save()`（保存并触发同步）、`nowUser()`、`uid()`、`fmtD/dateTs/dayStart`。
- `server.js`：`SYNC_COLLS` 是服务端可合并集合白名单；新增集合必须加入，否则推送会被忽略。

## 2. 新增一个模块卡片（首页）

1. 在 `vDash` 的功能模块区 `.mod-grid` 内追加一张 `.mod-card`（与现有 `mc-hire / mc-emp / mc-perf` 结构一致）：头部图标 + 标题、描述、4 个 `.mc-stat` 指标、底部 `.mc-links` 入口按钮。
2. 不需要新写配色类：`.mod-card` 自带默认 `--mc-*` 变量；如需专属配色，新建 `.mc-xxx{--mc-ink:...}` 覆盖变量（色值使用 `hsl()/hsla()/var()`）。
3. 卡片遵循等宽网格：`repeat(auto-fill,minmax(352px,1fr))`，不要用 `grid-column: 1/-1` 跨列，否则会破坏后续扩展。
4. 入口按钮：`onclick="event.stopPropagation();go('tab')"`，整卡点击也可 `go`；权限不足时显示锁定说明（参考 `mc-locknote`），不显示指标数字与入口。

## 3. 新增一个页面 / 视图

1. `NAV_META` 增加 `tab: ["中文名","副标题"]`；若是新分组，在 `NAV_GROUPS` 增加分组并把 tab 放入其 `tabs`。
2. 编写渲染函数 `vXxx()`，在 `render()`/页面路由（按 `curTab` 分发处）注册。
3. 若需要子菜单待办徽标，在 `navFlyBadges` 里挂数量。
4. 样式：新增样式放在独立 `<style>` 块（`</head>` 之前），避免覆盖既有类名；表格用 fixed 布局时同步设置列宽。

## 4. 新增数据集合（必做四步 + 服务端）

1. 建库 / 修复：`repairDB`（或迁移函数）里 `if(!Array.isArray(DB.xxx)) DB.xxx=[];`。
2. 合并：`mergeRemote` 与 `mergeColl`（或 `mergeRecords`）按 `id` + `updatedAt` 合并；日志类要保证 `at` 升序。
3. 服务端：`server.js` 的 `SYNC_COLLS` 数组加入 `'xxx'`。
4. 删除：用墓碑 `tomb('xxx', id)`（写入 `DB.meta.del` 并同步），不要直接只做本地过滤，否则云端会把它合并回来。
5. 如数据带附件：走 `/api/file` 上传返回 id，不要整库塞超大 base64；单次推送体积要保持可控（`slimSnapshot` 可截断历史日志）。

## 5. 新增导出

- 导出 CSV 使用 `Blob` + `\uFEFF` BOM（Excel 中文不乱码）；写 `logAction` 留痕。
- 文件名带当前筛选维度（如部门、月份），与页面筛选保持同一口径。
- 表格取值统一走页面的展示函数（如 `empStateTxt`、`staffTenureTxt`），不要在导出里另写一套判断。

## 6. 业务规则约定

- **口径唯一**：为每个业务概念写唯一函数（如 `obWaitNow`、`evalPendingOf`、`staffRegDateInfo`、`perfOverdueRows`），页面、导出、待办全部调用它，禁止多处复制判断。
- **权限**：写操作前用统一权限函数判断（管理员 / 岗位 post / 特定负责人），敏感字段只在具备权限时渲染；不在前端隐藏之外只靠隐藏，写函数里也要校验。
- **文案**：中文文案保持产品统一叫法（智面 / 智纳 / 智绩 / 花名册 / 用工事务 / 离职 / 功勋 / 指标确认 / 月度核定 / 结果应用 / 模板中心）。
- **待办联动**：新增需要提醒的事项时，同时接入待办助手（`urgentRows` / `perfTodoRows` 等）与侧栏徽标，并给出点击跳转的定位参数。

## 7. 修改与发布流程（建议）

1. 备份：复制当前 `index.html`（及将要修改的文件）为 `.bak-日期`。
2. 用脚本化字符串替换（幂等）或精确编辑修改；改文案时同步检查所有引用处。
3. 语法检查：把 `index.html` 中的内联脚本抽出用 `node --check` 校验；`server.js` 直接 `node --check server.js`。
4. 本地验证：启动 `node server.js`，浏览器走一遍受影响的主流程（含权限不足账号、空数据、异常输入）。
5. 记录变更说明：改了什么、影响哪些页面/字段、如何回滚。

## 8. 定制需求检查清单

- [ ] 是否先读了相关页面函数与数据口径？
- [ ] 新集合是否加入 `SYNC_COLLS` 与合并逻辑？删除是否走墓碑？
- [ ] 是否用了既有唯一口径函数而不是另写判断？
- [ ] 无权限账号、空列表、重复名称、异常日期是否有兜底提示？
- [ ] 样式是否只新增不改旧类？卡片是否保持等宽网格不跨列？
- [ ] 是否做了语法检查与本地冒烟？是否留下回滚备份？
