import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ArchiveStore } from '../src/archive.ts';
import { groupBurstConfig } from '../src/burst.ts';
import { GroupTurns, type GroupRequest } from '../src/group-turns.ts';
import { attachments, candidates, deliveredMediaIds } from '../src/media.ts';
import { type Line } from '../src/normalize.ts';
import { groupReason, localQuote, recoverQuote } from '../src/quotes.ts';
import { opaqueId, SceneBuffer, withHistory } from '../src/scene.ts';

const tick = (ms: number) => vi.advanceTimersByTime(ms);
const scope = opaqueId('99', '101');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance'] });
});
afterEach(() => { vi.useRealTimers(); });

function row(id: number, text: string, extra: Partial<Line> = {}): Line {
  return { id: String(id), atMs: Date.now(), parts: [text], sender: '10', label: '甲',
    mention: false, called: false, intact: true, ...extra };
}
function picture(id: number, extra: Partial<Line> = {}) {
  return row(id, '[图片]', { intact: false,
    media: [{ url: `https://gchat.qpic.cn/${id}`, type: 'image', part: 0 }], ...extra });
}
function setup(supported = true, cfg = groupBurstConfig()) {
  const buffer = new SceneBuffer('UTC');
  const pending: GroupRequest[] = [];
  const turns = new GroupTurns(cfg, supported, () => pending.splice(0));
  function call(id = 1, text = '@你', extra: Partial<Line> = {}) {
    const r = row(id, text, { mention: true, ...extra });
    expect(buffer.accept(r, Date.now())).toBe(true);
    turns.start(buffer, r, 'mention', r.id, '猫猫', r.reply ? buffer.find(r.reply) : undefined, req => pending.push(req));
  }
  function arrive(r: Line, media = true) {
    if (!buffer.accept(r, Date.now()) || !turns.accepts(r, media)) return false;
    turns.add(buffer, r, r.id);
    return true;
  }
  function begin() {
    const req = pending.shift()!;
    expect(req).toBeDefined();
    expect(turns.freeze(req, buffer)).toBe(true);
    const view = buffer.snapshot(req.line, req.reason, 'w1', scope, Date.now(), req.history)!;
    return { req, view, refs: candidates(view.rows).map(m => m.ref) };
  }
  return { buffer, pending, turns, call, arrive, begin };
}

it('keeps only the caller’s picture after a bare call, even across more than three interjections', () => {
  const h = setup();
  h.call();
  tick(4000);
  expect(h.arrive(picture(2))).toBe(true);
  for (let i = 3; i <= 20; i++) expect(h.arrive(picture(i, { sender: '20' }))).toBe(false);
  tick(2000);
  expect(h.pending).toHaveLength(0);
  h.arrive(row(21, '这一行报错'));
  tick(800);
  const { req, view, refs } = h.begin();
  expect(req.line.id).toBe('21');
  expect(refs).toEqual(['m2#1']);
  expect(view.rows[1].id).toBe('2');
  expect(view.text).toContain('这一行报错');
  h.turns.finish(req, true, new Set(['2']));
  expect(h.arrive(row(22, '怎么修'))).toBe(true);
  tick(800);
  const more = h.begin();
  expect(more.req.reason).toBe('followup');
  expect(more.refs).toEqual(['m2#1']);
  expect(h.arrive(row(23, '还有什么办法？'))).toBe(false);
});

it('freezes a queued request only once, accepting the caller but not intervening group messages', () => {
  const h = setup();
  h.call();
  tick(4999);
  expect(h.pending).toHaveLength(0);
  tick(1);
  expect(h.pending).toHaveLength(1);
  const time = h.pending[0].receivedAtMs;
  h.arrive(row(2, '不应混入', { sender: '20' }));
  expect(h.arrive(row(3, '我刚吃完饭'))).toBe(true);
  expect(h.arrive(picture(4))).toBe(true);
  expect(h.arrive(picture(4))).toBe(false);
  tick(1300);
  expect(h.arrive(row(5, '这是截图说明'))).toBe(true);
  const { req, view, refs } = h.begin();
  expect(req.receivedAtMs).toBe(time);
  expect(view.rows.map(r => r.id)).toEqual(['1', '3', '4', '5']);
  expect(refs).toEqual(['m3#1']);
  expect(h.pending).toHaveLength(0);
});

it('honors 29.999s even when the first answer ends at 35s; 30s itself is excluded', () => {
  const h = setup();
  h.call();
  tick(5000);
  const first = h.begin();
  tick(24999);
  expect(h.arrive(picture(2))).toBe(true);
  tick(1);
  expect(h.arrive(row(3, '为什么？'))).toBe(false);
  tick(5000);
  expect(h.pending).toHaveLength(0);
  h.turns.finish(first.req, true);
  tick(1);
  expect(h.begin().refs).toEqual(['m2#1']);
});

it('collects an in-flight supplement once, enforces speaker and target boundaries, and never re-arms', () => {
  const h = setup();
  h.call();
  tick(5000);
  const first = h.begin();
  for (const r of [row(2, '哈哈'), row(3, '谢谢'), row(4, '换了系统还是不行')]) expect(h.arrive(r)).toBe(true);
  for (const r of [row(5, '帮我看看', { reply: '22' }),
    row(6, '怎么修', { ignored: true }), picture(7, { shared: true }), picture(8, { sender: '30' }),
    picture(9, { media: [{ type: 'image', part: 0, url: 'https://gchat.qpic.cn/9', emojiId: '100' }] })]) {
    expect(h.arrive(r)).toBe(false);
  }
  expect(h.arrive(picture(10), false)).toBe(false);
  tick(3000);
  expect(h.arrive(picture(11))).toBe(true);
  tick(2000);
  expect(h.arrive(row(12, '这里出错了'))).toBe(true);
  tick(4000);
  expect(h.pending).toHaveLength(0);
  h.turns.finish(first.req, true);
  tick(1);
  const second = h.begin();
  expect(second.req.line.id).toBe('12');
  expect(second.refs).toHaveLength(1);
  expect(second.view.rows.at(-2)?.id).toBe('11');
  h.turns.finish(second.req, true);
  expect(h.arrive(picture(13))).toBe(false);
});

it('closes followup on failure, cancellation, explicit new wakes, or missing capability', () => {
  for (const which of ['failure', 'cancel', 'replace', 'legacy', 'off', 'normal']) {
    const h = setup(which !== 'legacy', groupBurstConfig(which === 'off' ? { bareMs: 0 } : {}));
    h.call(1, which === 'normal' ? '@你 怎么修' : '@你');
    tick(which === 'off' ? 0 : which === 'normal' ? 800 : 5000);
    const first = h.begin();
    expect(h.arrive(row(2, '帮我看看'))).toBe(!['legacy', 'off', 'normal'].includes(which));
    h.turns.finish(first.req, which !== 'failure');
    if (which === 'cancel') h.turns.cancel();
    if (which === 'replace') {
      tick(800);
      expect(h.pending[0]?.reason).toBe('followup');
      h.call(3, '@你 新问题', { sender: '11' });
    }
    tick(5000);
    expect(h.pending.map(p => p.line.id)).toEqual(which === 'replace' ? ['3'] : []);
    expect(h.arrive(picture(4))).toBe(false);
  }
});

it('uses the hard 8s deadline and never extends the first call by repeated mentions', () => {
  const h = setup();
  h.call();
  tick(4200);
  h.call(2);
  tick(2500);
  h.arrive(picture(3));
  tick(1299);
  expect(h.pending).toHaveLength(0);
  tick(1);
  const { req } = h.begin();
  h.turns.finish(req, true);
  tick(22000);
  expect(h.arrive(row(4, '怎么修改'))).toBe(false);
});

it('selects one unconsumed recent image before a call; neither backfill nor another user can supply it', async () => {
  const h = setup();
  const img = picture(1);
  img.media!.push({ type: 'image', url: 'https://gchat.qpic.cn/b', part: 1 });
  h.arrive(img);
  h.arrive(picture(2, { sender: '20' }));
  h.arrive(row(3, '插话'));
  tick(30000);
  h.call(4, '@你看看');
  tick(800);
  const { req, view, refs } = h.begin();
  expect(refs).toEqual(['m1#1']);
  const ids = deliveredMediaIds(view.rows, [{ fallbackText: '来自m1#1', mime: 'image/jpeg', bytes: Buffer.from('x') }]);
  h.buffer.consumeMedia(view.rows, ids);
  h.turns.finish(req, true, ids);
  h.buffer.backfill(req.line, [picture(5, { atMs: Date.now() - 2000 })], Date.now());
  h.call(6, '@你普通问题');
  tick(800);
  const next = h.begin();
  const request = vi.fn<typeof fetch>();
  expect(await attachments(next.view.rows, { accepts: () => true }, new AbortController().signal, request)).toEqual([]);
  expect(request).not.toHaveBeenCalled();
  h.call(7, '@你这张呢', { reply: '2' });
  tick(800);
  const quoted = h.begin();
  expect(quoted.refs).toEqual([`${quoted.view.scene.lines.at(-1)?.replyTo}#1`]);
});

it('counts all live messages before folding, and distinguishes local age from QQ time', () => {
  for (const [wait, between, count] of [[0, 3, 0], [30001, 0, 0], [15000, 2, 1]]) {
    const h = setup();
    h.arrive(picture(1, { atMs: Date.now() - 90000 }));
    tick(wait);
    for (let i = 0; i < between; i++) h.arrive(row(i + 2, '插话', { sender: '20' }));
    h.call(10, '@你问题');
    tick(800);
    expect(h.begin().refs).toHaveLength(count);
  }
});

it('excludes replayed images from the recent three and rechecks consumption when a request leaves the queue', () => {
  const h = setup();
  const original = picture(1);
  h.arrive(original);
  for (let id = 2; id < 7; id++) {
    const replay = picture(id);
    h.arrive(replay);
    h.buffer.markReplay(replay);
  }
  h.call(7, '@你看一下');
  tick(800);
  expect(h.pending[0].recent).toBe(original);
  h.buffer.consumeMedia([original], new Set(['1']));
  expect(h.begin().refs).toEqual([]);
});

it('resolves confirmed quotes with a 4s or 14s clock inversion, preserving frozen order on backfill and warm frames', () => {
  for (const skew of [4000, 14000]) {
    const b = new SceneBuffer('UTC');
    const t = Date.now();
    const bot = row(2, '上一条回复', { bot: true, sender: '99' });
    const q = row(3, '对不对？', { reply: '2', atMs: t - skew });
    b.accept(row(1, '上一轮', { atMs: t - 20000 }), t);
    b.acceptBotEcho(bot, t);
    b.accept(q, t + 23000);
    const frozen = b.before(q);
    b.accept(row(4, '冻结之后', { atMs: t - 18000 }), t + 24000);
    const history = withHistory(q, frozen, [row(5, '补史', { atMs: t - 17000 })]);
    for (const opts of [{}, { sinceId: '1', skipIds: new Set(['2']) }]) {
      const v = b.snapshot(q, 'reply', 'x', scope, t + 24000, history, opts)!;
      expect(v.text).not.toMatch(/窗口外|冻结之后/);
      expect(v.rows.at(-2)).toBe(bot);
      expect(v.scene.lines.at(-1)?.replyTo).toBe(`m${v.rows.length - 1}`);
    }
  }
});

it('recovers archived replies after restart without granting owner, other group or expired quotes a bot wake', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qq-quote-'));
  let store = new ArchiveStore(dir);
  try {
    const b = new SceneBuffer('UTC');
    store.appendMessage(scope, '101', row(1, '上一条回复', { bot: true, sender: '99' }));
    store.appendMessage(scope, '101', row(2, '号主原话', { shared: true, sender: 'shared:99' }));
    const q = row(3, '对吗', { reply: '1' });
    expect(localQuote(q, b, store, scope, '99', 0, Date.now())?.bot).toBe(true);
    store.close();
    store = new ArchiveStore(dir);
    const replay = vi.fn();
    store.appendMessage(scope, '101', row(2, '重复投递'), { onReplay: replay });
    expect(replay).toHaveBeenCalledOnce();
    const hit = localQuote(q, b, store, scope, '99', 0, Date.now());
    expect(hit).toMatchObject({ bot: true, parts: ['上一条回复'], intact: false });
    expect(groupReason(q, true, new Map(), hit, false)).toBe('reply');
    expect(groupReason(q, false, new Map(), hit, false)).toBeUndefined();
    const owner = { ...q, reply: '2', mention: true };
    expect(groupReason(owner, true, new Map(), localQuote(owner, b, store, scope, '99', 0, Date.now()), false)).toBeUndefined();
    expect(localQuote(q, b, store, opaqueId('99', '102'), '99', 0, Date.now())).toBeUndefined();
    expect(localQuote(q, b, store, scope, '99', Date.now(), Date.now())).toBeUndefined();
    tick(b.maxAgeMs + 1);
    expect(localQuote(q, b, store, scope, '99', 0, Date.now())).toBeUndefined();
  } finally {
    store.close();
    rmSync(dir, { force: true, recursive: true });
  }
});

it('uses one remote lookup only for a missing exact quote and never follows a chain', async () => {
  const b = new SceneBuffer('UTC');
  const q = row(9, '我引用的呢', { reply: '1', atMs: Date.now() - 14000 });
  const original = row(1, '原文', { reply: '33' });
  const quotedMessage = vi.fn(async () => original);
  const opts = { driver: { quotedMessage }, group: '101', self: '99', signal: new AbortController().signal,
    cleared: 0, remote: true, media: true, sent: new Map<string, number>(), prepare: vi.fn() };
  expect(await recoverQuote(q, [], b, { ...opts, remote: false })).toEqual([]);
  expect(await recoverQuote(q, [original], b, opts)).toEqual([original]);
  expect(quotedMessage).not.toHaveBeenCalled();
  const history = await recoverQuote(q, [], b, opts);
  expect(history).toEqual([original]);
  expect(quotedMessage).toHaveBeenCalledTimes(1);
  expect(b.count(Date.now())).toBe(0);
  quotedMessage.mockResolvedValueOnce(row(77, '不是原文'));
  expect(await recoverQuote(q, [], b, opts)).toEqual([]);
});
