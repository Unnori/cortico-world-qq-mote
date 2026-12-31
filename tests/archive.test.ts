import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { ArchiveStore, AUTO_DIGEST_COOLDOWN_MS, extractArchiveText } from '../src/archive.ts';
import { DIGEST_DEFAULTS } from '../src/config.ts';
import type { Line } from '../src/normalize.ts';
import { opaqueId } from '../src/scene.ts';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const dirs: string[] = [];
const stores: ArchiveStore[] = [];

afterEach(() => {
  for (const s of stores.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function makeLine(id: string, sender: string, label: string, parts: Line['parts'], atMs: number, extra: Partial<Line> = {}): Line {
  return {
    id, sender, label, parts, atMs,
    called: false, mention: false, intact: true,
    ...extra,
  };
}

it.each([
  ['2026-03-09T00:15:00-04:00', '2026-03-08T12:00:00-04:00'],
  ['2026-11-01T23:45:00-05:00', '2026-10-31T12:00:00-04:00'],
])('resolves yesterday by New York calendar date at %s', (now, previous) => {
  const dir = mkdtempSync(join(tmpdir(), 'qqmote-dst-'));
  dirs.push(dir);
  const store = new ArchiveStore(dir, 'America/New_York');
  stores.push(store);
  const scope = opaqueId('10000', '1001'), at = Date.parse(previous);
  store.appendMessage(scope, '1001', makeLine('1', '42', '甲', ['午饭'], at));
  store.recordDigest(scope, '1001', 1, at, at + 60_000, 1, '昨天的午饭', at + 60_000, false);
  expect(store.getDigests(scope, 'yesterday', Date.parse(now))).toContain('昨天的午饭');
  expect(store.getDigests(scope, 'today', Date.parse(now))).not.toContain('昨天的午饭');
});

// 两条纯媒体结束未决尾部，既不增加文字条数，也不改变消化预算。
function finishTail(store: ArchiveStore, scope: string, group: string, at: number) {
  for (const i of [1, 2]) store.appendMessage(scope, group, makeLine(`end-${at}-${i}`, '42', '甲', ['[图片]'], at));
}

it('reports only the current segment for a group while retaining the storage total',()=>{
  const dir=mkdtempSync(join(tmpdir(),'qqm-segments-'));
  dirs.push(dir);
  const store=new ArchiveStore(dir,'UTC');
  stores.push(store);
  const now=Date.now(),a=opaqueId('123','1001'),b=opaqueId(a,'other');
  for(const [scope,n] of [[a,7],[b,2]] as const){
    for(let i=0;i<n;i++)store.appendMessage(scope,'1001',makeLine(String(i),'42','甲',[`消息${i}`],now+i),{backfill:true});
  }
  for(const [scope,n] of [[a,7],[b,2]] as const){
    const stats=store.stats(now,()=>scope);
    expect(stats.totalMessages).toBe(9);
    expect(stats.groups['1001']).toMatchObject({scope,undigested:n,messages:n});
    expect(!!store.pendingBatch(scope,{...DIGEST_DEFAULTS,force:true})).toBe(n>=5);
  }
  expect(store.stats(now,()=>undefined).groups).toEqual({});
});

it('binds historical receipts to the original login, group, trigger and reply across archive reopen',()=>{
  const dir=mkdtempSync(join(tmpdir(),'qqm-receipts-'));
  dirs.push(dir);
  const a=opaqueId('123','1001'),b=opaqueId('456','1001'),c=opaqueId('123','1002');
  const at=Date.now(),bucket=opaqueId(a,'old'),key=opaqueId(a,'ambient:10'),sender=opaqueId(a,'42');
  const writer=new ArchiveStore(dir);
  stores.push(writer);
  for(const [scope,group,id] of [[a,'1001',bucket],[b,'1001',b],[c,'1002',c]]) {
    writer.appendMessage(id,group,makeLine('10','42','甲',['触发'],at),{identityScope:scope});
    writer.appendMessage(id,group,makeLine('11','bot','我',['回复一'],at,{bot:true}));
    writer.appendMessage(id,group,makeLine('12','bot','我',['回复二'],at,{bot:true}));
  }
  const check=(store:ArchiveStore)=>{
    expect(store.detailBuckets('1001',a,at,key,true,sender)).toEqual([bucket]);
    expect(store.detailBuckets('1002',a,at,key,true,sender)).toEqual([]);
    expect(store.detailBuckets('1001',a,at,key,false,sender)).toEqual([]);
    expect(store.detailBuckets('1001',a,at,key,true,opaqueId(a,'43'))).toEqual([]);
    expect(store.botReplyAt(bucket,at,'turn')).toBeUndefined();
    const link=opaqueId(bucket,'turn:12');
    expect(store.botReplyAt(bucket,at,'turn',link)).toBe('回复二');
    expect(store.botReplyAt(bucket,at,'other',link)).toBeUndefined();
    expect(store.botReplyAt(b,at,'turn',link)).toBeUndefined();
  };
  check(writer);
  writer.close();
  stores.pop();
  const reader=new ArchiveStore(dir);
  stores.push(reader);
  check(reader);
});

it('retains a locked batch, retries it after the lock is released and stores each ID once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqm-busy-'));
  dirs.push(dir);
  const warnings: number[] = [];
  const store = new ArchiveStore(dir, 'UTC', count => warnings.push(count));
  stores.push(store);
  const scope = opaqueId('123', '1001');
  const append = (id: string) => store.appendMessage(scope, '1001', makeLine(id, '42', '甲', [`消息${id}`], Date.now()));
  append('1');
  store.flush();
  const writer = new DatabaseSync(store.location);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    writer.exec('BEGIN IMMEDIATE');
    append('2');
    append('3');
    expect(() => store.flush()).toThrow(/locked/);
    expect(warnings).toEqual([2]);
    writer.exec('ROLLBACK');
    expect(append('2')).toBe(false);
    vi.advanceTimersByTime(1_000);
    expect(writer.prepare('SELECT msg_id FROM messages ORDER BY id').all().map(r => r.msg_id)).toEqual(['1', '2', '3']);
    expect(append('3')).toBe(false);
    expect(store.flush()).toBe(0);
  } finally {
    vi.useRealTimers();
    writer.close();
  }
}, 10_000);

it('selects human messages beyond a full page of ignored peer bots for manual and scheduled digests', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqm-digest-page-'));
  dirs.push(dir);
  const store = new ArchiveStore(dir);
  stores.push(store);
  const scope = opaqueId('123', '1001');
  const now = Date.now();
  for (let i = 1; i <= 530; i++) {
    const peer = i <= 500;
    store.appendMessage(scope, '1001', makeLine(String(i), peer ? '42' : '43', peer ? '机器' : '甲',
      [peer ? '机器回复' : `真人${i}`], now + i, peer ? { peerBot: 'peer' } : {}));
  }
  expect(store.undigestedCount(scope)).toBe(30);
  const opts = { batchMessages: 30, intervalMin: 180, maxPerDay: 3 };
  expect(store.pendingBatch(scope, opts)).toBeUndefined();
  finishTail(store, scope, '1001', now + 531);
  const batch = store.pendingBatch(scope, opts)!;
  expect(batch.msgCount).toBe(30);
  expect(batch.text).not.toContain('机器回复');
  expect(batch.text).toContain('真人501');
  expect(batch.text).toContain('真人530');
  expect(store.pendingBatch(scope, { ...opts, force: true })).toEqual(batch);
  store.recordDigest(scope, '1001', batch.lastRowId, batch.fromMs, batch.toMs, batch.msgCount, '聊过了');
  expect(store.undigestedCount(scope)).toBe(0);
});

it('stores unified v2 messages table with strict scope isolation, strips media/URLs, prunes >7d, and isolates search & digests', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqm-archive-'));
  dirs.push(dir);
  const store = new ArchiveStore(dir, 'Asia/Shanghai');
  stores.push(store);

  const scopeA = opaqueId('10000', '961578993');
  const scopeB = opaqueId('10000', '498403015');
  const acctScope = opaqueId('10000', 'account');
  const now = Date.parse('2026-12-15T12:00:00+08:00');

  // Pure media / image / sticker placeholders must be skipped; text+media keeps text only (no [图片]/[表情] residue)
  expect(extractArchiveText(makeLine('m0', 'u1', '毛球', ['[图片]'], now))).toBeUndefined();
  expect(extractArchiveText(makeLine('m0b', 'u1', '毛球', ['[表情]', '[图片]'], now))).toBeUndefined();
  expect(extractArchiveText(makeLine('m0c', 'u1', '毛球', ['看这个 https://secret.test/img.png [图片]'], now)))
    .toBe('看这个 [链接]');

  expect(store.appendMessage(scopeA, '961578993', makeLine('m-img', 'u1', '毛球', ['[图片]'], now))).toBe(false);
  expect(store.appendMessage(scopeA, '961578993', makeLine('m-old', 'u1', '毛球', ['八天前的陈年旧话'], now - 8 * 86_400_000))).toBe(true);
  expect(store.appendMessage(scopeA, '961578993', makeLine('m-1', 'u1', '毛球', ['顺的外号就叫300'], now - 3600_000), { accountScope: acctScope })).toBe(true);
  expect(store.appendMessage(scopeA, '961578993', makeLine('m-2', 'u2', '顺', ['哈哈确实大家叫我300'], now - 3500_000), { accountScope: acctScope })).toBe(true);
  expect(store.appendMessage(scopeA, '961578993', makeLine('m-3', 'u3', '墨韵', ['中午吃牛肉面'], now - 1800_000))).toBe(true);
  expect(store.appendMessage(scopeA, '961578993', makeLine('m-4', 'u1', '毛球', ['下午上线0.6.0'], now - 1200_000))).toBe(true);
  expect(store.appendMessage(scopeA, '961578993', makeLine('m-5', 'u2', '顺', ['300来打卡了'], now - 600_000))).toBe(true);

  // Different group B in the same SQLite database
  expect(store.appendMessage(scopeB, '498403015', makeLine('b-1', 'u9', '家长甲', ['群B的机密讨论300'], now - 1000_000))).toBe(true);

  // Flush write-behind buffer and verify unified v2 schema (no per-group msg_<scope> table bloat)
  expect(store.flush()).toBe(7);
  const raw = new DatabaseSync(store.location, { readOnly: true });
  try {
    expect(raw.prepare('PRAGMA user_version').get()?.user_version).toBe(2);
    const tables = (raw.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(r => r.name);
    expect(tables).toContain('messages');
    expect(tables).not.toContain(`msg_${scopeA}`);
    expect(tables).not.toContain(`msg_${scopeB}`);
  } finally {
    raw.close();
  }

  // Rolling 7-day prune removes 8-day-old row and keeps recent rows
  const pruned = store.pruneExpired(7, now);
  expect(pruned.messages).toBe(1);

  // Search in scopeA finds "300" and NEVER leaks scopeB
  const hit300 = store.searchMessages(scopeA, { query: '300', days: 7, limit: 6 }, now);
  expect(hit300).toContain('顺的外号就叫300');
  expect(hit300).toContain('300来打卡了');
  expect(hit300).not.toContain('群B的机密讨论');
  expect(hit300).not.toContain('八天前');

  const hitSpeaker = store.searchMessages(scopeA, { speaker: '墨韵', days: 7 }, now);
  expect(hitSpeaker).toContain('中午吃牛肉面');
  expect(hitSpeaker).not.toContain('300');

  // Strict scope injection guard
  expect(() => store.searchMessages('abc; DROP TABLE digests;--', { query: 'x' }, now)).toThrow('Invalid archive scope');

  // Auto digest not yet ready at batchMessages=120, but force=true works with >=5 undigested messages
  expect(store.pendingBatch(scopeA, { batchMessages: 120, intervalMin: 180, maxPerDay: 6, nowMs: now })).toBeUndefined();
  finishTail(store, scopeA, '961578993', now);
  const batch = store.pendingBatch(scopeA, { batchMessages: 120, intervalMin: 180, maxPerDay: 6, force: true, nowMs: now });
  expect(batch).toBeDefined();
  expect(batch!.msgCount).toBe(5);
  expect(batch!.people.map(p => p.label)).toEqual(['毛球', '顺', '墨韵']);
  expect(batch!.people[0].id).toBe(opaqueId(scopeA, 'u1'));
  expect(batch!.people[0].accountId).toBe(opaqueId(acctScope, 'u1'));

  store.recordDigest(scopeA, '961578993', batch!.lastRowId, batch!.fromMs, batch!.toMs, batch!.msgCount, '大家聊了顺的外号300和午饭牛肉面。', now);
  expect(store.getDigests(scopeA, 'today', now)).toContain('大家聊了顺的外号300和午饭牛肉面。');
  expect(store.getDigests(scopeB, 'today', now)).not.toContain('牛肉面');
  expect(store.stats(now).groups['961578993']).toMatchObject({ messages: 5, undigested: 0, digests: 1, digestToday: 1 });

  store.clearAll();
  expect(store.stats(now)).toEqual({ totalMessages: 0, totalDigests: 0, groups: {} });
  store.close();
  expect(existsSync(store.location)).toBe(true);
});

it('supports unified FTS5 multi-term search, safe operator quoting, lazy FTS backfill, and prune sync', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqm-fts-'));
  dirs.push(dir);
  const store = new ArchiveStore(dir, 'Asia/Shanghai');
  stores.push(store);

  const scope = opaqueId('10000', '778899');
  const now = Date.parse('2026-12-15T15:00:00+08:00');

  store.appendMessage(scope, '778899', makeLine('f-old', 'u1', '阿明', ['十天前的微尘重连旧记录'], now - 10 * 86_400_000));
  store.appendMessage(scope, '778899', makeLine('f-1', 'u1', '阿明', ['今天上线了微尘的自动重连补丁'], now - 3000_000));
  store.appendMessage(scope, '778899', makeLine('f-2', 'u2', '小雨', ['顺便测了下微尘群友卡代谢功能'], now - 2000_000));
  store.appendMessage(scope, '778899', makeLine('f-3', 'u3', '老周', ['刚才网络抖动触发了一次重连'], now - 1000_000));
  store.flush();

  // Verify unified FTS5 virtual table exists
  const inspect = new DatabaseSync(store.location, { readOnly: true });
  try {
    const names = (inspect.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(r => r.name);
    expect(names).toContain('messages_fts');
    expect(names).not.toContain(`fts_${scope}`);
  } finally {
    inspect.close();
  }

  // Multi-term AND query works in any word order (previously 0 hits with single-substring instr!)
  const multi = store.searchMessages(scope, { query: '重连 微尘', days: 7 }, now);
  expect(multi).toContain('今天上线了微尘的自动重连补丁');
  expect(multi).not.toContain('群友卡代谢');
  expect(multi).not.toContain('刚才网络抖动');

  // FTS5 special operator syntax in user query never crashes
  const safeOp = store.searchMessages(scope, { query: 'NOT OR (微尘) "补丁" -foo:*', days: 7 }, now);
  expect(safeOp).toContain('未在本群查到匹配记录');

  // Prune removes expired rows from BOTH messages and messages_fts
  expect(store.pruneExpired(7, now).messages).toBe(1);
  const afterPrune = store.searchMessages(scope, { query: '十天前 微尘', days: 7 }, now);
  expect(afterPrune).toContain('未在本群查到匹配记录');

  // Drop messages_fts manually, reopen, and verify lazy backfill restores multi-term search!
  store.close();
  const raw = new DatabaseSync(store.location);
  try {
    raw.exec('DROP TABLE IF EXISTS messages_fts');
  } finally {
    raw.close();
  }

  const reopened = new ArchiveStore(dir, 'Asia/Shanghai');
  stores.push(reopened);
  const rebuiltHit = reopened.searchMessages(scope, { query: '微尘 代谢', days: 7 }, now);
  expect(rebuiltHit).toContain('顺便测了下微尘群友卡代谢功能');
  expect(rebuiltHit).not.toContain('自动重连补丁');

  // clearAll empties messages, messages_fts, digests, meta_channels
  reopened.clearAll();
  const checkClean = new DatabaseSync(reopened.location, { readOnly: true });
  try {
    expect(checkClean.prepare('SELECT count(*) AS n FROM messages').get()?.n).toBe(0);
    expect(checkClean.prepare('SELECT count(*) AS n FROM messages_fts').get()?.n).toBe(0);
  } finally {
    checkClean.close();
  }
});

it('losslessly migrates legacy v1 per-group archive tables to v2 unified table with remapped digest watermarks and tracks globalDigestsToday', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqm-v1-mig-'));
  dirs.push(dir);
  const scopeA = opaqueId('10000', '111111');
  const scopeB = opaqueId('10000', '222222');
  const now = Date.parse('2026-12-16T14:00:00+08:00');
  const dbPath = join(dir, 'qqmote', 'archive.sqlite');

  // 构造真实 v1 遗留分表数据库（两群各自 id=1,2 且带 last_digest_id 水位）
  mkdirSync(join(dir, 'qqmote'), { recursive: true });
  const v1 = new DatabaseSync(dbPath);
  v1.exec(`
    CREATE TABLE meta_channels(
      scope TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      last_digest_id INTEGER NOT NULL DEFAULT 0,
      last_digest_at INTEGER NOT NULL DEFAULT 0,
      digest_day TEXT NOT NULL DEFAULT '',
      digest_today INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE digests(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope TEXT NOT NULL,
      group_id TEXT NOT NULL,
      day TEXT NOT NULL,
      from_ms INTEGER NOT NULL,
      to_ms INTEGER NOT NULL,
      msg_count INTEGER NOT NULL,
      summary TEXT NOT NULL,
      created_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE msg_${scopeA}(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      msg_id TEXT NOT NULL UNIQUE,
      at_ms INTEGER NOT NULL,
      sender_id TEXT NOT NULL,
      account_id TEXT NOT NULL DEFAULT '',
      sender_label TEXT NOT NULL,
      reply_to TEXT,
      text TEXT NOT NULL,
      flags INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE msg_${scopeB}(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      msg_id TEXT NOT NULL UNIQUE,
      at_ms INTEGER NOT NULL,
      sender_id TEXT NOT NULL,
      account_id TEXT NOT NULL DEFAULT '',
      sender_label TEXT NOT NULL,
      reply_to TEXT,
      text TEXT NOT NULL,
      flags INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE VIRTUAL TABLE fts_${scopeA} USING fts5(tokens, tokenize='unicode61 remove_diacritics 2');
    INSERT INTO meta_channels VALUES ('${scopeA}', '111111', 1, ${now - 3600_000}, '2026-12-16', 2);
    INSERT INTO meta_channels VALUES ('${scopeB}', '222222', 1, ${now - 3600_000}, '2026-12-16', 3);
    INSERT INTO msg_${scopeA}(id, msg_id, at_ms, sender_id, sender_label, text, flags) VALUES
      (1, 'a1', ${now - 4000_000}, 's1', '甲', '群A已经消化过的历史微尘消息', 0),
      (2, 'a2', ${now - 1000_000}, 's2', '乙', '群A尚未消化的最新微尘话题', 0);
    INSERT INTO msg_${scopeB}(id, msg_id, at_ms, sender_id, sender_label, text, flags) VALUES
      (1, 'b1', ${now - 3000_000}, 's3', '丙', '群B已经消化过的历史话题', 0),
      (2, 'b2', ${now - 900_000}, 's4', '丁', '群B待消化重连日志', 0);
    PRAGMA application_id = 0x51514d41;
    PRAGMA user_version = 1;
  `);
  v1.close();

  const migrated = new ArchiveStore(dir, 'Asia/Shanghai');
  stores.push(migrated);

  // 打开并触发 v1 -> v2 无损迁移
  const st = migrated.stats(now);
  expect(st.totalMessages).toBe(4);
  expect(st.groups['111111']).toMatchObject({ messages: 2, undigested: 1, digestToday: 2 });
  expect(st.groups['222222']).toMatchObject({ messages: 2, undigested: 1, digestToday: 3 });
  expect(migrated.globalDigestsToday(now)).toBe(5);
  expect(migrated.globalDigestsToday(now + 86_400_000)).toBe(0);

  // 确认旧分表已清空、新表跨群检索严格隔离
  const check = new DatabaseSync(dbPath, { readOnly: true });
  try {
    expect(check.prepare('PRAGMA user_version').get()?.user_version).toBe(2);
    const tables = (check.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(r => r.name);
    expect(tables).not.toContain(`msg_${scopeA}`);
    expect(tables).not.toContain(`msg_${scopeB}`);
    expect(tables).not.toContain(`fts_${scopeA}`);
  } finally {
    check.close();
  }
  const hitA = migrated.searchMessages(scopeA, { query: '微尘 话题', days: 7 }, now);
  expect(hitA).toContain('群A尚未消化的最新微尘话题');
  expect(hitA).not.toContain('群B');
});

it('strips sticker/image placeholders while preserving human text, unlocks >150 batches under 8000-char budget, enforces 20m auto cooldown + >=30 fallback, and exempts manual digests from daily quota', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqm-digest-opt-'));
  dirs.push(dir);
  const store = new ArchiveStore(dir, 'Asia/Shanghai');
  stores.push(store);
  const scope = opaqueId('10000', '498403015');
  const t0 = Date.parse('2026-12-17T00:01:00+08:00');

  expect(DIGEST_DEFAULTS.maxGlobalPerDay).toBe(24);

  // 1) 媒体净化：纯图片（即使带引用）、[图片][自定义表情名] 一律跳过；夹带文字只留人话；正常方括号公告绝不误删
  expect(extractArchiveText(makeLine('s1', 'u1', '甲', ['[图片]'], t0, { reply: 'r1' }))).toBeUndefined();
  expect(extractArchiveText(makeLine('s2', 'u1', '甲', ['[图片]', '[玉玉]'], t0))).toBeUndefined();
  expect(extractArchiveText(makeLine('s3', 'u1', '甲', ['[图片][小红书见]'], t0))).toBeUndefined();
  expect(extractArchiveText(makeLine('s4', 'u1', '甲', ['[图片]', '[好耶]', '哈哈真好玩'], t0))).toBe('哈哈真好玩');
  expect(extractArchiveText(makeLine('s5', 'u1', '甲', ['[图片]', '这游戏真上头'], t0, {
    media: [{ part: 0, ordinal: 1, type: 'image', url: 'https://gchat.qpic.cn/x' }],
  }))).toBe('这游戏真上头');
  expect(extractArchiveText(makeLine('s6', 'u1', '甲', ['[官方公告] 明天八点维护'], t0))).toBe('[官方公告] 明天八点维护');

  // 2) 解除 150 条死锁：塞入 210 条短消息（带日期星期头 MM-DD(周X) HH:MM），单批吃满全部 210 条且总字数 <= 8000；
  //    同时校验 numeric QQ ID 写入管理面 people[].externalId 但绝不泄漏进给模型看的 batch.text！
  for (let i = 1; i <= 210; i++) {
    store.appendMessage(scope, '498403015', makeLine(`b-${i}`, String(100000 + (i % 5)), `群友${(i % 5) + 1}`, [`短聊${i}`], t0 + i * 1000));
  }
  finishTail(store, scope, '498403015', t0 + 300_000);
  const bigBatch = store.pendingBatch(scope, { batchMessages: 200, intervalMin: 180, maxPerDay: 6, nowMs: t0 + 300_000 });
  expect(bigBatch).toBeDefined();
  expect(bigBatch!.msgCount).toBe(210);
  expect(bigBatch!.text.length).toBeLessThanOrEqual(8000);
  expect(bigBatch!.text).toMatch(/^12-17\(四\) 00:01 p1\(群友2\): /);
  expect(bigBatch!.people.some(p => p.externalId === '100001')).toBe(true);
  expect(bigBatch!.text).not.toContain('100001');

  // 3) 手动消化（countQuota=false）不扣当天自动配额，且游标严格推进无重复
  store.recordDigest(scope, '498403015', bigBatch!.lastRowId, bigBatch!.fromMs, bigBatch!.toMs, bigBatch!.msgCount, '手动消化第一批。', t0 + 300_000, false);
  expect(store.stats(t0 + 300_000).groups['498403015']).toMatchObject({ undigested: 0, digests: 1, digestToday: 0 });
  expect(store.globalDigestsToday(t0 + 300_000)).toBe(0);

  // 4) 20 分钟自动消化冷却：立即再塞 210 条，5 分钟后自动消化必须被冷却拦截；21 分钟后正常放行；但手动 force 随时可用
  for (let i = 211; i <= 420; i++) {
    store.appendMessage(scope, '498403015', makeLine(`b-${i}`, '100001', '群友1', [`第二批${i}`], t0 + 301_000 + i * 100));
  }
  finishTail(store, scope, '498403015', t0 + 400_000);
  expect(store.pendingBatch(scope, { batchMessages: 200, intervalMin: 180, maxPerDay: 6, nowMs: t0 + 300_000 + 5 * 60_000 }))
    .toBeUndefined();
  const forceBatch = store.pendingBatch(scope, { batchMessages: 200, intervalMin: 180, maxPerDay: 6, force: true, nowMs: t0 + 300_000 + 5 * 60_000 });
  expect(forceBatch).toBeDefined();
  expect(forceBatch!.text).not.toContain('短聊210');
  expect(forceBatch!.text).toContain('第二批211');

  const afterCd = store.pendingBatch(scope, {
    batchMessages: 200, intervalMin: 180, maxPerDay: 6, nowMs: t0 + 300_000 + AUTO_DIGEST_COOLDOWN_MS + 1000,
  });
  expect(afterCd).toBeDefined();
  expect(afterCd!.msgCount).toBe(210);
  store.recordDigest(scope, '498403015', afterCd!.lastRowId, afterCd!.fromMs, afterCd!.toMs, afterCd!.msgCount, '自动消化第二批。', t0 + 300_000 + AUTO_DIGEST_COOLDOWN_MS + 1000, true);
  expect(store.stats(t0 + 300_000 + AUTO_DIGEST_COOLDOWN_MS + 1000).groups['498403015'].digestToday).toBe(1);

  // 5) 定时兜底门槛提升至 >=30 条：间隔超 180 分钟但仅 20 条时不触发，补到 30 条后触发
  const tLate = t0 + 300_000 + AUTO_DIGEST_COOLDOWN_MS + 190 * 60_000;
  for (let i = 1; i <= 20; i++) {
    store.appendMessage(scope, '498403015', makeLine(`low-${i}`, 'u2', '群友2', [`凌晨零散消息${i}`], tLate - 60_000 + i * 100));
  }
  expect(store.pendingBatch(scope, { batchMessages: 200, intervalMin: 180, maxPerDay: 6, nowMs: tLate })).toBeUndefined();
  for (let i = 21; i <= 30; i++) {
    store.appendMessage(scope, '498403015', makeLine(`low-${i}`, 'u2', '群友2', [`凌晨零散消息${i}`], tLate - 60_000 + i * 100));
  }
  finishTail(store, scope, '498403015', tLate);
  const fallbackBatch = store.pendingBatch(scope, { batchMessages: 200, intervalMin: 180, maxPerDay: 6, nowMs: tLate });
  expect(fallbackBatch).toBeDefined();
  expect(fallbackBatch!.msgCount).toBe(30);
});

it('keeps newest digests first for today and performs stratified multi-day sampling for 7d with explicit omission notice', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqm-summary-strat-'));
  dirs.push(dir);
  const store = new ArchiveStore(dir, 'Asia/Shanghai');
  stores.push(store);
  const scope = opaqueId('10000', '498403015');
  const now = Date.parse('2026-12-17T22:30:00+08:00');
  const filler = '这是一段充实的群聊阶段摘要内容用来测试高活跃群在单日与七天范围内的预算分配与防断层效果'.repeat(4); // ~180 chars

  // Ensure channel row exists
  store.appendMessage(scope, '498403015', makeLine('init-1', '10001', '甲', ['初始化'], now - 4 * 86_400_000));
  let cursor = 1;

  // 4 days ago (12-13): 2 digests
  for (let i = 1; i <= 2; i++) {
    const t = Date.parse(`2026-12-13T${String(10 + i).padStart(2, '0')}:00:00+08:00`);
    store.recordDigest(scope, '498403015', ++cursor, t, t + 1800_000, 40, `D13第${i}段 ${filler}`, t + 1800_000, false);
  }
  // 2 days ago (12-15): 2 digests
  for (let i = 1; i <= 2; i++) {
    const t = Date.parse(`2026-12-15T${String(12 + i).padStart(2, '0')}:00:00+08:00`);
    store.recordDigest(scope, '498403015', ++cursor, t, t + 1800_000, 50, `D15第${i}段 ${filler}`, t + 1800_000, false);
  }
  // Yesterday (12-16): 5 digests
  for (let i = 1; i <= 5; i++) {
    const t = Date.parse(`2026-12-16T${String(10 + i * 2).padStart(2, '0')}:00:00+08:00`);
    store.recordDigest(scope, '498403015', ++cursor, t, t + 1800_000, 60, `D16第${i}段 ${filler}`, t + 1800_000, false);
  }
  // Today (12-17): 15 digests (06:00 -> 20:00)
  for (let i = 1; i <= 15; i++) {
    const t = Date.parse(`2026-12-17T${String(5 + i).padStart(2, '0')}:00:00+08:00`);
    store.recordDigest(scope, '498403015', ++cursor, t, t + 1800_000, 70, `D17第${i}段 ${filler}`, t + 1800_000, false);
  }

  // 1) today: MUST keep newest segments (D17第15段, D17第14段...) instead of oldest morning-only cutoff, in chronological order!
  const todayOut = store.getDigests(scope, 'today', now);
  expect(todayOut).toContain('D17第15段');
  expect(todayOut).toContain('D17第14段');
  expect(todayOut.indexOf('D17第14段')).toBeLessThan(todayOut.indexOf('D17第15段'));
  expect(todayOut).toContain('今天共 15 段摘要');
  expect(todayOut).toContain('较早另有');

  // 2) 7d: MUST keep today's newest segments (no 1-day gap!) AND cover earlier days (12-16, 12-15, 12-13) chronologically!
  const weekOut = store.getDigests(scope, '7d', now);
  expect(weekOut).toContain('D17第15段');
  expect(weekOut).toContain('D17第14段');
  expect(weekOut).toContain('D16第5段');
  expect(weekOut).toContain('D15第2段');
  expect(weekOut).toContain('D13第2段');
  expect(weekOut.indexOf('D13第2段')).toBeLessThan(weekOut.indexOf('D15第2段'));
  expect(weekOut.indexOf('D15第2段')).toBeLessThan(weekOut.indexOf('D16第5段'));
  expect(weekOut.indexOf('D16第5段')).toBeLessThan(weekOut.indexOf('D17第15段'));
  expect(weekOut).toContain('近 7 天共 24 段摘要');

  // 3) recentDigestsForSync exports opaque scopes only (no raw groupId) ordered newest-first
  const synced = store.recentDigestsForSync(5, 20, now);
  expect(synced).toHaveLength(5);
  expect(synced[0].summary).toContain('D17第15段');
  expect(synced[0].scope).toBe(scope);
  expect(JSON.stringify(synced)).not.toContain('498403015');
});

it('recalling a repetition head cleans memory & repeat_state so subsequent repeats never deadlock flush() or stats() with FOREIGN KEY errors', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqm-repeat-fk-'));
  dirs.push(dir);
  const scope = opaqueId('10000', '961578993');
  const now = Date.now();
  const store = new ArchiveStore(dir, 'Asia/Shanghai');
  stores.push(store);

  // Case 1: head flushed to SQLite, then recalled while a second identical message arrives
  store.appendMessage(scope, '961578993', makeLine('r-1', 'u1', '甲', ['早安喵'], now));
  store.flush();
  store.appendMessage(scope, '961578993', makeLine('r-2', 'u2', '乙', ['早安喵'], now + 1000));
  expect(store.deleteMessage(scope, 'r-1')).toBe(true);
  store.appendMessage(scope, '961578993', makeLine('r-3', 'u3', '丙', ['早安喵'], now + 2000));
  expect(() => store.flush()).not.toThrow();
  expect(() => store.stats(now)).not.toThrow();
  expect(() => store.pendingBatch(scope, { ...DIGEST_DEFAULTS, force: true, nowMs: now + 3000 })).not.toThrow();

  // Case 2: head recalled while still in pendingWrites
  store.appendMessage(scope, '961578993', makeLine('p-1', 'u1', '甲', ['测试复读'], now + 4000));
  store.appendMessage(scope, '961578993', makeLine('p-2', 'u2', '乙', ['测试复读'], now + 5000));
  expect(store.deleteMessage(scope, 'p-1')).toBe(true);
  store.appendMessage(scope, '961578993', makeLine('p-3', 'u3', '丙', ['测试复读'], now + 6000));
  expect(() => store.flush()).not.toThrow();

  // Case 3: stale persisted repeat_state pointing to a deleted head across reopen
  const raw = new DatabaseSync(store.location);
  const staleTail = JSON.stringify([{
    key: 'c1e9f87c1718b2d5a0c4e1cf1d3f2b22f4d14a4b3f74d3f2b93e0e251e9a4e10',
    head: 'ghost-head-missing',
    count: 3,
    from: now,
    to: now + 1000,
    status: 'merged',
    gap: false,
  }]);
  raw.prepare('INSERT OR REPLACE INTO repeat_state(scope, tail) VALUES(?, ?)').run(scope, staleTail);
  raw.close();
  store.close();
  stores.pop();

  const reopened = new ArchiveStore(dir, 'Asia/Shanghai');
  stores.push(reopened);
  reopened.appendMessage(scope, '961578993', makeLine('after-ghost', 'u4', '丁', ['普通消息'], now + 7000));
  expect(() => reopened.flush()).not.toThrow();
  expect(reopened.stats(now + 7000).totalMessages).toBeGreaterThanOrEqual(3);
});

it('orders FTS5 matches newest-first, scans past 400 rows in fallback mode, and reports coverage when query & speaker are omitted', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqm-search-fix-'));
  dirs.push(dir);
  const store = new ArchiveStore(dir, 'Asia/Shanghai');
  stores.push(store);
  const scope = opaqueId('10000', '498403015');
  const now = Date.parse('2026-12-27T14:00:00+08:00');

  // 1) Older short messages containing "大肥鱼" (high BM25) vs newer longer messages
  for (let i = 0; i < 10; i++) {
    store.appendMessage(scope, '498403015', makeLine(`old-dfy-${i}`, 'u1', '甲', ['大肥鱼'], now - (50 - i) * 3600_000));
  }
  const latestLong = '我今天下午刚在群里认真讨论完大肥鱼模型路由切换以及长上下文缓存策略，结果大家都觉得这个方案确实很稳也很省额度';
  store.appendMessage(scope, '498403015', makeLine('new-dfy-1', 'u2', '乙', [latestLong], now - 10 * 60_000));

  // 2) Single-char / emoji hit buried behind >500 newer filler messages (previously missed by LIMIT 400)
  store.appendMessage(scope, '498403015', makeLine('buried-dog', 'u3', '丙', ['我现在就是大肥鱼的狗🐶'], now - 20 * 3600_000));
  for (let i = 0; i < 520; i++) {
    store.appendMessage(scope, '498403015', makeLine(`fill-${i}`, 'u4', '丁', [`普通水群消息编号${i}`], now - (520 - i) * 1000));
  }
  store.flush();

  const ftsHit = store.searchMessages(scope, { query: '大肥鱼', days: 7, limit: 8 }, now);
  expect(ftsHit).toContain('认真讨论完大肥鱼模型路由切换');

  const dogHit = store.searchMessages(scope, { query: '狗', days: 7, limit: 6 }, now);
  expect(dogHit).toContain('我现在就是大肥鱼的狗🐶');

  const emojiHit = store.searchMessages(scope, { query: '🐶', days: 7, limit: 6 }, now);
  expect(emojiHit).toContain('我现在就是大肥鱼的狗🐶');

  const coverage = store.searchMessages(scope, { days: 7 }, now);
  expect(coverage).toContain('归档范围');
  expect(coverage).toContain('共 532 条文字记录');
  expect(coverage).toContain('最早：');
  expect(coverage).toContain('最新：');
});
