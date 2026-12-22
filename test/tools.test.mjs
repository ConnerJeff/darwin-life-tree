import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'
import * as plugin from '../index.js'

const TMP_ROOT = mkdtempSync(path.join(os.tmpdir(), 'dsh-dlt-test-'))
process.on('exit', () => {
  try { rmSync(TMP_ROOT, { recursive: true, force: true }) } catch { /* ignore */ }
})

function mountPlugin() {
  const tools = new Map()
  const skills = []
  const logs = []
  const ctx = {
    logger: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
    tools: {
      register(t) {
        assert.ok(t && typeof t.name === 'string' && typeof t.execute === 'function', 'tool definition shape')
        assert.ok(t.parameters && t.parameters.type === 'object', 'parameters JSON Schema')
        assert.ok(t.output && t.output.schema && typeof t.output.render === 'function', 'output contract')
        tools.set(t.name, t)
        return () => tools.delete(t.name)
      },
    },
    skills: {
      register(s) {
        skills.push(s)
        return () => {}
      },
    },
  }
  plugin.apply(ctx)
  return { tools, skills, logs, ctx }
}

const exec = () => ({ signal: new AbortController().signal })

function startListening(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
}

test('插件导出与注册：1 个技能 + 5 个工具', () => {
  assert.equal(plugin.name, 'darwin-life-tree')
  assert.deepEqual(plugin.inject, ['tools', 'skills'])
  const { tools, skills } = mountPlugin()
  assert.equal(skills.length, 1)
  assert.equal(skills[0].name, 'darwin-life-tree')
  assert.ok(skills[0].description.includes('达尔文生命树'))
  assert.ok(skills[0].content.includes('# 达尔文生命树'))
  assert.ok(skills[0].resourceBase && skills[0].resourceBase.kind === 'directory' && existsSync(skills[0].resourceBase.path))

  assert.deepEqual([...tools.keys()].sort(), [
    'darwin_roster_template',
    'darwin_rule_lookup',
    'darwin_site_scaffold',
    'darwin_site_stats',
    'darwin_site_verify',
  ])
  for (const t of tools.values()) {
    assert.ok(t.description.length > 10, t.name + ' description')
  }
})

test('darwin_rule_lookup：整篇 / 关键词 / 参数校验', async () => {
  const { tools } = mountPlugin()
  const lookup = tools.get('darwin_rule_lookup')

  const rules = await lookup.execute({ topic: 'rules' }, exec())
  assert.equal(rules.ok, true)
  assert.equal(rules.file, 'rules.md')
  assert.ok(rules.content.includes('待入职'))
  assert.ok(rules.chars > 1000)

  const hits = await lookup.execute({ keyword: '墓碑' }, exec())
  assert.equal(hits.ok, true)
  assert.ok(hits.matchCount >= 1, 'keyword hits')
  assert.ok(hits.hits[0].excerpt.includes('墓碑'))

  const deploy = await lookup.execute({ topic: 'deploy', keyword: '303' }, exec())
  assert.equal(deploy.ok, true)
  assert.equal(deploy.matchCount, 0)

  await assert.rejects(() => lookup.execute({}, exec()), /至少提供/)
  await assert.rejects(() => lookup.execute({ topic: 'nope' }, exec()), /未知 topic/)
})

test('darwin_roster_template：28 列空白模板 + 覆盖保护', async () => {
  const { tools } = mountPlugin()
  const roster = tools.get('darwin_roster_template')
  const out = path.join(TMP_ROOT, 'roster', '模板.csv')

  const r = await roster.execute({ target_path: out }, exec())
  assert.equal(r.ok, true)
  assert.equal(r.columns.length, 28)
  assert.equal(r.columns[0], '姓名')
  assert.equal(r.columns[27], '备注')
  const buf = readFileSync(out)
  assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 BOM')
  const text = buf.toString('utf8').slice(1).trim()
  assert.equal(text.split(',').length, 28, 'one header row only')
  assert.ok(text.includes('试用期 / 实习期'))

  await assert.rejects(() => roster.execute({ target_path: out }, exec()), /已存在/)
  const r2 = await roster.execute({ target_path: out, overwrite: true }, exec())
  assert.equal(r2.ok, true)
})

test('darwin_site_scaffold + darwin_site_verify：空白站点与脱敏标记', async () => {
  const { tools } = mountPlugin()
  const scaffold = tools.get('darwin_site_scaffold')
  const verify = tools.get('darwin_site_verify')
  const target = path.join(TMP_ROOT, 'site-a')

  await assert.rejects(() => scaffold.execute({}, exec()), /target_dir/)

  const r = await scaffold.execute({ target_dir: target }, exec())
  assert.equal(r.ok, true)
  assert.equal(r.path, target)
  assert.equal(r.emptyDatabase, true)
  assert.equal(r.dataDirPresent, false)
  assert.equal(r.defaultAccount.name, '管理员')
  const names = r.entries.map((e) => e.name)
  for (const n of ['index.html', 'invite.html', 'server.js', 'package.json', 'assets/']) {
    assert.ok(names.includes(n), 'entry ' + n)
  }
  assert.ok(r.totalBytes > 1000000)

  // 模板内部不再包含历史绩效种子或部署 sharecode 兜底
  const html = readFileSync(path.join(target, 'index.html'), 'utf8')
  assert.ok(html.includes('var PERF_NOV_SEED = null;'))
  assert.ok(!/var PERF_NOV_SEED = \{/.test(html))
  assert.ok(html.includes('const INV_SC_FALLBACK = "";'))
  assert.ok(html.includes('name:"管理员",pin:"123456"'));

  // 完全独立开源版：模板内不含任何云端地址、密钥、远程 SDK 或内部平台标识
  assert.ok(!/workbuddy|wbpk_|WorkBuddyCloud|workbuddy-cloud-sdk|darwin-interview\.app/i.test(html), '模板不应包含云端地址 / 密钥 / SDK')
  assert.ok(!/workbuddy/i.test(readFileSync(path.join(target, 'invite.html'), 'utf8')), 'invite.html 不应包含云端标识')
  assert.ok(!/workbuddy/i.test(readFileSync(path.join(target, 'server.js'), 'utf8')), 'server.js 不应包含云端标识')
  assert.ok(!/\ufffd/.test(html), '模板不应含乱码替换字符')

  // 非空目录默认拒绝，确认后才允许覆盖模板
  await assert.rejects(() => scaffold.execute({ target_dir: target }, exec()), /已存在且非空/)
  const again = await scaffold.execute({ target_dir: target, allow_existing: true }, exec())
  assert.equal(again.ok, true)
  assert.equal(again.reusedExistingDir, true)

  // verify：正常
  const v = await verify.execute({ site_dir: target }, exec())
  assert.equal(v.ok, true)
  assert.deepEqual(v.missing, [])
  assert.equal(v.markers.seedRemoved, true)
  assert.equal(v.markers.sharecodeFallbackEmpty, true)
  assert.equal(v.markers.cloudFree, true)
  assert.equal(v.serverSyntaxOk, true)
  assert.equal(v.dataDirPresent, false)
  assert.equal(v.packageJson.name, 'darwin-interview')

  // verify：篡改后的站点应失败
  const bad = path.join(TMP_ROOT, 'site-bad')
  cpSync(target, bad, { recursive: true })
  writeFileSync(path.join(bad, 'index.html'), html.replace('var PERF_NOV_SEED = null;', 'var PERF_NOV_SEED = {"x":1};'), 'utf8')
  const vb = await verify.execute({ site_dir: bad }, exec())
  assert.equal(vb.ok, false)
  assert.equal(vb.markers.seedRemoved, false)

  // verify：模板里混入云端 SDK / 地址时也应判失败
  const badCloud = path.join(TMP_ROOT, 'site-bad-cloud')
  cpSync(target, badCloud, { recursive: true })
  writeFileSync(path.join(badCloud, 'index.html'), html.replace('</body>', '<script>var WorkBuddyCloud={}</script></body>'), 'utf8')
  const vc = await verify.execute({ site_dir: badCloud }, exec())
  assert.equal(vc.ok, false)
  assert.equal(vc.markers.cloudFree, false)

  await assert.rejects(() => verify.execute({ site_dir: path.join(TMP_ROOT, 'nope') }, exec()), /不存在/)
})

test('darwin_site_stats：汇总口径（假站点）', async () => {
  const { tools } = mountPlugin()
  const stats = tools.get('darwin_site_stats')
  const sample = {
    rev: 7,
    data: {
      employees: [
        { id: 'e1', status: '试用', internMark: true },
        { id: 'e2', status: '正式' },
        { id: 'e3', status: '已离职' },
      ],
      candidates: [{}, {}, {}, {}],
      offers: [{}, {}],
      schedules: [{}, {}, {}, {}, {}],
      evaluations: [{}, {}, {}, {}, {}, {}],
      offboardings: [{ finished: false }, { finished: true }],
      perfGoals: [{ cycle: '2026-12' }, { cycle: '2026-12' }, { cycle: '2026-11' }],
      perfEvals: [{ cycle: '2026-12' }],
      accounts: [{}, {}],
    },
  }
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x')
    if (u.pathname === '/api/state') {
      if (u.searchParams.get('sharecode') === 'good' || !u.searchParams.has('sharecode')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(sample))
      } else {
        res.writeHead(403, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'bad sharecode' }))
      }
      return
    }
    res.writeHead(404)
    res.end('not found')
  })
  const port = await startListening(server)
  try {
    const r = await stats.execute({ site_url: `http://127.0.0.1:${port}` }, exec())
    assert.equal(r.ok, true)
    assert.equal(r.rev, 7)
    assert.equal(r.counts.employeesTotal, 3)
    assert.equal(r.counts.employeesActive, 2)
    assert.equal(r.counts.employeesLeft, 1)
    assert.equal(r.counts.probation, 1)
    assert.equal(r.counts.regular, 1)
    assert.equal(r.counts.interns, 1)
    assert.equal(r.counts.candidates, 4)
    assert.equal(r.counts.offers, 2)
    assert.equal(r.counts.schedules, 5)
    assert.equal(r.counts.evaluations, 6)
    assert.equal(r.counts.offboardingsOpen, 1)
    assert.equal(r.counts.perfGoals, 3)
    assert.equal(r.counts.perfEvals, 1)
    assert.deepEqual(r.perfCycles, [
      { cycle: '2026-12', goals: 2, evals: 1 },
      { cycle: '2026-11', goals: 1, evals: 0 },
    ])
    // 只返回计数，不泄出人员记录
    const flat = JSON.stringify(r)
    assert.ok(!flat.includes('"e1"'))
    assert.ok(!flat.includes('employees":['))

    const denied = stats.execute({ site_url: `http://127.0.0.1:${port}`, sharecode: 'bad' }, exec())
    await assert.rejects(() => denied, /HTTP 403/)
    await assert.rejects(() => stats.execute({ site_url: 'ftp://x' }, exec()), /http/)
  } finally {
    await new Promise((r) => server.close(r))
  }
})

test('端到端：脚手架站点真实启动后，darwin_site_stats 能读到空库并统计新推的数据', async () => {
  const { tools } = mountPlugin()
  const scaffold = tools.get('darwin_site_scaffold')
  const stats = tools.get('darwin_site_stats')
  const target = path.join(TMP_ROOT, 'site-live')
  const r = await scaffold.execute({ target_dir: target }, exec())
  assert.equal(r.ok, true)

  const port = 18873 + Math.floor(Math.random() * 200)
  const child = spawn(process.execPath, ['server.js'], { cwd: target, env: { ...process.env, PORT: String(port) }, stdio: 'ignore' })
  try {
    let up = false
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/sysinfo`)
        if (res.ok) { up = true; break }
      } catch { /* not ready */ }
      await new Promise((res) => setTimeout(res, 150))
    }
    assert.ok(up, 'scaffolded server should start')

    const empty = await stats.execute({ site_url: `http://127.0.0.1:${port}` }, exec())
    assert.equal(empty.ok, true)
    assert.equal(empty.counts.employeesTotal, 0)
    assert.equal(empty.counts.perfEvals, 0)
    assert.equal(empty.emptyState, true)

    // 推入一条测试数据（只存在临时目录，不写进插件包）
    const push = await fetch(`http://127.0.0.1:${port}/api/push`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rev: 1, data: { employees: [{ id: 'tmp1', name: '测试甲', status: '试用', updatedAt: 1 }] } }),
    })
    assert.equal(push.ok, true)
    const after = await stats.execute({ site_url: `http://127.0.0.1:${port}` }, exec())
    assert.equal(after.counts.employeesTotal, 1)
    assert.equal(after.counts.employeesActive, 1)
    assert.equal(after.counts.probation, 1)
  } finally {
    try { child.kill() } catch { /* ignore */ }
  }
})
