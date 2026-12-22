/* 达尔文生命树 · 同步后端（招聘 / 入职 / 员工 / 转正 全周期数据）
   前端调用的接口：GET /api/state、POST /api/push、POST/GET /api/file
   数据落盘到 ./data/state.json，原简历等附件落盘到 ./data/files/
*/
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const FILES = path.join(DATA, 'files');
/* 原件包：随部署包一起发布的简历原件快照。容器整机重建后 data/files 会被清空，
   但部署包会被平台重新铺一份，所以从这里回退读取，原件不会失效。只读，不写入。 */
const BUNDLE = path.join(ROOT, 'originals');
try { fs.mkdirSync(FILES, { recursive: true }); } catch (e) {}

/* 先找运行时目录，再找部署包快照 */
function locateFile(id) {
  const a = path.join(FILES, id);
  try { if (fs.existsSync(a) && fs.statSync(a).isFile()) return { file: a, from: 'data' }; } catch (e) {}
  const b = path.join(BUNDLE, id);
  try { if (fs.existsSync(b) && fs.statSync(b).isFile()) return { file: b, from: 'bundle' }; } catch (e) {}
  return null;
}
function mimeOf(file) {
  let mime = 'application/octet-stream';
  try { mime = JSON.parse(fs.readFileSync(file + '.json', 'utf8')).mime || mime; } catch (e) {}
  return mime;
}
function bundleStat() {
  let count = 0, bytes = 0;
  try {
    for (const f of fs.readdirSync(BUNDLE)) {
      if (f.endsWith('.json')) continue;
      try { const s = fs.statSync(path.join(BUNDLE, f)); if (s.isFile()) { count++; bytes += s.size; } } catch (e) {}
    }
  } catch (e) {}
  return { count, bytes };
}

const STATE_FILE = path.join(DATA, 'state.json');
const MAX_BODY = 64 * 1024 * 1024;

let store = { rev: 0, data: null };
try {
  if (fs.existsSync(STATE_FILE)) {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (raw && raw.data) store = { rev: raw.rev || 0, data: raw.data };
  }
} catch (e) { console.error('load state failed', e.message); }

let saveTimer = null;
function persist() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const tmp = STATE_FILE + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(store));
      fs.renameSync(tmp, STATE_FILE);
    } catch (e) { console.error('persist failed', e.message); }
  }, 300);
}

function json(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function countOf(d) { return d && Array.isArray(d.candidates) ? d.candidates.length : 0; }

/* 逐条合并：客户端推上来的是「整库」。只要有某个端还停在旧快照（后台标签页、
   断网重连、本地缓存被截断），它的一次推送就会把别人刚提交的记录抹掉 ——
   典型事故：面试评价提交成功后又回到「待评价」，反复重填三次也留不住。
   规则：按 id 逐条取 updatedAt 更新的一份，云端有、推送里没有的记录一律保留；
        删除仍靠墓碑清单（meta.del）传播，这里只做并集，不比客户端更激进。 */
const SYNC_COLLS = ['positions', 'candidates', 'schedules', 'evaluations', 'offers', 'settings',
  'templates', 'tickets', 'faqExtra', 'obMats', 'employees', 'empInvites', 'inviteSubs',
  'merits', 'meritSettles', 'offboardings', 'perfTemplates', 'perfGoals', 'perfEvals', 'offStdFiles', 'logs'];
function mergeRecords(prev, next) {
  if (!prev || !next) return next || prev || {};
  SYNC_COLLS.forEach(k => {
    const p = prev[k];
    const n = next[k];
    if (!Array.isArray(p)) return;
    if (!Array.isArray(n)) { next[k] = p; return; }
    const map = new Map();
    n.forEach(x => { if (x && x.id) map.set(x.id, x); });
    p.forEach(x => {
      if (!x || !x.id) return;
      const cur = map.get(x.id);
      if (!cur) { map.set(x.id, x); return; }              /* 推送里缺 → 保留云端这份 */
      if (k === 'evaluations') { map.set(x.id, mergeEvalRec(x, cur)); return; }
      if (k === 'schedules') { map.set(x.id, mergeSchedRec(x, cur)); return; }
      if ((x.updatedAt || 0) > (cur.updatedAt || 0)) map.set(x.id, x);
    });
    const noId = n.filter(x => !x || !x.id);               /* 无 id 的散记录别丢 */
    next[k] = [...map.values(), ...noId];
    /* 日志始终按时间升序存：客户端瘦身缓存只保留最后 400 条，推送上来时云端独有的大量
       历史日志会被并到数组尾部；不排序的话数组顺序会不断被打乱，前端「最近动态」
       取末尾 6 条就会把几个月前的旧记录当成最新动态。 */
    if (k === 'logs') next[k].sort((a, b) => ((a && a.at) || 0) - ((b && b.at) || 0));
  });
  /* 墓碑并集：某一端删过的记录，别的端也要能删 */
  if (next.meta && typeof next.meta === 'object') {
    const pd = Array.isArray(prev.meta && prev.meta.del) ? prev.meta.del : [];
    const nd = Array.isArray(next.meta.del) ? next.meta.del.slice() : [];
    if (pd.length) {
      const seen = new Set(nd.map(x => x && (x.k + ':' + x.id)));
      pd.forEach(x => { if (x && !seen.has(x.k + ':' + x.id)) nd.push(x); });
      next.meta.del = nd.slice(-2000);
    }
  }
  /* 墓碑落地：删过的记录直接从库里的集合剔除。
     否则「缺记录即保留」这条规则会让删除永远删不掉 —— 任何还带着旧副本的端一推，
     被删的那条又回到库里（和评价反复复活是同一类问题）。 */
  if (next.meta && Array.isArray(next.meta.del) && next.meta.del.length) {
    const gone = new Set();
    next.meta.del.forEach(x => { if (x && x.k && x.id) gone.add(x.k + ':' + x.id); });
    SYNC_COLLS.forEach(k => {
      if (!Array.isArray(next[k])) return;
      const kept = next[k].filter(x => !x || !x.id || !gone.has(k + ':' + x.id));
      if (kept.length !== next[k].length) next[k] = kept;
    });
  }
  return next;
}
/* 评价：轮次取并集。旧副本（后台标签页 / 断网重连）里没有刚提交的那一轮，
   纯按 updatedAt 取整份就会把这一轮抹掉 —— 这正是「评价提交后又回到待评价」的真凶。
   同轮次仍以较新的一份为准，只补齐「另一份完全缺失的轮次」。 */
function mergeEvalRec(a, b) {
  const newer = ((b && b.updatedAt) || 0) >= ((a && a.updatedAt) || 0) ? b : a;
  const older = newer === b ? a : b;
  const out = Object.assign({}, newer);
  const rounds = Array.isArray(out.rounds) ? out.rounds.slice() : [];
  const have = new Set(rounds.map(r => String((r && r.round) || '').trim()));
  (Array.isArray(older && older.rounds) ? older.rounds : []).forEach(r => {
    const nm = String((r && r.round) || '').trim();
    if (!nm || have.has(nm)) return;
    rounds.push(r); have.add(nm);
  });
  out.rounds = rounds;
  return out;
}
/* 面试安排：保留「已提交评价」水印（s.evalAt / s.evalId），不让旧副本把它抹掉 */
function mergeSchedRec(a, b) {
  const out = ((b && b.updatedAt) || 0) >= ((a && a.updatedAt) || 0) ? b : a;
  const other = out === b ? a : b;
  /* 水印只做「防丢」：谁有就补回来。但另一端明确撤过（evalCleared，评价被删 / 轮次改走）
     就不能再补 —— 否则那场面试永远显示「已评价」，谁都填不了。 */
  if (out && !out.evalAt && other && other.evalAt && !out.evalCleared) { out.evalAt = other.evalAt; out.evalId = other.evalId; }
  return out;
}

/* 重字段保护：前端本地缓存超出 localStorage 配额后会落「瘦身快照」（不含简历原件/解析全文），
   若它抢先推上来，简历原件会被抹掉。这里按候选人 id 把缺失的重字段从存量补齐。 */
const HEAVY_FIELDS = ['resumeFile', 'resumeText'];
function preserveHeavy(prev, next) {
  if (!prev || !next || !Array.isArray(prev.candidates) || !Array.isArray(next.candidates)) return 0;
  const byId = new Map();
  prev.candidates.forEach(c => { if (c && c.id) byId.set(c.id, c); });
  let kept = 0;
  next.candidates.forEach(c => {
    if (!c || !c.id) return;
    const p = byId.get(c.id);
    if (!p) return;
    HEAVY_FIELDS.forEach(k => {
      if (!c[k] && p[k]) { c[k] = p[k]; kept++; }
    });
  });
  return kept;
}

/* 账号保护：客户端本地缓存被配额截断时会退化成「只有默认账号 123456」，
   推上来就会把真实的账号表（含管理员密码、角色、启用状态）整体覆盖。
   规则：无更新的 updatedAt 不得把密码改回 123456、不得改角色/停用；
        同名占位账号不得顶替真实账号；推送里既没有、也不在删除清单的账号视为误删，保留。 */
const DEFAULT_PIN = '123456';
function preserveAccounts(prev, next) {
  const pA = prev && Array.isArray(prev.settings) ? prev.settings.find(s => s && s.id === 'accounts') : null;
  const nA = next && Array.isArray(next.settings) ? next.settings.find(s => s && s.id === 'accounts') : null;
  if (!pA || !nA || !Array.isArray(pA.list) || !Array.isArray(nA.list)) return 0;
  const removed = new Set(Array.isArray(nA.removed) ? nA.removed : []);
  const byId = new Map(pA.list.filter(a => a && a.id).map(a => [a.id, a]));
  let kept = 0;
  const out = [];
  const seen = new Set();
  nA.list.forEach(a => {
    if (!a || !a.id) return;
    seen.add(a.id);
    const p = byId.get(a.id);
    if (p) {
      const newer = (a.updatedAt || 0) > (p.updatedAt || 0);
      if (!newer) {
        if (p.pin && (!a.pin || a.pin === DEFAULT_PIN) && p.pin !== DEFAULT_PIN) { a.pin = p.pin; kept++; }
        if (p.role && a.role !== p.role) { a.role = p.role; kept++; }
        if (p.active === false && a.active !== false) { a.active = false; kept++; }
        if (p.post && a.post !== p.post) { a.post = p.post; kept++; }
      }
      out.push(a);
      return;
    }
    const real = pA.list.find(x => x && x.name === a.name && x.pin !== DEFAULT_PIN);
    const placeholder = !a.updatedAt && a.pin === DEFAULT_PIN;
    if (real && placeholder && !removed.has(a.id)) { kept++; return; }
    out.push(a);
  });
  pA.list.forEach(p => {
    if (!p || !p.id || seen.has(p.id) || removed.has(p.id)) return;
    /* 云端这条如果只是首启占位账号、且本次推送里有同名真实账号 → 让位，不强行复活 */
    const replacedByName = nA.list.some(a => a && a.name === p.name && a.pin && a.pin !== DEFAULT_PIN);
    const ph = p.seeded === true || (!p.updatedAt && p.pin === DEFAULT_PIN && (p.by === '系统' || !p.by));
    if (ph && replacedByName) return;
    out.push(p); kept++;
  });
  if (kept) { nA.list = out; nA.updatedAt = Math.max(nA.updatedAt || 0, Date.now()); }
  return kept;
}

function serveStatic(req, res) {
  const url = req.url.split('?')[0];
  /* 原件包不通过静态路径直接暴露，只走 /api/file（便于统计与后续加权限） */
  if (url === '/originals' || url.startsWith('/originals/')) { res.writeHead(404); return res.end('not found'); }
  let file = path.join(ROOT, decodeURIComponent(url === '/' ? '/index.html' : url));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      if (url !== '/' && path.extname(url)) { res.writeHead(404); return res.end('not found'); }
      file = path.join(ROOT, 'index.html');
      return sendFile(res, file);
    }
    sendFile(res, file);
  });
}

function sendFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    const ext = path.extname(file).toLowerCase();
    const type = ext === '.html' ? 'text/html; charset=utf-8'
      : ext === '.js' ? 'application/javascript; charset=utf-8'
      : ext === '.css' ? 'text/css; charset=utf-8'
      : ext === '.json' ? 'application/json; charset=utf-8'
      : ext === '.svg' ? 'image/svg+xml'
      : ext === '.png' ? 'image/png'
      : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
      : ext === '.pdf' ? 'application/pdf'
      : 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

/* ============================================================
   扫码邀请：提交队列
   ------------------------------------------------------------
   浏览器是 state 的唯一写入者（多写者会把 rev 搅乱），所以这里不直接改 state，
   而是把扫码提交写进独立的 data/invites.json 队列；
   前端每 5 秒来取一次，落档到花名册后 ack 删除。取走才删 → 不会丢。
   ============================================================ */
const INVITE_FILE = path.join(DATA, 'invites.json');
let inviteQueue = [];
try {
  if (fs.existsSync(INVITE_FILE)) {
    const raw = JSON.parse(fs.readFileSync(INVITE_FILE, 'utf8'));
    inviteQueue = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.items) ? raw.items : []);
  }
} catch (e) { console.error('load invites failed', e.message); }
let invTimer = null;
function persistInvites() {
  if (invTimer) return;
  invTimer = setTimeout(() => {
    invTimer = null;
    const tmp = INVITE_FILE + '.tmp';
    try { fs.writeFileSync(tmp, JSON.stringify({ items: inviteQueue })); fs.renameSync(tmp, INVITE_FILE); }
    catch (e) { console.error('persist invites failed', e.message); }
  }, 120);
}
function findInvite(t) {
  const d = store.data;
  const list = d && Array.isArray(d.empInvites) ? d.empInvites : [];
  return list.filter(x => x && x.token === t)[0] || null;
}
function inviteState(inv) {
  if (!inv) return 'missing';
  if (inv.status !== 'open') return 'closed';
  if (inv.expAt && inv.expAt < Date.now()) return 'expired';
  return 'ok';
}
const INV_FIELDS = { name: 20, phone: 20, idNo: 18, email: 60, hukou: 40, address: 80, dept: 20, pos: 30,
  onboardDate: 10, probation: 14, emName: 20, emRelation: 10, emPhone: 20, bankName: 20, bankNo: 25,
  bankBranch: 40, school: 40, major: 40, degree: 10, eduEnd: 10 };
function cleanInvData(src) {
  const out = {};
  if (!src || typeof src !== 'object') return out;
  for (const k in INV_FIELDS) {
    const v = src[k];
    if (typeof v !== 'string') continue;
    const s = v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, INV_FIELDS[k]);
    if (s) out[k] = s;
  }
  return out;
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  const p = u.pathname;

  try {
    if (p === '/api/state' && req.method === 'GET') {
      return json(res, 200, { rev: store.rev, data: store.data });
    }

    if (p === '/api/push' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      const rev = Number(body.rev) || 0;
      const incoming = body.data;
      if (!incoming || typeof incoming !== 'object') return json(res, 400, { error: 'bad data' });
      /* 版本回退保护：客户端用旧版本(或空库)推上来时，不覆盖服务端更新的数据 */
      if (rev < store.rev && countOf(incoming) < countOf(store.data)) {
        return json(res, 200, { rev: store.rev, data: store.data, ignored: true });
      }
      store.rev = Math.max(rev, store.rev);
      const merged = mergeRecords(store.data, incoming);
      const kept = preserveHeavy(store.data, merged);
      const keptAcct = preserveAccounts(store.data, merged);
      store.data = merged;
      persist();
      if (kept || keptAcct) console.log('preserved heavy:', kept, 'accounts:', keptAcct);
      return json(res, 200, { rev: store.rev, data: store.data, kept, keptAcct });
    }

    /* 扫码填写页：公开访问，页面本身只有框架，数据靠 /api/invite 按 token 取 */
    if ((p === '/invite' || p === '/invite/') && req.method === 'GET') {
      return sendFile(res, path.join(ROOT, 'invite.html'));
    }

    if (p === '/api/invite' && req.method === 'GET') {
      const t = (u.searchParams.get('t') || '').replace(/[^a-z0-9]/gi, '').slice(0, 40);
      const inv = t ? findInvite(t) : null;
      const st = inviteState(inv);
      if (st !== 'ok') return json(res, 200, { ok: false, error: st });
      return json(res, 200, {
        ok: true, mode: inv.empId ? 'fill' : 'new', name: inv.empName || '',
        dept: inv.dept || '', posName: inv.posName || '', onboardDate: inv.onboardDate || '',
        probation: inv.probation || '', by: inv.by || '', expAt: inv.expAt || 0
      });
    }

    if (p === '/api/invite/submit' && req.method === 'POST') {
      const raw = await readBody(req);
      if (raw.length > 20000) return json(res, 413, { ok: false, error: 'too large' });
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch (e) { return json(res, 400, { ok: false, error: 'bad body' }); }
      const t = String(body.t || '').replace(/[^a-z0-9]/gi, '').slice(0, 40);
      const inv = t ? findInvite(t) : null;
      const st = inviteState(inv);
      if (st !== 'ok') return json(res, 200, { ok: false, error: st });
      const data = cleanInvData(body.data);
      if (!data.name || !data.phone) return json(res, 400, { ok: false, error: 'missing name or phone' });
      /* 同一个邀请 10 分钟内最多 20 次，防止有人脚本刷 */
      const recent = inviteQueue.filter(x => x && x.token === t && Date.now() - (x.at || 0) < 600000).length;
      if (recent >= 20) return json(res, 429, { ok: false, error: 'frequent' });
      const item = { id: crypto.randomBytes(8).toString('hex'), at: Date.now(), token: t, inviteId: inv.id || '', data };
      inviteQueue.push(item);
      if (inviteQueue.length > 500) inviteQueue = inviteQueue.slice(-500);
      persistInvites();
      console.log('invite submit', t, data.name);
      return json(res, 200, { ok: true });
    }

    if (p === '/api/invite/inbox' && req.method === 'GET') {
      return json(res, 200, { ok: true, items: inviteQueue });
    }

    if (p === '/api/invite/ack' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
      if (!ids.length) return json(res, 200, { ok: true, removed: 0 });
      const before = inviteQueue.length;
      const set = new Set(ids);
      inviteQueue = inviteQueue.filter(x => !(x && set.has(String(x.id))));
      persistInvites();
      return json(res, 200, { ok: true, removed: before - inviteQueue.length });
    }

    if (p === '/api/file' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      const m = /^data:([^;]*);base64,(.*)$/s.exec(body.data || '');
      if (!m) return json(res, 400, { error: 'bad file' });
      const buf = Buffer.from(m[2], 'base64');
      const id = crypto.randomBytes(9).toString('hex');
      const ext = (body.ext || '').replace(/[^.a-z0-9]/gi, '').slice(0, 8);
      fs.writeFileSync(path.join(FILES, id + ext), buf);
      fs.writeFileSync(path.join(FILES, id + ext + '.json'), JSON.stringify({ name: body.name || '', mime: body.mime || m[1] || '' }));
      return json(res, 200, { ok: true, url: '/api/file?id=' + id + ext });
    }

    if (p === '/api/file' && req.method === 'GET') {
      const id = (u.searchParams.get('id') || '').replace(/[^a-z0-9.]/gi, '');
      const hit = id ? locateFile(id) : null;
      if (!hit) { res.writeHead(404); return res.end('not found'); }
      const mime = mimeOf(hit.file);
      const buf = fs.readFileSync(hit.file);
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': buf.length,
        'Cache-Control': 'private, max-age=86400',
        'X-File-Source': hit.from
      });
      return res.end(buf);
    }

    /* 只读：容器磁盘容量与实际占用（用于评估可存储体量） */
    if (p === '/api/sysinfo' && req.method === 'GET') {
      let fileBytes = 0, fileCount = 0, big = 0;
      try {
        for (const f of fs.readdirSync(FILES)) {
          if (f.endsWith('.json')) continue;
          const s = fs.statSync(path.join(FILES, f));
          fileBytes += s.size; fileCount++;
          if (s.size > big) big = s.size;
        }
      } catch (e) {}
      let stateBytes = 0;
      try { stateBytes = fs.statSync(STATE_FILE).size; } catch (e) {}
      let disk = null;
      try {
        if (fs.statfsSync) {
          const s = fs.statfsSync(DATA);
          disk = {
            total: s.blocks * s.bsize,
            free: s.bavail * s.bsize,
            used: (s.blocks - s.bfree) * s.bsize
          };
        }
      } catch (e) {}
      return json(res, 200, {
        ok: true, rev: store.rev,
        candidates: countOf(store.data),
        invites: inviteQueue.length,
        stateBytes, fileBytes, fileCount, largestFile: big,
        bundle: bundleStat(),
        disk, node: process.version, uptimeSec: Math.round(process.uptime())
      });
    }

    if (p.startsWith('/api/')) { res.writeHead(404); return res.end('not found'); }

    return serveStatic(req, res);
  } catch (e) {
    console.error('req failed', e && e.message);
    try { json(res, 500, { error: String(e && e.message || e) }); } catch (e2) {}
  }
});

server.listen(PORT, '0.0.0.0', () => console.log('darwin tree server on ' + PORT));
