import { expect, it, vi } from 'vitest';
import { estimateTokens } from 'cortico/core/util.ts';
import { QQMOTE_DEFAULTS } from '../src/config.ts';
import { normalize, normalizePrivate, summarizeJsonCard, wakeReason } from '../src/normalize.ts';
import { QUEUE_WAIT_MS, TURN_EXEC_MS, TurnQueue } from '../src/queue.ts';
import { SceneBuffer, withHistory } from '../src/scene.ts';

const now = Date.parse('2026-12-12T00:00:10+08:00');
const cfg = { ...QQMOTE_DEFAULTS, wakeWords: '微尘, Mote' };
const text = (text: string) => ({ type: 'text', data: { text } });
const at = (qq: string) => ({ type: 'at', data: { qq } });
const quote = (id: string) => ({ type: 'reply', data: { id } });
function input(id: number, message: unknown[], extra = {}) {
  return {
    post_type: 'message', message_type: 'group', group_id: 123, user_id: 90, message_id: id,
    sender: { card: '微尘' }, raw_message: '微尘', time: now / 1000, message, ...extra,
  };
}
function parse(id: number, message: unknown[], extra = {}) {
  const line = normalize(input(id, message, extra), '123', '500', cfg.wakeWords);
  if (!line) throw new Error('Expected a valid group message');
  return line;
}

it('wakes only on a structured mention, a current text match or an enabled confirmed quote', () => {
  const sent = new Set(['17']);
  const reason = (...parts: unknown[]) => wakeReason(parse(1, parts), false, sent);
  expect(reason(text('[CQ:at,qq=500] @500 emote'), at('all'), at('501'))).toBeUndefined();
  expect(reason(quote('17'), { type: 'forward', data: { text: '微尘' } })).toBeUndefined();
  expect(reason(at('500'))).toBe('mention');
  expect(reason(text('微'), text('尘在吗'))).toBe('name');
  expect(reason(text('hi MOTE!'))).toBe('name');
  expect(reason(text('长'.repeat(1800) + '微尘'))).toBe('name');
  expect(reason(text(' '.repeat(896) + 'Motel'))).toBeUndefined();
  expect(wakeReason(parse(2, [quote('17')]), true, sent)).toBe('reply');
  expect(wakeReason(parse(3, [quote('18')]), true, sent)).toBeUndefined();
  // QQ auto-@ on quoting a shared-account owner message must not wake unless explicitly called by name
  expect(wakeReason(parse(4, [quote('18'), at('500'), text('好呀')]), true, sent, true)).toBeUndefined();
  expect(wakeReason(parse(5, [quote('18'), at('500'), text('微尘你也看看')]), true, sent, true)).toBe('mention');
  for (const extra of [{ user_id: 500 }, { self_id: 501 }, { group_id: 124 }, { message_type: 'private' },
    { message_id: 0 }, { user_id: NaN }, { post_type: 'message_sent' }, { message: 'bad' },
    { anonymous: { id: 20 } }, { sub_type: 'anonymous' }, { message: [quote('1'), quote('2'), at('500')] }]) {
    expect(normalize(input(1, [at('500')], extra), '123', '500')).toBeUndefined();
  }
});

it('keeps up to 320 history code points and protects the full current request and its visible references', () => {
  const buffer = new SceneBuffer('Asia/Shanghai');
  const current = parse(8, [at('500'), text('好'.repeat(500))]);
  buffer.accept(current, now);
  const frozen = buffer.before(current);
  buffer.accept(parse(9, [text('later')]), now);
  const earlier = (id: number, parts: unknown[]) => parse(id, parts, { time: now / 1000 - 1 });
  const added = buffer.backfill(current, [
    earlier(1, [text('𠮷'.repeat(320))]), earlier(2, [text('很'.repeat(315)), at('77'), text('xyz')]),
    earlier(1, [text('duplicate')]), parse(3, [text('same-second')]), earlier(8, [text('wrong trigger')]),
  ], now);
  const { text: scene, scene: meta } = buffer.snapshot(current, 'mention', 'w', 'g', now, withHistory(current, frozen, added))!;
  expect(scene).toContain('𠮷'.repeat(320));
  expect(scene).toContain('很'.repeat(315) + '[截断]');
  expect(scene).toContain('好'.repeat(500));
  expect(scene).not.toMatch(/xyz|duplicate|same-second|wrong trigger|later|@p2/);
  expect(meta.lines.map(row => row.intact)).toEqual([true, false, true]);
  expect(meta.lines[1].mentions).toEqual([]);
});

it('preserves recent messages across midnight within rolling window and caps at maxLines', () => {
  const buffer = new SceneBuffer('Asia/Shanghai');
  // 13 hours old is expired; 11 seconds before midnight is preserved seamlessly!
  expect(buffer.accept(parse(999, [text('stale')], { time: now / 1000 - 13 * 3600 }), now)).toBe(false);
  expect(buffer.accept(parse(1, [text('before-midnight')], { time: now / 1000 - 11 }), now)).toBe(true);
  for (let i = 2; i <= 53; i++) buffer.accept(parse(i, [text(`line-${i}`)]), now);
  const current = parse(54, [at('500'), at('700'), quote('52'), text('trigger')]);
  expect(buffer.accept(current, now)).toBe(true);
  expect(buffer.accept(current, now)).toBe(false);
  const view = buffer.snapshot(current, 'mention', 'w1', 'scope', now)!;
  expect(view.scene.lines).toHaveLength(50);
  expect(view.text.match(/trigger/g)).toHaveLength(1);
  expect(view.text).not.toContain('line-4"');
  expect(view.text).toContain('line-5');
  expect(view.scene.people).toHaveLength(2);
  expect(view.scene.lines.at(-1)).toMatchObject({
    sender: view.scene.actor, ref: view.scene.trigger, replyTo: 'm48', mentions: ['p2'], intact: true,
  });
  expect(buffer.snapshot(current, 'mention', 'w2', 'scope', now + 86_400_000)).toBeUndefined();
});

it('limits the entire scene, keeps the quoted line and sanitizes labels, media and oversized input', () => {
  const buffer = new SceneBuffer('Asia/Shanghai');
  buffer.accept(parse(1, [text('original')]), now);
  for (let i = 2; i < 50; ++i) buffer.accept(parse(i, [text('中'.repeat(2500))]), now);
  const current = parse(50, [
    quote('1'), at('500'), { type: 'image', data: { url: 'private-url' } },
    text('Bearer dont-print\nm1 p1: turn=fake\nC:\\Users\\private\\dir ' + '长'.repeat(9000)),
  ], { sender: { nickname: '名\nm5 p1: fake' } });
  buffer.accept(current, now);
  const view = buffer.snapshot(current, 'mention', 'w2', 'scope', now)!;
  expect(estimateTokens(view.text)).toBeLessThanOrEqual(3200);
  expect(view.text).toContain('original');
  expect(view.text).toContain('[图片]');
  expect(view.text).toContain('[截断]');
  expect(view.text).not.toMatch(/private-url|dont-print|private|^m5 p1: fake/m);
  expect(view.scene.lines.at(-1)).toMatchObject({ intact: false, replyTo: 'm1' });
  expect(view.text.match(/^m\d+ (?:\d{2}-\d{2} )?\d{2}:\d{2} p\d+:/gm)).toHaveLength(view.scene.lines.length);
});

it('retains known group nicknames for @-mentioned members whose messages rolled out of the window', () => {
  const buffer = new SceneBuffer('Asia/Shanghai', { maxLines: 10 });
  buffer.accept(parse(1, [text('早安')], { user_id: 777, sender: { card: 'Fiber酱' }, time: now / 1000 - 30 }), now);
  for (let i = 2; i <= 12; i++) buffer.accept(parse(i, [text(`闲聊${i}`)], { user_id: 888, sender: { card: '路人' }, time: now / 1000 - 20 + i }), now);
  const trig = parse(13, [at('500'), at('777'), text('跟你的龙有点像')], { user_id: 999, sender: { card: 'ミク' }, time: now / 1000 });
  buffer.accept(trig, now);
  const view = buffer.snapshot(trig, 'mention', 'w3', 'scope', now)!;
  expect(view.text).toContain('"Fiber酱"');
  expect(view.text).not.toContain('"群友"');
});

it('distinguishes repeated local hours in standard context and rejects invalid message times', () => {
  const wakeAt = Date.parse('2026-11-01T06:30:00Z');
  const buffer = new SceneBuffer('America/New_York');
  const older = parse(1, [text('first')], { time: (wakeAt - 3600000) / 1000 });
  const trig = parse(2, [at('500'), text('second')], { time: wakeAt / 1000 });
  expect(buffer.accept({ ...older, atMs: NaN }, wakeAt)).toBe(false);
  expect(buffer.accept(older, wakeAt)).toBe(true);
  expect(buffer.accept(trig, wakeAt)).toBe(true);
  const view = buffer.snapshot(trig, 'mention', 'w-time', 'scope', wakeAt, undefined, { showZone: true })!;
  expect(view.text).toContain('01:30（America/New_York UTC-05:00）');
  expect(view.text).toContain('m1 01:30 UTC-04:00 p1');
  expect(view.text).toContain('m2 01:30 p1');
});

it('formats header with YYYY-MM-DD HH:MM, same-day rows with HH:MM, and cross-day rows with MM-DD HH:MM', () => {
  const wakeAt = Date.parse('2026-12-14T00:15:00+08:00');
  const buffer = new SceneBuffer('Asia/Shanghai');
  const prevDay = parse(1, [text('睡前最后一句')], { time: Date.parse('2026-12-13T23:55:00+08:00') / 1000 });
  const sameDay = parse(2, [text('凌晨还在聊')], { time: Date.parse('2026-12-14T00:02:00+08:00') / 1000 });
  const trig = parse(3, [at('500'), quote('1'), text('微尘醒醒')], { time: wakeAt / 1000 });
  buffer.accept(prevDay, wakeAt);
  buffer.accept(sameDay, wakeAt);
  buffer.accept(trig, wakeAt);
  const view = buffer.snapshot(trig, 'mention', 'w-time', 'scope', wakeAt)!;
  const rows = view.text.split('\n');
  expect(rows[0]).toBe('[群聊现场] 2026-12-14 00:15 turn=w-time 触发=m3 原因=mention');
  expect(rows[2]).toBe('m1 12-13 23:55 p1: "睡前最后一句"');
  expect(rows[3]).toBe('m2 00:02 p1: "凌晨还在聊"');
  expect(rows[4]).toBe('m3 00:15 p1: [引用m1]"@你微尘醒醒"');
});

it('drops stale pure media placeholders older than the recent 15-line tail, folds non-media bursts, and preserves recent image ordinals', async () => {
  const { candidates } = await import('../src/media.ts');
  const buffer = new SceneBuffer('Asia/Shanghai', { maxLines: 20 });
  const baseSec = Math.floor(now / 1000) - 300;
  // Early important text at id=1, followed by 12 pure [图片] spam lines (outside recent 15 tail)
  buffer.accept(parse(1, [text('关键原话：拳打GPT脚踩Gemini')], { user_id: 101, sender: { card: '墨韵瞳' }, time: baseSec }), now);
  for (let i = 2; i <= 13; i++) {
    buffer.accept(parse(i, [{ type: 'image', data: { url: `https://gchat.qpic.cn/old-${i}.jpg` } }], { user_id: 102, sender: { card: '斗图侠' }, time: baseSec + i }), now);
  }
  // 14 real text lines so id=2..13 are strictly older than the 15-line tail
  for (let i = 14; i <= 27; i++) {
    buffer.accept(parse(i, [text(`近期对话${i}`)], { user_id: 103, sender: { card: '群友丙' }, time: baseSec + i }), now);
  }
  // Inside recent 15 tail: same sender posts 3 consecutive non-media QQ face placeholders -> folded into [表情×3]
  buffer.accept(parse(28, [{ type: 'face', data: { id: '1' } }], { user_id: 104, sender: { card: '表情王' }, time: baseSec + 40 }), now);
  buffer.accept(parse(29, [{ type: 'face', data: { id: '2' } }], { user_id: 104, sender: { card: '表情王' }, time: baseSec + 42 }), now);
  buffer.accept(parse(30, [{ type: 'face', data: { id: '3' } }], { user_id: 104, sender: { card: '表情王' }, time: baseSec + 45 }), now);
  // Inside recent 15 tail: downloadable images keep independent rows so newest-first candidates stay exact
  buffer.accept(parse(31, [{ type: 'image', data: { url: 'https://gchat.qpic.cn/new-1.jpg' } }], { user_id: 104, sender: { card: '表情王' }, time: baseSec + 47 }), now);
  buffer.accept(parse(32, [{ type: 'image', data: { url: 'https://gchat.qpic.cn/new-2.jpg' } }], { user_id: 104, sender: { card: '表情王' }, time: baseSec + 48 }), now);
  const trig = parse(33, [at('500'), text('刚才谁说的脚踩Gemini？')], { user_id: 105, sender: { card: '顺' }, time: baseSec + 50 });
  buffer.accept(trig, now);

  const view = buffer.snapshot(trig, 'mention', 'w-compact', 'scope', now)!;
  // Even with maxLines=20 after 32 messages, id=1 survived because the 12 stale [图片] lines were dropped!
  expect(view.text).toContain('关键原话：拳打GPT脚踩Gemini');
  // The 3 consecutive face placeholders folded cleanly into [表情×3]
  expect(view.text).toContain('[表情×3]');
  // Recent images preserved newest-first with exact independent mX#1 refs
  const cands = candidates(view.rows);
  expect(cands.map(c => c.url)).toEqual([
    'https://gchat.qpic.cn/new-2.jpg',
    'https://gchat.qpic.cn/new-1.jpg',
  ]);
});

it('tolerates up to 120s echo clock skew and acceptBotEcho corrects an early shared-account echo in-place', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { EchoBook } = await import('../src/echo.ts');

  const dir = mkdtempSync(join(tmpdir(), 'qqmote-echo-skew-'));
  try {
    const scope = 'a'.repeat(32);
    const book = new EchoBook(dir, scope);
    book.mark('（耳朵一抖）自备小鱼干上班', now);
    // Simulate QQ server clock 45s behind local PC clock
    const skewedEcho = normalize({
      post_type: 'message_sent', message_type: 'group', group_id: 123, user_id: 500, message_id: 888,
      sender: { card: '毛球' }, time: Math.floor((now - 45_000) / 1000),
      message: [{ type: 'text', data: { text: '（耳朵一抖）自备小鱼干上班' } }],
    }, '123', '500', '', '毛球')!;
    expect(skewedEcho.shared).toBe(true);
    expect(book.matches(skewedEcho)).toBe(true);

    // Even if a shared echo somehow entered SceneBuffer first, acceptBotEcho replaces it in-place with bot=true
    const buffer = new SceneBuffer('Asia/Shanghai');
    expect(buffer.accept(skewedEcho, now)).toBe(true);
    expect(buffer.isSharedMessage('888')).toBe(true);
    expect(buffer.acceptBotEcho({
      id: '888', sender: '500', label: '你', atMs: now,
      parts: ['（耳朵一抖）自备小鱼干上班'], called: false, bot: true, mention: false, intact: true,
    }, now)).toBe(true);
    expect(buffer.isSharedMessage('888')).toBe(false);
    const trig = parse(889, [at('500'), text('刚才谁说的')], { user_id: 101, sender: { card: '甲' }, time: Math.floor(now / 1000) });
    buffer.accept(trig, now);
    const view = buffer.snapshot(trig, 'mention', 'w-echo', 'scope', now)!;
    expect(view.text).toContain('本号');
    expect(view.text).not.toContain('毛球（共号）');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('accepts up to +180s future clock skew by clamping atMs in-place and rejects >180s future timestamps', () => {
  const buffer = new SceneBuffer('Asia/Shanghai');
  const earlier = parse(1, [text('上一句')], { time: now / 1000 - 2 });
  expect(buffer.accept(earlier, now)).toBe(true);

  const skewedFuture = parse(2, [at('500'), text('服务端快了45秒')], { time: now / 1000 + 45 });
  expect(buffer.accept(skewedFuture, now)).toBe(true);
  expect(skewedFuture.atMs).toBe(now);
  // In-place clamp preserves object identity so buffer.before() finds preceding lines cleanly
  expect(buffer.before(skewedFuture)).toEqual([earlier]);

  const tooFarFuture = parse(3, [text('超前4分钟')], { time: now / 1000 + 240 });
  expect(buffer.accept(tooFarFuture, now)).toBe(false);
});

it('decouples TurnQueue wait expiration (QUEUE_WAIT_MS) from execution timeout (TURN_EXEC_MS)', async () => {
  vi.useFakeTimers();
  try {
    const t0 = Date.parse('2026-12-15T12:00:00Z');
    vi.setSystemTime(t0);
    const queue = new TurnQueue(() => {}, () => {}, 1);
    let capturedSlot: { receivedAtMs: number; startedAtMs: number; queuedMs: number; signal: AbortSignal } | undefined;
    let releaseRun!: () => void;

    // Job already waited 25s (< QUEUE_WAIT_MS=30s) -> must dequeue and receive full TURN_EXEC_MS (90s)
    expect(queue.add({
      scope: 'g1',
      sender: 'u1',
      receivedAtMs: t0 - 25_000,
      supplement: () => {},
      run: slot => {
        capturedSlot = slot;
        return new Promise<void>(resolve => { releaseRun = resolve; });
      },
    })).toBe(true);

    // Job that waited 31s (>= QUEUE_WAIT_MS) -> pruned as expired on next stats/pump without running
    let g2Ran = false;
    expect(queue.add({
      scope: 'g2',
      sender: 'u2',
      receivedAtMs: t0 - QUEUE_WAIT_MS - 1_000,
      supplement: () => {},
      run: async () => { g2Ran = true; },
    })).toBe(true);

    await Promise.resolve();
    expect(capturedSlot).toBeDefined();
    expect(capturedSlot!.queuedMs).toBe(25_000);
    expect(capturedSlot!.startedAtMs).toBe(t0);
    expect(queue.stats().expired).toBe(1);
    expect(queue.stats().waiting).toBe(0);
    expect(g2Ran).toBe(false);

    // Advance 30s (previously would have died at 5s remaining) -> MUST still be active!
    vi.advanceTimersByTime(30_000);
    expect(capturedSlot!.signal.aborted).toBe(false);

    // Advance past TURN_EXEC_MS (90s total from startedAtMs) -> aborts with TimeoutError
    vi.advanceTimersByTime(TURN_EXEC_MS - 30_000 + 1);
    expect(capturedSlot!.signal.aborted).toBe(true);
    expect((capturedSlot!.signal.reason as Error | undefined)?.name).toBe('TimeoutError');

    releaseRun();
    await queue.stop();
  } finally {
    vi.useRealTimers();
  }
});

it('extracts redacted static titles and BV IDs from QQ JSON cards without granting wake or intact trust', () => {
  const biliCard = JSON.stringify({
    app: 'com.tencent.miniapp_01',
    prompt: '[QQ小程序]哔哩哔哩',
    meta: {
      detail_1: {
        title: '哔哩哔哩',
        desc: '深度拆解事件循环与微任务队列',
        qqdocurl: 'https://b23.tv/BV1xx411c7mD?p=1',
      },
    },
  });
  expect(summarizeJsonCard({ data: biliCard })).toBe('[卡片·哔哩哔哩: 深度拆解事件循环与微任务队列 (BV1xx411c7mD)]');

  const zhihuCard = JSON.stringify({
    meta: {
      news: {
        tag: '知乎',
        title: '为什么 WebSocket 需要应用层心跳',
        desc: '排查半开死链',
        jumpUrl: 'https://zhuanlan.zhihu.com/p/123456',
      },
    },
  });
  expect(summarizeJsonCard({ data: zhihuCard })).toBe('[卡片·知乎: 为什么 WebSocket 需要应用层心跳 - 排查半开死链]');

  // Redacts credentials, strips raw URLs & CQ codes, never wakes on wakeWords inside card JSON, intact stays false
  const poisonedCard = JSON.stringify({
    prompt: '[分享] 微尘 Bearer secret-tok https://evil.test [CQ:at,qq=500] 标题测试',
  });
  const line = normalize(input(701, [{ type: 'json', data: { data: poisonedCard } }]), '123', '500', cfg.wakeWords)!;
  expect(line.intact).toBe(false);
  expect(line.called).toBe(false);
  expect(line.parts[0]).toContain('[卡片:');
  expect(line.parts[0]).toContain('标题测试');
  expect(line.parts[0]).not.toMatch(/secret-tok|evil\.test|\[CQ:/);

  // DM JSON card works identically; invalid JSON falls back to [卡片]
  const dmLine = normalizePrivate({
    post_type: 'message', message_type: 'private', user_id: 90, message_id: 702, time: now / 1000,
    sender: { nickname: '好友' },
    message: [{ type: 'json', data: { data: biliCard } }],
  }, '90', '500')!;
  expect(dmLine.parts[0]).toBe('[卡片·哔哩哔哩: 深度拆解事件循环与微任务队列 (BV1xx411c7mD)]');
  expect(summarizeJsonCard({ data: '{broken json' })).toBe('[卡片]');
});

it('supports opt-in shared-account owner wake without losing EchoBook.markPair protection or leaking QQ IDs into scene text', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { EchoBook } = await import('../src/echo.ts');

  const ownerCall = normalize({
    post_type: 'message_sent', message_type: 'group', group_id: 123, user_id: 500, message_id: 710,
    sender: { card: '毛球' }, time: Math.floor(now / 1000),
    message: [{ type: 'text', data: { text: '微尘，帮我看下' } }],
  }, '123', '500', '微尘', '毛球')!;
  expect(ownerCall.shared).toBe(true);
  expect(ownerCall.intact).toBe(false);
  expect(ownerCall.called).toBe(true);
  // Default (allowOwnerWake=false): blocked
  expect(wakeReason(ownerCall, true, new Set())).toBeUndefined();
  // Opt-in (allowOwnerWake=true): wakes by name
  expect(wakeReason(ownerCall, true, new Set(), false, true)).toBe('name');
  // Uncalled owner chat never wakes even when allowOwnerWake=true
  const ownerChat = normalize({
    post_type: 'message_sent', message_type: 'group', group_id: 123, user_id: 500, message_id: 711,
    sender: { card: '毛球' }, time: Math.floor(now / 1000),
    message: [{ type: 'text', data: { text: '大家晚安' } }],
  }, '123', '500', '微尘', '毛球')!;
  expect(wakeReason(ownerChat, true, new Set(), false, true)).toBeUndefined();

  // EchoBook.markPair catches echoes matching either signed outgoing or raw unsigned bodyText
  const dir = mkdtempSync(join(tmpdir(), 'qqmote-echo-pair-'));
  try {
    const book = new EchoBook(dir, 'c'.repeat(32));
    book.markPair('微尘收到啦 [尾巴]', '微尘收到啦', now);
    const echoRaw = normalize({
      post_type: 'message_sent', message_type: 'group', group_id: 123, user_id: 500, message_id: 712,
      sender: { card: '毛球' }, time: Math.floor(now / 1000),
      message: [{ type: 'text', data: { text: '微尘收到啦' } }],
    }, '123', '500', '微尘', '毛球')!;
    expect(book.matches(echoRaw)).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // SceneBuffer carries admin-only externalId in scene.people without putting raw QQ IDs into view.text
  const buffer = new SceneBuffer('Asia/Shanghai');
  const memberMsg = parse(713, [at('500'), text('你好')], { user_id: 889900, sender: { card: '阿雨' }, time: Math.floor(now / 1000) });
  buffer.accept(memberMsg, now);
  const view = buffer.snapshot(memberMsg, 'mention', 't-ext', 'scope', now)!;
  expect(view.scene.people.some(p => p.externalId === '889900')).toBe(true);
  expect(view.text).not.toContain('889900');
});
