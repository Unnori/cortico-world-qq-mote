import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { afterEach, expect, it } from 'vitest';
import { estimateTokens } from 'cortico/core/util.ts';
import { ArchiveStore } from '../src/archive.ts';
import { candidates } from '../src/media.ts';
import { normalize, type Line } from '../src/normalize.ts';
import { opaqueId, SceneBuffer } from '../src/scene.ts';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const scope = opaqueId('1', '101');
const now = Date.parse('2026-12-18T22:00:00Z');
const batch = { batchMessages: 1, intervalMin: 20, maxPerDay: 2, nowMs: now + 7200000 };
const dirs: string[] = [];
const stores: ArchiveStore[] = [];

function open(dir = mkdtempSync(join(tmpdir(), 'mote-repeat-'))) {
  if (!dirs.includes(dir)) dirs.push(dir);
  const store = new ArchiveStore(dir, 'UTC');
  stores.push(store);
  return store;
}

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function msg(i: number, text = '回声面包', patch: Partial<Line> = {}): Line {
  return {
    id: String(i), sender: String(10000 + i), label: `群友${i}`, parts: [text],
    called: false, mention: false, intact: true, atMs: now + i * 1000, ...patch,
  };
}

it('folds across flushes and restarts, retaining interruptions, deduplication and an anonymous search hit', () => {
  let store = open();
  const add = (row: Line) => store.appendMessage(scope, '101', row, { accountScope: 'account' });
  add(msg(1));
  add(msg(2));
  add(msg(3, '午饭呢'));
  expect(store.pendingBatch(scope, batch)).toBeUndefined();
  store.close();
  store = open(dirs[0]);
  expect(add(msg(2))).toBe(false);
  store.appendMessage(scope, '101', msg(90, '历史补录', { atMs: now - 1000 }), { backfill: true });
  add(msg(4, undefined, { atMs: now + 3600000 }));
  add(msg(5, '晚饭呢', { atMs: now + 3700000 }));
  add(msg(6, undefined, { atMs: now + 7200000 }));
  const page = store.pendingBatch(scope, batch)!;
  expect(page.repeatLines).toEqual([0]);
  expect(page.msgCount).toBe(4);
  expect(page.text).toContain('22:00–12-19 00:00 [群体复读×4]: 回声面包');
  expect(page.text).toMatch(/午饭呢[\s\S]+历史补录[\s\S]+晚饭呢/);
  expect(page.people.map(p => p.label)).toEqual(['群友3', '群友90', '群友5']);
  const lookup = (speaker?: string) => store.searchMessages(scope, { query: '回声面包', speaker }, batch.nowMs);
  expect(lookup()).toContain('[群体复读×4]: 回声面包');
  expect(lookup('群友1')).not.toContain('回声面包');
  const db = new DatabaseSync(store.location, { readOnly: true });
  try {
    expect(db.prepare('SELECT sender_id, account_id, sender_label FROM messages WHERE text=?').all('回声面包'))
      .toEqual([{ sender_id: '', account_id: '', sender_label: '' }]);
    expect(db.prepare('SELECT count(*) n FROM messages_fts').get()?.n).toBe(4);
    expect(db.prepare('SELECT count(*) n FROM meta_senders').get()?.n).toBe(3);
    expect(db.prepare('SELECT tail FROM repeat_state').get()?.tail).not.toContain('firstSender');
  } finally { db.close(); }
  store.close();
  store = open(dirs[0]);
  const replay = msg(2);
  expect(add(replay)).toBe(false);
  expect(replay.repeat).toMatchObject({ head: '1', status: 'merged', count: 4 });
  add(msg(7, undefined, { atMs: batch.nowMs + 1 }));
  store.recordDigest(scope, '101', page.lastRowId, page.fromMs, page.toMs, page.msgCount, '聊了吃饭', batch.nowMs);
  expect(lookup()).toContain('群体复读×5');
  expect(store.undigestedCount(scope)).toBe(0);
  add(msg(8, '[图片]'));
  store.close();
  store = open(dirs[0]);
  add(msg(9, '[表情]'));
  add(msg(10));
  expect(lookup()).toContain('共 2 条');
  expect(store.undigestedCount(scope)).toBe(1);
  const quote = msg(11, '你说的是这句吗', { reply: '4', atMs: batch.nowMs + 2000 });
  add(quote);
  const view = new SceneBuffer('UTC').snapshot(quote, 'reply', 't', scope, quote.atMs, [])!;
  expect(view.text).toContain('[群体复读×5]');
  expect(view.text).toContain('[引用m1]');
  expect(view.scene.people).toHaveLength(1);
});

it('compares complete original text before redaction or clipping and does not fold wake follow-ups', () => {
  const store = open();
  const body = '正文'.repeat(500);
  for (const [i, suffix] of ['甲', '乙', '甲', '甲', '甲'].entries()) {
    const line = normalize({
      post_type: 'message', message_type: 'group', group_id: 101, user_id: i + 10,
      message_id: i + 1, time: now / 1000, message: [{ type: 'text', data: { text: body + suffix } }],
    }, '101', '1')!;
    store.appendMessage(scope, '101', line, { followUp: i === 3 });
    if (i < 4) expect(line.repeat?.status).not.toBe('merged');
    else expect(line.repeat).toMatchObject({ status: 'merged', count: 3 });
  }
  expect(store.stats().totalMessages).toBe(3);
});

it('holds the uncertain tail behind a digest cursor and releases ordinary speech when interrupted', () => {
  const store = open();
  for (const row of [msg(1, '引子'), msg(2), msg(3), msg(4, '插话')]) store.appendMessage(scope, '101', row);
  const first = store.pendingBatch(scope, batch)!;
  expect(first.msgCount).toBe(1);
  expect(first.text).toContain('引子');
  store.appendMessage(scope, '101', msg(5, '另一句', { called: true }));
  store.recordDigest(scope, '101', first.lastRowId, first.fromMs, first.toMs, 1, '引子', now);
  store.appendMessage(scope, '101', msg(6, '收尾', { mention: true }));
  const next = store.pendingBatch(scope, batch)!;
  expect(next.msgCount).toBe(5);
  expect(next.text.match(/回声面包/g)).toHaveLength(2);
  expect(next.text).toContain('插话');
  expect(next.repeatLines).toBeUndefined();
});

it('rolls back and retries the entire fold including links and FTS after a failed transaction', () => {
  const store = open();
  for (const i of [1, 2]) store.appendMessage(scope, '101', msg(i));
  store.flush();
  const db = new DatabaseSync(store.location);
  try {
    db.exec(`CREATE TRIGGER fail BEFORE INSERT ON repeat_summary BEGIN SELECT RAISE(ABORT,'retry'); END;`);
    store.appendMessage(scope, '101', msg(3));
    expect(() => store.flush()).toThrow('retry');
    expect(db.prepare('SELECT count(*) n FROM messages_fts').get()?.n).toBe(2);
    expect(db.prepare("SELECT count(*) n FROM messages WHERE sender_id<>''").get()?.n).toBe(2);
    db.exec('DROP TRIGGER fail');
    store.appendMessage(scope, '101', msg(4));
    store.flush();
    expect(db.prepare('SELECT n FROM repeat_summary').get()?.n).toBe(4);
    expect(db.prepare('SELECT count(*) n FROM messages_fts').get()?.n).toBe(1);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally { db.close(); }
});

it('isolates groups, expires by first message and starts over after a clear', () => {
  const store = open();
  const other = opaqueId('1', '202');
  for (const i of [1, 2, 3]) store.appendMessage(scope, '101', msg(i));
  store.appendMessage(other, '202', msg(1));
  store.appendMessage(other, '202', msg(2));
  expect(store.stats().groups['202'].messages).toBe(2);
  expect(store.stats().groups['101'].messages).toBe(1);
  store.pruneExpired(1, now + 86400000 + 1500);
  store.appendMessage(scope, '101', msg(4));
  expect(store.searchMessages(scope, {}, batch.nowMs)).toContain('群友4');
  store.clearAll();
  for (const i of [1, 2]) store.appendMessage(scope, '101', msg(i));
  expect(store.stats().totalMessages).toBe(2);
});

it('uses the first qualifying sequence, lets two equal interruptions seed the next run, and protects non-text and wakes', () => {
  const buffer = new SceneBuffer('UTC');
  const text = ['A', 'B', 'A', 'B', 'A', 'B', 'B', 'B', 'A'];
  const rows = text.map((x, i) => msg(i, x));
  for (const row of rows) buffer.trackWithoutArchive(row);
  const view = buffer.snapshot(msg(10, '叫你', { called: true }), 'name', 'turn', scope, now + 10000, rows)!;
  expect(view.text.match(/群体复读×3/g)).toHaveLength(2);
  expect(view.rows.map(r => r.parts[0])).toEqual(['A', 'B', 'B', 'B', 'A', '叫你']);
  for (const patch of [{ called: true }, { mention: true }, { reply: '9' }, { bot: true }, { peerBot: 'x' },
    { ignored: true }, { shared: true }, { intact: false }, { parts: [{ at: '42' }] }]) {
    const seq = [msg(11), msg(12), msg(13, undefined, patch)];
    const isolated = new SceneBuffer('UTC');
    for (const row of seq) isolated.trackWithoutArchive(row);
    expect(seq.some(row => row.repeat?.status === 'merged')).toBe(false);
  }
  const solo = new SceneBuffer('UTC');
  const same = Array.from({ length: 40 }, (_, i) => msg(i, '重复', { sender: '1' }));
  for (const row of same) solo.trackWithoutArchive(row);
  expect(same[0].repeat?.status).toBe('pending');
  for (const row of [msg(51, '重复！'), msg(52, '重复。')]) solo.trackWithoutArchive(row);
  expect(same[0].repeat?.status).toBe('released');
});

it('renders one anonymous line with intact quote and media positions and fewer input tokens', () => {
  const buffer = new SceneBuffer('UTC', { maxTokens: 12000 });
  const text = '今天天气好，大家一起去河边看星星。'.repeat(6);
  const rows = Array.from({ length: 15 }, (_, i) => msg(i, text));
  rows.splice(3, 0, msg(90, '[图片]', {
    intact: false, media: [{ type: 'image', url: 'https://example.org/a.jpg', part: 0 }],
  }));
  const trigger = msg(100, '怎么回事', { reply: '12' });
  const snapshot = () => buffer.snapshot(trigger, 'reply', 't', scope, now + 100000, rows)!;
  const before = snapshot();
  for (const row of rows) buffer.trackWithoutArchive(row);
  const view = buffer.snapshot(trigger, 'reply', 't', scope, now + 100000, rows, {
    sinceId: '2', seedPeople: ['10000'], seedLabels: new Map([['10000', '过期昵称']]),
  })!;
  expect(view.incrementalUsed).toBe(false);
  expect(view.scene.lines).toHaveLength(3);
  expect(view.scene.lines[0]).toMatchObject({ sender: '', provenance: 'repeat', repeatCount: 15 });
  expect(view.scene.lines[2]).toMatchObject({ replyTo: 'm1', provenance: 'direct' });
  expect(view.scene.people.map(p => p.externalId)).toEqual(['10100', '10090']);
  expect(candidates(view.rows).map(m => m.ref)).toEqual(['m2#1']);
  expect(view.text).not.toContain('过期昵称');
  expect(estimateTokens(view.text)).toBeLessThan(estimateTokens(before.text) / 3);
  const late = buffer.snapshot(trigger, 'reply', 't', scope, now + 100000, rows.slice(-4))!;
  expect(late.text).toContain('[群体复读×15]');
  expect(late.text).toContain('[引用m1]');
});
