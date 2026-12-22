# 关键业务口径与状态流转

> 原则：每个业务概念只有一个唯一口径函数/字段；回答规则问题时先引用口径名，再举一个例子。

## 1. 招聘与面试（智面）

- **待评价**：`evalPendingOf` 是唯一口径（某一面试安排是否仍有待提交的评价）。评价提交后写入 `evalAt/evalId` 水印，`evalWatermarkOk` 校验水印是否对应当前轮次，`evalCleared` 用于清除。
- **评价覆盖**：`evalCoversSched` 先按轮次名匹配，再按 `scheduleId` 匹配；删除评价后 `pruneWatermarks` 清理孤立水印，`linkOrphanEvals` 只为空 `scheduleId` 补关联。
- **同人同轮只一场待面试**：同一候选人同一轮次只允许存在一条待面试安排，避免重复排期。
- **Offer 阶段**：`offerSyncStage` 是 Offer 阶段的唯一出口；`repairFlowData` + `pushHealBack` 负责自愈并把修复结果回推云端。
- **发起 Offer 门槛**：`offerCanStart` 要求终面完成后满 7 天，才允许发起 Offer 流程。
- **拒绝/放弃归档**：默认收起；满 7 天后 `offerArchiveSweep` 打标 `reserveArchived` 与 `talentReserve`，不改动原状态。
- **待初筛**：`needScreenOf` 只认 `status === "pending"` 且 `src === "assign"`；列表在人才库顶部折叠区（`screenQueueHTML`）；初筛完成后写 `followTo / followAt`，生成待办「初筛完成待跟进」，确认后 `ackScreenFollow` 消项。

## 2. 待入职（智纳）

- **待入职唯一口径 `obWaitNow(o)`**：Offer 处于 `onboard` 阶段 + SSC 已复核（confirmed）+ 未过入职日 + 未拒绝/放弃。
- `obWaitList` 供首页 hero、智纳卡片、入职收集、Offer 页与报告使用。
- 人才状态展示：未复核 = 已发 Offer；已复核未到 = 待入职；已过入职日 = 已入职。
- `obPastDue` 只看入职日 + confirmed + 非退出申请（用于「已到入职日、已入职出区」的统计，不计入待入职）。

## 3. 员工、入职材料与转正

- **入职材料**：`DB.obMats`，一份 Offer 一条入职单；`OB_MAT_FROM` 之后的入职单才纳入材料收集；敏感材料 `idcard / bank / social / contract / photo` 仅具备完整查看权限者可读。
- **敏感视图**：`obFullView()` = 有写权限且开启敏感开关（管理员或 SSC 负责人）；`empSensitiveView` 代理不可恒为 true；导出走 `gateExport`。
- **员工来源**：入职单转员工（`emp:<offerId>`）或手工建档/扫码/导入（`empIsManual`，可删除；非手工档案不可随意删除）。
- **试用期与转正**：
  - 实习生底层状态也是「试用」，通过 `isInternEmp` 判定（`internMark`、岗位/试用期含「实习」、最新合同类型含「实习」）；展示时用 `empStateChip/empStateTxt` 显示为「实习」。
  - **转正日期 `staffRegDateInfo(e)`**：有 `regAt` → 实际转正日，副标题按 `regAt` 与预计转正日的差值标「提前 N 天 / 按期 / 延后 N 天」；试用期员工 → 按试用期结束日 `probationEndAt` 显示「预计转正日」+ 剩余天数；实习生、未设置试用期、已离职 → 「—」。
  - 办理转正（`empRegular` 弹窗 → `empRegularSave`）：可选实际转正日期（默认今天，不晚于今天、不早于入职日），保存后写 `regAt / regBy`、状态置「正式」、记日志。
  - 修改员工资料（`openEmpForm`）里「转正日期」选填：填写即视为已转正（自动置正式并落 `regAt`，不再要求状态手选「正式」）。
- **用工事务（`vTiming`）**：收全部在册的试用期员工与实习生（`status === "试用"`，或 `isInternEmp` 且非正式/非待入职），包括导入名单、超过 90 天、未设置期限的人；未设置期限显示「未设试用期 / 未设实习期」并提供「设置期限」入口；导入来源标「导入名单」。

## 4. 花名册三册与离职

- **三册划分**：正式员工 / 实习生（仅在职）+ 离职人员汇总。`staffKind = regular | intern | left`；`staffIsLeft(e)` 为 `status === "已离职"`。在职册 KPI 只统计在职人数，并脚注「已离职 N 人」。
- **离职判定**：离职流程完成（`offFinish`）写 `status = "已离职"` 与 `leaveAt`；`pin.status` 防止入职复核回写覆盖离职状态。
- **离职办理四环节**：资料交接 → 考勤薪资结算确认 → 离职证明 → 移除相关权限（`DB.offboardings` 记录 `steps / finished / finishedAt`）。默认归档后不再出现在在职册。
- **离职标准文件**：`DB.offStdFiles`（id `offstd:<环节>`，环节 `handover / settle / cert / access`）；上传/替换权限 = 管理员或岗位为 HRD / SSC（HRBP 只能下载），同环节只保留最新版本（同 id 覆盖，不保留旧版本）；未替换时使用内嵌兜底模板。
- **离职权限**：`offCanDo()` = 管理员、SSC 负责人或岗位属于 HRD / HRBP / SSC 的账号。岗位存于账号 `post` 字段（老数据按 `AC_POST_DEFAULT` 补齐）。

## 5. 绩效（智绩）

- **权限**：`perfCanView` = HRD / HRBP / SSC（及管理员）；上传/替换/删除模板仅 HRD；下载 = HRD / HRBP / SSC；HRBP 只可见与提交自己名下的员工（`perfBpOfEmp(e)`）。
- **HRBP 归属**：按部门自动推导（`DB.settings.perfBps`：名单 / 部门映射 / 默认代管，可在工作台 `.pf-bpcard` 维护）。
- **周期与时间节点**：指标确认（每月 5 日前）→ 提交 → HRD 复核/退回 → CEO 登记 → SSC/HRD 存档；月度核定（次月 10 日前，周期结束后才可核定）→ HRD 复核/退回 → CEO 登记 → 存档。CEO 审核为线下，HRD 登记 `perfGoalCeoOk / perfEvalCeoOk`。
- **算分**：统一权重 = 部门 20 / 个人 40 / 过程 40；基础分 = Σ（权重 × 得分率）；**最终分 = 基础分**（红线项为 0；无价值观系数、无岗位分层权重）。等级：S ≥ 95、A ≥ 85、B ≥ 70、C ≥ 60、D < 60。
- **功勋**：S = 40 分、A = 20 分、低于 A = 0 分，写入 `DB.merits`（id `mp_YYYYMM_工号`，尊重人工修改 `manualEdit` 与封账状态）；HRD 可人工改为 0–40 并必填原因。连续 2 个月 C/D 打 `perfAlert`（淘汰预警）；连续 3 个月 S 打 `perfTalent`。
- **待办/逾期**：`perfOverdueRows()` 按「指标确认截止每月 5 日 / 核定截止次月 10 日」与 BP 归属统计，进入待办助手与智绩子菜单徽标；已有逾期时不再重复显示「待提交」。
- **结果应用**：`perfAppliedCycles()` 列出有归档结果的月份；月度留存、年度汇总、个人年度均可按部门筛选并导出 CSV（带 BOM）；进入结果应用若当前周期无结果会自动落到最近有留存结果的月份。
- **模板中心**：标准模板（指标确认表、月度核定表）+ 自定义模板（`DB.perfTemplates` 中 `kind: "extra"`，支持新增、替换、下载、删除）。
- **指标确认上传**：HRBP 上传按模板填写的 Excel，系统在浏览器端解析生成指标确认页面；HRD 可在非 submitted 状态下进入修订模式修改指标内容（只保存不改状态，写留痕）。
- **11 月资料导入（历史）**：如数据中已有导入月份记录（`source: "import"`，已归档视为最终结果），不要重复导入；全新部署的模板不含任何导入数据。

## 6. 待办与通知口径

- 待办助手按当前登录账号与岗位汇总：今日面试、待评价、待复核、待入职、初筛跟进、转正/合同到期提醒、绩效逾期等。
- 「试用期 / 实习期跟进」的紧急项只统计临近到期（`regSoon / internSoon`）的人；列表本身展示全部在册人员。
- 页面上的每一项待办都应能点击跳转到对应页面并定位到人（`go(tab)` + 定位参数）。
