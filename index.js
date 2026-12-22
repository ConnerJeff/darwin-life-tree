/**
 * dsh-plugin-darwin-life-tree
 *
 * DeepSeek Harness (dsh) 插件：把「达尔文生命树」HR 系统封装成一个可对话的 Agent 能力包。
 *
 * 在「达尔文生命树」agent preset 的作用域内注册：
 *   1) 技能 `darwin-life-tree`：模块手册、业务口径、数据模型、部署与二次开发规范（含干净版站点模板）；
 *   2) 5 个只读/本地脚手架工具：
 *        - darwin_site_scaffold  在工作区生成一套干净版站点（不含任何历史/真实数据）
 *        - darwin_site_verify    校验站点完整性（结构、脱敏标记、server.js 语法）
 *        - darwin_site_stats     读取某个已部署实例的汇总统计（只返回计数，不返回人员明细）
 *        - darwin_rule_lookup    按主题/关键词查阅随包参考文档
 *        - darwin_roster_template 生成空白的花名册导入模板 CSV
 *
 * 设计约束：插件包内不携带任何历史业务数据；所有工具均可重复执行且不修改已有业务数据。
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'darwin-life-tree'
export const inject = ['tools', 'skills']

const PKG_ROOT = path.dirname(fileURLToPath(import.meta.url))
const SKILL_DIR = path.join(PKG_ROOT, 'skills', 'darwin-life-tree')
const REF_DIR = path.join(SKILL_DIR, 'references')
const SITE_TPL = path.join(SKILL_DIR, 'templates', 'site')

const REQUIRED_SITE_FILES = ['index.html', 'invite.html', 'server.js', 'package.json', 'assets']
const SKILL_DESCRIPTION = '达尔文生命树 HR 全流程系统（智面招聘、智纳入职/花名册/用工事务/离职/功勋、智绩绩效）的使用与业务口径手册，含部署、数据模型、二次开发规范与干净版站点模板。用户询问系统模块、规则口径、部署运行、定制排障时使用。'

/** 花名册导入模板列头：与系统「员工导入模板」的 28 列一一对应（仅姓名必填）。 */
const ROSTER_COLUMNS = [
  '姓名', '性别', '民族', '身份证号', '出生日期', '籍贯', '户籍所在地', '户籍地类别', '手机', '现居住地址',
  '紧急联系人', '联系人关系', '联系人手机', '部门', '岗位', '入职日', '试用期 / 实习期', '状态', '归属',
  '银行户名', '银行卡号', '开户行（支行）', '公积金账户', '学历', '学校', '专业', '邮箱', '备注',
]

const TOPIC_DOCS = {
  modules: { file: 'modules.md', title: '模块手册（页面功能地图）' },
  rules: { file: 'rules.md', title: '业务口径与状态流转' },
  'data-model': { file: 'data-model.md', title: '数据模型与同步机制' },
  deploy: { file: 'deploy.md', title: '部署与运行' },
  customize: { file: 'customize.md', title: '二次开发与定制规范' },
  skill: { file: '../SKILL.md', title: '技能总览' },
}

/* ------------------------------------------------------------------ */
/* 通用小工具                                                           */
/* ------------------------------------------------------------------ */

function str(v) {
  return typeof v === 'string' ? v.trim() : ''
}

function readText(p) {
  return readFileSync(p, 'utf8')
}

function countLines(s) {
  return s.split('\n').length
}

async function resolveBaseDir(ctx, exec) {
  try {
    const wd = ctx ? ctx.workingDirectory : undefined
    if (wd && exec && exec.agent && typeof wd.ensure === 'function') {
      const dir = await wd.ensure(exec.agent, exec.signal)
      if (typeof dir === 'string' && dir) return dir
    }
  } catch {
    /* workingDirectory 服务不可用时退回宿主进程目录 */
  }
  return process.cwd()
}

function resolveTarget(base, p) {
  return path.isAbsolute(p) ? path.normalize(p) : path.resolve(base, p)
}

function linkSignal(exec, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs)
  const s = exec && exec.signal
  if (!s) return timeout
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([s, timeout])
  return timeout
}

function fmtBytes(n) {
  if (n < 1024) return n + ' B'
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
  return (n / 1024 / 1024).toFixed(2) + ' MB'
}

function makeTool(def) {
  return {
    name: def.name,
    description: def.description,
    parameters: def.parameters,
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
    },
    execute: def.execute,
  }
}

/* ------------------------------------------------------------------ */
/* 工具实现                                                             */
/* ------------------------------------------------------------------ */

async function toolScaffold(ctx, args, exec) {
  const rawDir = str(args.target_dir)
  if (!rawDir) throw new Error('target_dir 不能为空：请传入目标目录（绝对路径，或相对当前工作目录的路径）')
  const allowExisting = args.allow_existing === true
  const base = await resolveBaseDir(ctx, exec)
  const target = resolveTarget(base, rawDir)

  if (existsSync(target)) {
    if (!statSync(target).isDirectory()) throw new Error('目标路径已存在且不是目录：' + target)
    const names = readdirSync(target)
    if (names.length > 0 && !allowExisting) {
      throw new Error('目标目录已存在且非空：' + target + '。为保护现有文件，默认不覆盖；请换一个空目录，或确认后传 allow_existing=true（只覆盖模板同名文件，不会删除已有数据目录 data/）')
    }
  } else {
    mkdirSync(target, { recursive: true })
  }

  cpSync(SITE_TPL, target, { recursive: true, force: true })

  const entries = []
  let total = 0
  for (const nm of readdirSync(target).sort()) {
    const st = statSync(path.join(target, nm))
    if (st.isFile()) {
      entries.push({ name: nm, bytes: st.size })
      total += st.size
    } else if (st.isDirectory() && nm === 'assets') {
      const fs2 = readdirSync(path.join(target, nm))
      let sz = 0
      for (const f of fs2) {
        const s2 = statSync(path.join(target, nm, f))
        if (s2.isFile()) sz += s2.size
      }
      entries.push({ name: 'assets/', files: fs2.length, bytes: sz })
      total += sz
    }
  }
  const hasData = existsSync(path.join(target, 'data'))

  return {
    ok: true,
    path: target,
    reusedExistingDir: existsSync(target) && allowExisting,
    entries,
    totalBytes: total,
    dataDirPresent: hasData,
    start: {
      command: 'node server.js',
      cwd: target,
      url: 'http://localhost:3000',
      portNote: '默认端口 3000，可用环境变量 PORT 覆盖（Windows PowerShell: $env:PORT=8080; node server.js）',
    },
    emptyDatabase: true,
    defaultAccount: { name: '管理员', pin: '123456', note: '首次启动自动创建的默认管理员账号，登录后请立即修改 PIN 并添加成员账号' },
    note: '模板为空白独立系统：不含任何员工档案、绩效记录、附件、线上 sharecode、云端地址/密钥或远程 SDK；业务数据从零开始由使用方录入，保存在该站点目录自己的 data/ 下。',
  }
}

async function toolVerify(ctx, args, exec) {
  const rawDir = str(args.site_dir)
  if (!rawDir) throw new Error('site_dir 不能为空：请传入已生成的站点目录')
  const base = await resolveBaseDir(ctx, exec)
  const dir = resolveTarget(base, rawDir)
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error('站点目录不存在：' + dir)

  const missing = []
  const files = REQUIRED_SITE_FILES.map((nm) => {
    const p = path.join(dir, nm)
    const ok = existsSync(p)
    if (!ok) missing.push(nm)
    const sz = ok ? (statSync(p).isDirectory() ? -1 : statSync(p).size) : 0
    return { name: nm, exists: ok, bytes: sz }
  })

  const indexHtml = existsSync(path.join(dir, 'index.html')) ? readText(path.join(dir, 'index.html')) : ''
  const markers = {
    hasIndexHtml: indexHtml.length > 0,
    seedRemoved: indexHtml.includes('var PERF_NOV_SEED = null') && !indexHtml.includes('var PERF_NOV_SEED = {'),
    sharecodeFallbackEmpty: indexHtml.includes('const INV_SC_FALLBACK = "";'),
    cloudFree: indexHtml.length > 0 && !/WorkBuddyCloud|workbuddy\.host|wbpk_|workbuddy-cloud-sdk/i.test(indexHtml),
  }

  let serverSyntaxOk = false
  let syntaxError = ''
  if (existsSync(path.join(dir, 'server.js'))) {
    try {
      execFileSync(process.execPath, ['--check', path.join(dir, 'server.js')], { timeout: 8000, stdio: 'pipe' })
      serverSyntaxOk = true
    } catch (e) {
      syntaxError = String((e && e.stderr ? e.stderr.toString() : '') || (e && e.message) || e).slice(0, 400)
    }
  }

  let pkg = null
  if (existsSync(path.join(dir, 'package.json'))) {
    try {
      const p = JSON.parse(readText(path.join(dir, 'package.json')))
      pkg = { name: p.name || '', version: p.version || '', scripts: p.scripts || {} }
    } catch {
      pkg = null
    }
  }

  const dataState = path.join(dir, 'data', 'state.json')
  const hasDataDir = existsSync(path.join(dir, 'data'))
  const ok = missing.length === 0 && markers.seedRemoved && markers.sharecodeFallbackEmpty && markers.cloudFree && serverSyntaxOk

  return {
    ok,
    path: dir,
    files,
    missing,
    markers,
    serverSyntaxOk,
    syntaxError: syntaxError || null,
    packageJson: pkg,
    dataDirPresent: hasDataDir,
    dataStatePresent: existsSync(dataState),
    dataStateBytes: existsSync(dataState) ? statSync(dataState).size : 0,
    note: ok
      ? '站点结构完整、模板已脱敏、server.js 语法检查通过。服务运行产生的业务数据只保存在该目录的 data/ 下。'
      : '站点校验未通过，请看 missing / markers / syntaxError 定位问题，必要时用 darwin_site_scaffold 在空目录重新生成。',
  }
}

async function toolStats(ctx, args, exec) {
  const rawUrl = str(args.site_url)
  if (!/^https?:\/\//i.test(rawUrl)) throw new Error('site_url 需为 http(s) 地址，例如 https://your-host.example')
  let u
  try {
    u = new URL(rawUrl)
  } catch {
    throw new Error('site_url 不是合法 URL：' + rawUrl)
  }
  const base = u.origin + u.pathname.replace(/\/+$/, '')
  const q = new URLSearchParams()
  if (str(args.sharecode)) q.set('sharecode', str(args.sharecode))
  q.set('ws', str(args.ws) || 'default')
  q.set('me', '')
  const stateUrl = base + '/api/state?' + q.toString()

  let res
  try {
    res = await fetch(stateUrl, { signal: linkSignal(exec, 15000), headers: { accept: 'application/json' } })
  } catch (e) {
    throw new Error('无法连接站点：' + (e && e.message ? e.message : String(e)))
  }
  if (!res.ok) throw new Error('读取站点状态失败：HTTP ' + res.status + '（请确认 site_url / sharecode 是否正确）')
  let json
  try {
    json = await res.json()
  } catch {
    throw new Error('站点返回的不是 JSON（可能不是达尔文生命树服务端）')
  }
  if (!json || typeof json !== 'object') throw new Error('返回数据格式不符合预期：响应不是 JSON 对象')
  // 空白站点首次启动时 /api/state 返回 { rev: 0, data: null }，按空库处理
  const emptyState = !json.data
  const d = json.data && typeof json.data === 'object' ? json.data : {}

  const emps = Array.isArray(d.employees) ? d.employees : []
  const counts = {
    employeesTotal: emps.length,
    employeesActive: 0,
    employeesLeft: 0,
    probation: 0,
    regular: 0,
    interns: 0,
    candidates: Array.isArray(d.candidates) ? d.candidates.length : 0,
    offers: Array.isArray(d.offers) ? d.offers.length : 0,
    schedules: Array.isArray(d.schedules) ? d.schedules.length : 0,
    evaluations: Array.isArray(d.evaluations) ? d.evaluations.length : 0,
    offboardingsTotal: Array.isArray(d.offboardings) ? d.offboardings.length : 0,
    offboardingsOpen: Array.isArray(d.offboardings) ? d.offboardings.filter((o) => o && !o.finished).length : 0,
    perfGoals: Array.isArray(d.perfGoals) ? d.perfGoals.length : 0,
    perfEvals: Array.isArray(d.perfEvals) ? d.perfEvals.length : 0,
    accounts: Array.isArray(d.accounts) ? d.accounts.length : 0,
  }
  for (const e of emps) {
    if (!e || typeof e !== 'object') continue
    const st = String(e.status || '')
    if (st === '已离职') counts.employeesLeft += 1
    else counts.employeesActive += 1
    if (st === '试用') counts.probation += 1
    if (st === '正式') counts.regular += 1
    if (e.internMark === true) counts.interns += 1
  }

  const byCycle = new Map()
  for (const g of Array.isArray(d.perfGoals) ? d.perfGoals : []) {
    if (!g || !g.cycle) continue
    const c = byCycle.get(g.cycle) || { cycle: g.cycle, goals: 0, evals: 0 }
    c.goals += 1
    byCycle.set(g.cycle, c)
  }
  for (const ev of Array.isArray(d.perfEvals) ? d.perfEvals : []) {
    if (!ev || !ev.cycle) continue
    const c = byCycle.get(ev.cycle) || { cycle: ev.cycle, goals: 0, evals: 0 }
    c.evals += 1
    byCycle.set(ev.cycle, c)
  }
  const perfCycles = [...byCycle.values()].sort((a, b) => String(b.cycle).localeCompare(String(a.cycle))).slice(0, 12)

  return {
    ok: true,
    site: base,
    rev: json.rev ?? null,
    emptyState,
    fetchedAt: new Date().toISOString(),
    counts,
    perfCycles,
    note: '仅返回汇总计数与周期统计，不包含任何人员姓名、证件号、绩效明细等个人信息。',
  }
}

function stripFrontmatter(md) {
  if (!md.startsWith('---')) return md
  const i = md.indexOf('\n---', 3)
  if (i < 0) return md
  const j = md.indexOf('\n', i + 4)
  return j < 0 ? '' : md.slice(j + 1)
}

function mdTitle(md) {
  const m = md.match(/^#\s+(.+)$/m)
  return m ? m[1].trim() : ''
}

function splitSections(md) {
  const lines = md.split('\n')
  const out = []
  let cur = null
  for (const line of lines) {
    if (/^#{1,3}\s+/.test(line)) {
      if (cur) out.push(cur)
      cur = { heading: line.replace(/^#{1,3}\s+/, '').trim(), body: [] }
    } else if (cur) {
      cur.body.push(line)
    }
  }
  if (cur) out.push(cur)
  return out.map((s) => ({ heading: s.heading, text: (s.heading + '\n' + s.body.join('\n')).trim() }))
}

async function toolRuleLookup(ctx, args, exec) {
  const topic = str(args.topic)
  const keyword = str(args.keyword)
  if (!topic && !keyword) throw new Error('请至少提供 topic（modules / rules / data-model / deploy / customize / skill）或 keyword')
  if (topic && !TOPIC_DOCS[topic]) throw new Error('未知 topic：' + topic + '（可选：' + Object.keys(TOPIC_DOCS).join(' / ') + '）')

  if (keyword) {
    const hits = []
    const topics = topic ? [topic] : Object.keys(TOPIC_DOCS)
    for (const t of topics) {
      const meta = TOPIC_DOCS[t]
      const p = path.resolve(REF_DIR, meta.file)
      if (!existsSync(p)) continue
      const md = stripFrontmatter(readText(p))
      for (const sec of splitSections(md)) {
        if (sec.text.toLowerCase().includes(keyword.toLowerCase())) {
          hits.push({
            topic: t,
            file: meta.file.replace('../', ''),
            heading: sec.heading,
            excerpt: sec.text.length > 1800 ? sec.text.slice(0, 1800) + '…' : sec.text,
          })
          if (hits.length >= 6) break
        }
      }
      if (hits.length >= 6) break
    }
    return { ok: true, keyword, topic: topic || null, matchCount: hits.length, hits, note: hits.length ? '摘录自随包参考文档；需要全文可调用 darwin_rule_lookup 并传 topic（不带 keyword）。' : '没有匹配的章节，可换关键词，或按 topic 取整篇文档。' }
  }

  const meta = TOPIC_DOCS[topic]
  const p = path.resolve(REF_DIR, meta.file)
  if (!existsSync(p)) throw new Error('参考文档不存在：' + meta.file)
  const md = stripFrontmatter(readText(p))
  const content = md.length > 14000 ? md.slice(0, 14000) + '\n…（已截断，完整内容见站点模板/技能资源文件）' : md
  return { ok: true, topic, file: meta.file.replace('../', ''), title: mdTitle(md) || meta.title, chars: md.length, lines: countLines(md), content }
}

async function toolRosterTemplate(ctx, args, exec) {
  const base = await resolveBaseDir(ctx, exec)
  const rawPath = str(args.target_path) || '达尔文生命树-员工导入模板.csv'
  const target = resolveTarget(base, rawPath)
  const allowExisting = args.overwrite === true
  if (existsSync(target) && !allowExisting) throw new Error('目标文件已存在：' + target + '。如需覆盖请传 overwrite=true')
  mkdirSync(path.dirname(target), { recursive: true })
  const csv = '\uFEFF' + ROSTER_COLUMNS.join(',') + '\r\n'
  writeFileSync(target, csv, 'utf8')
  return {
    ok: true,
    path: target,
    columns: ROSTER_COLUMNS,
    bytes: Buffer.byteLength(csv, 'utf8'),
    note: '空白模板（仅表头、无示例行）。系统导入时仅「姓名」为必填，其余列可留空；列顺序与系统「员工导入模板」一致，表头请勿改动。',
  }
}

/* ------------------------------------------------------------------ */
/* 插件入口                                                             */
/* ------------------------------------------------------------------ */

export function apply(ctx) {
  /* 1) 注册技能：正文来自随包 SKILL.md，资源基底指向技能目录（references/ 与 templates/ 按相对路径解析） */
  try {
    const raw = readText(path.join(SKILL_DIR, 'SKILL.md'))
    const body = stripFrontmatter(raw).trim()
    ctx.skills.register({
      name: 'darwin-life-tree',
      description: SKILL_DESCRIPTION,
      content: body,
      source: 'bundled',
      resourceBase: { kind: 'directory', path: SKILL_DIR },
    })
  } catch (e) {
    ctx.logger?.warn?.('[darwin-life-tree] 注册技能失败：' + (e && e.message ? e.message : String(e)))
  }

  /* 2) 注册工具 */
  const tools = [
    makeTool({
      name: 'darwin_site_scaffold',
      description: '在工作区生成一套全新、空白的「达尔文生命树」HR 站点（index.html / invite.html / server.js / package.json / assets）。不含任何历史业务数据。目标目录非空时默认拒绝，确认后才覆盖模板同名文件。',
      parameters: {
        type: 'object',
        properties: {
          target_dir: { type: 'string', description: '目标目录：绝对路径，或相对当前会话工作目录的路径（如 darwin-life-tree）' },
          allow_existing: { type: 'boolean', description: '目标目录已存在且非空时是否允许覆盖模板文件，默认 false' },
        },
        required: ['target_dir'],
        additionalProperties: false,
      },
      execute: (args, exec) => toolScaffold(ctx, args || {}, exec),
    }),
    makeTool({
      name: 'darwin_site_verify',
      description: '校验一个达尔文生命树站点目录：必需文件是否齐全、模板是否已脱敏（无绩效种子数据、无线上 sharecode、无云端 SDK 与服务地址）、server.js 语法是否通过、data/ 业务数据是否存在。',
      parameters: {
        type: 'object',
        properties: {
          site_dir: { type: 'string', description: '站点目录：绝对路径，或相对当前会话工作目录的路径' },
        },
        required: ['site_dir'],
        additionalProperties: false,
      },
      execute: (args, exec) => toolVerify(ctx, args || {}, exec),
    }),
    makeTool({
      name: 'darwin_site_stats',
      description: '只读读取某个运行中的达尔文生命树站点的汇总统计（/api/state）：员工总数/在职/离职/试用/正式/实习生、候选人、Offer、面试与评价、离职办理、绩效周期记录数、账号数。不返回任何人员明细。',
      parameters: {
        type: 'object',
        properties: {
          site_url: { type: 'string', description: '站点地址，如 http://localhost:3000 或 https://your-host.example' },
          sharecode: { type: 'string', description: '站点部署在带 sharecode 的托管平台时传入；本地服务可不传' },
          ws: { type: 'string', description: '工作区标识，默认 default' },
        },
        required: ['site_url'],
        additionalProperties: false,
      },
      execute: (args, exec) => toolStats(ctx, args || {}, exec),
    }),
    makeTool({
      name: 'darwin_rule_lookup',
      description: '查阅达尔文生命树随包参考文档：传 topic 取整篇（modules 模块手册 / rules 业务口径 / data-model 数据模型 / deploy 部署 / customize 二次开发 / skill 技能总览）；传 keyword 按关键词检索相关章节摘录。',
      parameters: {
        type: 'object',
        properties: {
          topic: { type: 'string', enum: Object.keys(TOPIC_DOCS), description: '文档主题' },
          keyword: { type: 'string', description: '关键词（如 待入职、转正日期、指标确认、墓碑、PORT）' },
        },
        additionalProperties: false,
      },
      execute: (args, exec) => toolRuleLookup(ctx, args || {}, exec),
    }),
    makeTool({
      name: 'darwin_roster_template',
      description: '在工作区生成空白的花名册导入模板 CSV（28 列，仅表头无示例行，列头与系统「员工导入模板」一致），供 HR 填好后在智纳 · 花名册导入。',
      parameters: {
        type: 'object',
        properties: {
          target_path: { type: 'string', description: '输出文件路径，默认 达尔文生命树-员工导入模板.csv（相对当前会话工作目录）' },
          overwrite: { type: 'boolean', description: '目标文件已存在时是否覆盖，默认 false' },
        },
        additionalProperties: false,
      },
      execute: (args, exec) => toolRosterTemplate(ctx, args || {}, exec),
    }),
  ]

  for (const t of tools) ctx.tools.register(t)

  ctx.logger?.info?.(`[darwin-life-tree] loaded: skill darwin-life-tree + ${tools.length} tools`)
}
