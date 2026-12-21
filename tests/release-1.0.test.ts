import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EventEnvelope, WorldHost } from 'cortico/core/types.ts';
import { nullLogger } from 'cortico/core/util.ts';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import definition from '../src/index.ts';
import { ArchiveStore } from '../src/archive.ts';
import { ChatLink, selectDelivery } from '../src/chat-turn.ts';
import { coerceGroupValues, getByPath, readGroupValues } from 'cortico/core/config-schema.ts';
import { CORE_DEFAULTS } from 'cortico/core/config.ts';
import {
  ambientConfigGroup, archiveConfigGroup, dmConfigGroup, limitsConfigGroup,
  normalizeLoopbackWsUrl, noticesConfigGroup, qqmoteConfigGroup, QQMOTE_DEFAULTS,
  safeSplitConfig, signatureConfigGroup, splitConfigGroup, type QQMoteConfigSection,
} from '../src/config.ts';
import { OneBot } from '../src/driver.ts';
import { GroupTurns } from '../src/group-turns.ts';
import { fingerprint } from '../src/limits.ts';
import { attachments, deliveredMediaIds } from '../src/media.ts';
import { normalize, normalizePrivate, type Line } from '../src/normalize.ts';
import { parsePokeNotice, parseWelcomeNotice, pickFixedNoticeReply } from '../src/notices.ts';
import { opaqueId, SceneBuffer } from '../src/scene.ts';
import { planSplitBubbles, signPlannedChunks, splitReplyBubbles, splitSegments, takeSplitWaitMs } from '../src/split.ts';
import zh from '../src/locales/zh.json' with { type: 'json' };
import { hasOutboundSecretOrLink, replyTool, sanitizeOutboundReply, skipTool } from '../src/tools.ts';
import { QQMoteWorld } from '../src/world.ts';

const tempDirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function mkTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'qqmote-r10-'));
  tempDirs.push(dir);
  return dir;
}

describe('cortico-world-qq-mote 1.0 regression suite', () => {
  it('decodes QFace and mface semantically in group and DM messages', () => {
    const groupEvt = {
      post_type: 'message', message_type: 'group', sub_type: 'normal', self_id: 90001,
      group_id: 1001, user_id: 101, message_id: 11, time: 1700000000,
      sender: { user_id: 101, nickname: '小A' },
      message: [
        { type: 'text', data: { text: '哈哈' } },
        { type: 'face', data: { id: '179' } },
        { type: 'mface', data: { summary: '[开心]' } },
      ],
    };
    const g = normalize(groupEvt, '1001', '90001');
    expect(g?.parts.join('')).toBe('哈哈[表情:doge][表情:开心]');

    const dmEvt = {
      post_type: 'message', message_type: 'private', self_id: 90001,
      user_id: 101, message_id: 12, time: 1700000001,
      sender: { user_id: 101, nickname: '小A' },
      message: [
        { type: 'face', data: { id: '66' } },
        { type: 'mface', data: { summary: '摸鱼' } },
      ],
    };
    const d = normalizePrivate(dmEvt, '101', '90001');
    expect(d?.parts.join('')).toBe('[表情:爱心][表情:摸鱼]');
  });

  it('splits casual two-sentence replies and skips code blocks and lists', () => {
    expect(splitReplyBubbles('今天天气真不错呀！我们一会儿去吃火锅吗？')).toEqual([
      '今天天气真不错呀！',
      '我们一会儿去吃火锅吗？',
    ]);
    expect(splitReplyBubbles('```\nconst a = 1;\nconst b = 2;\n```')).toEqual([
      '```\nconst a = 1;\nconst b = 2;\n```',
    ]);
    expect(splitReplyBubbles('1. 第一步先检查配置\n2. 第二步重启服务看看日志')).toEqual([
      '1. 第一步先检查配置\n2. 第二步重启服务看看日志',
    ]);
    expect(splitReplyBubbles('好呀！')).toEqual(['好呀！']);
  });

  it('follows single-level mechanical segmentation priority and protects code, urls, decimals, and thresholds', async () => {
    // 1. Newline takes priority over periods/exclamation marks; strips trailing period on each line only
    expect(splitSegments('第一行好了。\n第二行也来了！第三句不拆。')).toEqual([
      '第一行好了',
      '第二行也来了！第三句不拆',
    ]);
    // 2. Period cuts protect decimals, version strings, domains, and closing quotes
    expect(splitSegments('版本 v1.0.0 售价 3.14 元。快去看看 docs.nonebot.dev 吧。')).toEqual([
      '版本 v1.0.0 售价 3.14 元',
      '快去看看 docs.nonebot.dev 吧',
    ]);
    expect(splitSegments('她说“这样就行。”然后就先睡了。')).toEqual([
      '她说“这样就行。”',
      '然后就先睡了',
    ]);
    // 3. Soft punctuation cluster stays attached to the preceding bubble
    expect(splitSegments('真的吗！？太好了～～我马上来')).toEqual([
      '真的吗！？',
      '太好了～～',
      '我马上来',
    ]);
    // 4. Inline code and URLs stay intact
    expect(splitSegments('先跑 `npm test`。然后打开 https://example.com/a?x=1&y=2 看看')).toEqual([
      '先跑 `npm test`',
      '然后打开 https://example.com/a?x=1&y=2 看看',
    ]);
    // 5. Threshold cancellation restores original text intact when exceeding maxParts
    const longFour = '第一句。\n第二句。\n第三句。\n第四句。';
    const cancelled = planSplitBubbles(longFour, { enabled: true, maxParts: 3, pace: 'normal' });
    expect(cancelled.cancelledByThreshold).toBe(true);
    expect(cancelled.chunks).toEqual([longFour]);
    const allowedThree = planSplitBubbles('第一句。\n第二句。\n第三句。', { enabled: true, maxParts: 3, pace: 'none' });
    expect(allowedThree.cancelledByThreshold).toBe(false);
    expect(allowedThree.chunks).toEqual(['第一句', '第二句', '第三句']);
    expect(allowedThree.waitsMs).toEqual([0, 0, 0]);
    // 6. Total wait budget cap cuts remaining delays to 0
    const w1 = takeSplitWaitMs(2000, 0, 3, false, false);
    expect(w1).toEqual({ waitMs: 2000, nextSleptMs: 2000, nextBudgetCut: false });
    const w2 = takeSplitWaitMs(2000, w1.nextSleptMs, 3, w1.nextBudgetCut, false);
    expect(w2).toEqual({ waitMs: 0, nextSleptMs: 2000, nextBudgetCut: true });
    // 7. Signature attaches ONLY once (prefix -> first bubble, suffix -> last bubble)
    const chunks = ['第一条', '第二条', '第三条'];
    const preSigned = await signPlannedChunks(chunks, {
      enabled: true, position: 'prefix', mode: 'static', text: '[AI]', separator: 'space', applyToDm: true, remoteUrl: '',
    }, async s => `[AI] ${s}`);
    expect(preSigned).toEqual(['[AI] 第一条', '第二条', '第三条']);
    const sufSigned = await signPlannedChunks(chunks, {
      enabled: true, position: 'suffix', mode: 'static', text: '~喵', separator: 'space', applyToDm: true, remoteUrl: '',
    }, async s => `${s} ~喵`);
    expect(sufSigned).toEqual(['第一条', '第二条', '第三条 ~喵']);
    // 8. Independent split config group schema & legacy scene.splitBubbles fallback
    expect(safeSplitConfig(undefined, { maxLines: 80, maxTokens: 4800, maxAgeHours: 12, splitBubbles: false }).enabled).toBe(false);
    expect(safeSplitConfig(undefined, { maxLines: 80, maxTokens: 4800, maxAgeHours: 12 }).allowInSharedAccount).toBe(false);
    const group = splitConfigGroup(zh);
    const values = {
      'worlds.qqmote.split.enabled': false,
      'worlds.qqmote.split.allowInSharedAccount': true,
      'worlds.qqmote.split.maxParts': 4,
      'worlds.qqmote.split.pace': 'fast',
      'worlds.qqmote.split.maxTotalSec': 12,
    };
    expect(coerceGroupValues(group, values)).toEqual({ values });
    const hostCfg = {
      ...CORE_DEFAULTS,
      worlds: {
        qqmote: {
          ...QQMOTE_DEFAULTS,
          split: { enabled: false, allowInSharedAccount: true, maxParts: 4, pace: 'fast', maxTotalSec: 12 },
        },
      },
    } as typeof CORE_DEFAULTS & { worlds: { qqmote: QQMoteConfigSection } };
    const read = readGroupValues(hostCfg, group);
    expect(read['worlds.qqmote.split.maxParts']).toBe(4);
    expect(read['worlds.qqmote.split.pace']).toBe('fast');
    expect(read['worlds.qqmote.split.allowInSharedAccount']).toBe(true);
    // 9. Every declared config-group property must have a non-undefined entry in defaults()
    const defaultSection = definition.defaults() as unknown as Record<string, unknown>;
    expect(QQMOTE_DEFAULTS.split?.enabled).toBe(true);
    const defaultRead = readGroupValues(
      { ...CORE_DEFAULTS, worlds: { qqmote: definition.defaults() } } as typeof CORE_DEFAULTS & { worlds: { qqmote: QQMoteConfigSection } },
      group,
    );
    expect(defaultRead['worlds.qqmote.split.enabled']).toBe(true);
    const allGroups = [
      qqmoteConfigGroup(zh, false),
      splitConfigGroup(zh),
      limitsConfigGroup(zh),
      dmConfigGroup(zh),
      ambientConfigGroup(zh),
      archiveConfigGroup(zh),
      signatureConfigGroup(zh),
      noticesConfigGroup(zh),
    ];
    for (const g of allGroups) {
      for (const path of Object.keys(g.schema.properties)) {
        expect(path.startsWith('worlds.qqmote.'), `${g.id}: ${path}`).toBe(true);
        expect(getByPath(defaultSection, path.slice('worlds.qqmote.'.length)), `${g.id}: missing default for ${path}`).not.toBeUndefined();
      }
    }
  });

  it('isolates repeat fingerprint by sender and allows tech prose while blocking secrets/links', () => {
    const base: Line = {
      id: '1', sender: '101', label: 'A', atMs: 1000, parts: ['早安呀'], called: true, mention: true, intact: true,
    };
    const other: Line = { ...base, sender: '102', id: '2' };
    expect(fingerprint(base)).not.toBe(fingerprint(other));
    expect(fingerprint({ ...base, parts: ['hi'] }, true)).toBeUndefined();
    expect(fingerprint({ ...base, parts: ['今天过得怎么样'] }, true)).toBeTruthy();

    expect(hasOutboundSecretOrLink('检查一下你的 token 是不是过期了')).toBeUndefined();
    expect(hasOutboundSecretOrLink('secret 配置记得不要提交')).toBeUndefined();
    expect(hasOutboundSecretOrLink('Bearer fake')).toBe('link_or_secret');
    expect(hasOutboundSecretOrLink('{"api_key":"abc"}')).toBe('link_or_secret');
    expect(hasOutboundSecretOrLink('https://example.com')).toBe('link_or_secret');
    expect(hasOutboundSecretOrLink('<think>secret</think>')).toBe('leak');
    expect(sanitizeOutboundReply('m3 12:34 本号: 好的呀')).toBe('好的呀');
  });

  it('decodes multi-frame GIF into 2x2 512x512 grid preview', async () => {
    const gifBuf = await sharp({
      create: { width: 16, height: 16, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } },
    })
      .joinChannel([])
      .gif()
      .toBuffer();
    // Build a 4-frame animated GIF via sharp raw stack
    const frames = await Promise.all([
      [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0],
    ].map(([r, g, b]) => sharp({
      create: { width: 16, height: 16, channels: 3, background: { r, g, b } },
    }).raw().toBuffer()));
    const animated = await sharp(Buffer.concat(frames), {
      raw: { width: 16, height: 64, channels: 3, pageHeight: 16 },
    }).gif().toBuffer();
    expect(animated.length).toBeGreaterThan(gifBuf.length - 100);

    const line: Line = {
      id: '9', sender: '101', label: 'A', atMs: Date.now(),
      parts: ['[图片]'], called: true, mention: true, intact: false,
      media: [{ part: 0, ordinal: 1, type: 'image', url: 'https://gchat.qpic.cn/test.gif' }],
    };
    const blobs = await attachments(
      [line],
      { accepts: mime => mime === 'image/jpeg' },
      new AbortController().signal,
      async () => new Response(new Uint8Array(animated), { status: 200, headers: { 'content-type': 'image/gif' } }),
    );
    expect(blobs).toHaveLength(1);
    expect(blobs[0].fallbackText.startsWith('来自m1#1')).toBe(true);
    expect(blobs[0].fallbackText).toContain('单张GIF动图2×2四帧抽帧拼图');
    expect(blobs[0].fallbackText).toContain('不是4张图或4次动作');
    expect(deliveredMediaIds([line], blobs)).toEqual(new Set(['9']));
    const imgBytes = (blobs[0] as unknown as { bytes: Buffer }).bytes;
    const meta = await sharp(imgBytes).metadata();
    expect(meta.width).toBe(512);
    expect(meta.height).toBe(512);
    // Center cross divider pixel should be slate rather than any of the 4 pure primary frame colors
    const { data: centerPx } = await sharp(imgBytes).extract({ left: 256, top: 256, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    expect(centerPx[0]).toBeLessThan(120);
    expect(centerPx[1]).toBeLessThan(140);
    expect(centerPx[2]).toBeLessThan(160);
  });

  it('supports delivery-anchored follow-up window across acknowledgements with a scan cap', () => {
    vi.useFakeTimers();
    const buf = new SceneBuffer('UTC', { maxLines: 20, maxTokens: 3000, maxAgeMs: 3600_000 });
    const submitted: string[] = [];
    const turns = new GroupTurns({ bareMs: 0, normalMs: 200, maxMs: 2000 }, true);
    const t0 = Date.now();
    const l1: Line = { id: '1', sender: '101', label: 'A', atMs: t0, parts: ['@你 帮我看下'], called: true, mention: true, intact: true };
    buf.accept(l1, t0);
    const req = { line: l1, reason: 'mention' as const, triggerKey: 'k1', receivedAtMs: t0, history: [], linked: [l1] };
    const bot: Line = { id: 'b1', sender: '90001', label: '你', atMs: t0 + 100, parts: ['好的，说说看'], called: false, bot: true, mention: false, intact: true };
    turns.onReplyDelivered(req, bot, r => submitted.push(r.line.id));

    const follow: Line = { id: '2', sender: '101', label: 'A', atMs: t0 + 1000, parts: ['那这个报错呢？'], called: false, mention: false, intact: true };
    expect(turns.accepts(follow, true)).toBe(true);
    const answerFollow: Line = { id: '2b', sender: '101', label: 'A', atMs: t0 + 1200, parts: ['Windows 11 本地部署'], called: false, mention: false, intact: true };
    expect(turns.accepts(answerFollow, true)).toBe(true);

    // The sender may continue after a short acknowledgement
    const closing: Line = { id: '3', sender: '101', label: 'A', atMs: t0 + 2000, parts: ['好的谢谢'], called: false, mention: false, intact: true };
    turns.observeGroupLine(closing);
    expect(turns.accepts(closing, true)).toBe(true);
    expect(turns.accepts(follow, true)).toBe(true);
    for (let i = 0; i < 4; i++) turns.observeGroupLine({ ...closing, sender: '202', id: String(i + 10) });
    expect(turns.accepts(follow, true)).toBe(false);
    expect(submitted).toEqual([]);
  });

  it('memos unsupported set_msg_emoji_like (1404) and handles skip react param', async () => {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise<void>(r => wss.once('listening', r));
    const port = (wss.address() as { port: number }).port;
    const calls: string[] = [];
    wss.on('connection', ws => {
      ws.on('message', raw => {
        const f = JSON.parse(raw.toString()) as { action: string; echo: string };
        calls.push(f.action);
        if (f.action === 'get_login_info') {
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: 90001 }, echo: f.echo }));
        } else if (f.action === 'set_msg_emoji_like') {
          ws.send(JSON.stringify({ status: 'failed', retcode: 1404, message: 'unsupported', echo: f.echo }));
        }
      });
    });
    const driver = new OneBot(() => {}, () => {}, { heartbeatIntervalMs: 0 });
    try {
      await driver.start(`ws://127.0.0.1:${port}`, '');
      expect(await driver.setEmojiLike('12345', '76')).toBe(false);
      expect(await driver.setEmojiLike('12346', '76')).toBe(false);
      expect(calls.filter(a => a === 'set_msg_emoji_like')).toHaveLength(1);
    } finally {
      driver.stop();
      await new Promise<void>(r => wss.close(() => r()));
    }

    let gotReact = '';
    let reported = false;
    const st = skipTool((_turn, _reason, _sig, react, conflict) => {
      reported = conflict === true;
      gotReact = react ?? '';
      return { text: 'ok' };
    });
    await st.handler({ turn: 't1', react: 'laugh' }, { role: 'main', log: nullLogger() });
    expect(gotReact).toBe('laugh');
    const tc = { role: 'main' as const, log: nullLogger() };
    await st.handler({ turn: 't2', reason: '引用“闭嘴”' }, tc);
    expect(reported).toBe(false);
    expect(await st.handler({ turn: 't3', conflict: 'true' }, tc)).toMatchObject({ failed: true });
    await st.handler({ turn: 't4', conflict: true, react: 'laugh' }, tc);
    expect(reported).toBe(true);
    expect(gotReact).toBe('');

    const rt = replyTool(async () => ({ text: 'ok' }));
    expect(await rt.handler({ turn: 't1', text: 'Bearer fake' }, { role: 'main', log: nullLogger() })).toMatchObject({ failed: true });
  });

  it('parses poke/welcome notices, deletes recalled archive rows, and runs fixed + llm modes end-to-end', async () => {
    const dir = mkTempDir();
    const archive = new ArchiveStore(dir, 'UTC');
    try {
      const scope = opaqueId('90001', '1001');
      const l: Line = { id: 'm-rec', sender: '101', label: 'A', atMs: Date.now(), parts: ['会被撤回的消息'], called: false, mention: false, intact: true };
      archive.appendMessage(scope, '1001', l);
      expect(archive.searchMessages(scope, { query: '撤回' })).toContain('会被撤回的消息');
      expect(archive.deleteMessage(scope, 'm-rec')).toBe(true);
      expect(archive.searchMessages(scope, { query: '撤回' })).not.toContain('会被撤回的消息');
    } finally {
      archive.close();
    }

    // Pure notice parser checks (ignore self)
    expect(parsePokeNotice({ post_type: 'notice', notice_type: 'notify', sub_type: 'poke', self_id: 90001, group_id: 1001, user_id: 90001, target_id: 90001, time: 1700000000 }, '90001')).toBeUndefined();
    expect(parseWelcomeNotice({ post_type: 'notice', notice_type: 'group_increase', self_id: 90001, group_id: 1001, user_id: 90001, time: 1700000000 }, '90001')).toBeUndefined();
    expect(pickFixedNoticeReply('welcome', '欢迎 {name} 来 {group}', { name: '新来的', group: '测试群' })).toBe('欢迎 新来的 来 测试群');

    // End-to-end poke/welcome fixed (0 LLM) + llm (includeContext false vs true) + recall stop-loss
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise<void>(r => wss.once('listening', r));
    const port = (wss.address() as { port: number }).port;
    const sent: Array<{ action: string; params: Record<string, unknown> }> = [];
    let sock: WebSocket | undefined;
    let msgSeq = 500;
    wss.on('connection', ws => {
      sock = ws;
      ws.on('message', raw => {
        const f = JSON.parse(raw.toString()) as { action: string; params: Record<string, unknown>; echo: string };
        if (f.action === 'get_login_info') {
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: 90001 }, echo: f.echo }));
        } else if (f.action === 'get_group_list') {
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: [{ group_id: 1001, group_name: '测试群' }], echo: f.echo }));
        } else if (f.action === 'get_group_member_info') {
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { nickname: '新人小王' }, echo: f.echo }));
        } else if (f.action === 'send_group_msg') {
          sent.push({ action: f.action, params: f.params });
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: ++msgSeq }, echo: f.echo }));
        } else {
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: {}, echo: f.echo }));
        }
      });
    });

    const events: EventEnvelope[] = [];
    const cfg: QQMoteConfigSection = {
      ...QQMOTE_DEFAULTS,
      enabled: true,
      wsUrl: `ws://127.0.0.1:${port}`,
      expectedSelfId: '90001',
      groupIds: '1001',
      listenGroups: ['1001'],
      chatMode: 'standard',
      poke: { mode: 'fixed', fixedReplies: '别拍啦{name}！', llmPrompt: '拍一拍{name}', includeContext: false, allowDm: false, cooldownSec: 0 },
      welcome: { mode: 'fixed', groups: '', fixedReplies: '欢迎{name}进{group}', llmPrompt: '欢迎{name}', includeContext: false, mentionNewMember: true, cooldownSec: 0 },
      limits: { ...QQMOTE_DEFAULTS.limits, maxSendsPer5Minutes: 20, maxGlobalPerMinute: 20, maxGlobalPer5Sec: 10 },
      scene: { ...QQMOTE_DEFAULTS.scene!, splitBubbles: true },
    };
    const worldDir = mkTempDir();
    const ctx = fakeWorldContext(definition, { scratchDir: worldDir });
    Object.assign(ctx.cfg, cfg);
    const world = new QQMoteWorld(ctx, undefined, { bubbleSplitPauseMs: 0, heartbeat: { heartbeatIntervalMs: 0 } });
    const host: WorldHost = {
      log: nullLogger(),
      modelFacts: { accepts: () => false },
      store: { latestCursor: () => events.length, range: () => events } as unknown as WorldHost['store'],
      pushEvent: async (input: Parameters<WorldHost['pushEvent']>[0]) => {
        const env: EventEnvelope = { ...input, blobs: undefined, origin: input.origin ?? 'external', cursor: events.length + 1, run: 'r1', contextDelivery: 'deliver' };
        events.push(env);
        return env;
      },
      drainPendingEvents: async () => {},
    } as unknown as WorldHost;

    try {
      await world.start(host);
      sock!.send(JSON.stringify({
        post_type: 'notice', notice_type: 'notify', sub_type: 'poke', self_id: 90001,
        group_id: 1001, user_id: 101, target_id: 90001, action: '拍了拍', time: Math.floor(Date.now() / 1000),
      }));
      sock!.send(JSON.stringify({
        post_type: 'notice', notice_type: 'group_increase', self_id: 90001,
        group_id: 1001, user_id: 202, time: Math.floor(Date.now() / 1000),
      }));
      await new Promise(r => setTimeout(r, 150));
      expect(events).toHaveLength(0); // 0 LLM calls in fixed mode!
      expect(sent).toHaveLength(2);
      expect(JSON.stringify(sent[0].params.message)).toContain('别拍啦');
      expect(JSON.stringify(sent[1].params.message)).toContain('"type":"at","data":{"qq":"202"}');
      expect(JSON.stringify(sent[1].params.message)).toContain('欢迎新人小王进测试群');

      // Now test LLM welcome with includeContext: true vs false
      sock!.send(JSON.stringify({
        post_type: 'message', message_type: 'group', sub_type: 'normal', self_id: 90001,
        group_id: 1001, user_id: 101, message_id: 901, time: Math.floor(Date.now() / 1000),
        sender: { user_id: 101, nickname: '小A' },
        message: [{ type: 'text', data: { text: '历史暗号香蕉派' } }],
      }));
      await new Promise(r => setTimeout(r, 50));

      ctx.cfg.welcome = { ...ctx.cfg.welcome!, mode: 'llm', includeContext: false, cooldownSec: 0 };
      sock!.send(JSON.stringify({
        post_type: 'notice', notice_type: 'group_increase', self_id: 90001,
        group_id: 1001, user_id: 303, time: Math.floor(Date.now() / 1000),
      }));
      await new Promise(r => setTimeout(r, 150));
      expect(events).toHaveLength(1);
      expect(events[0].text).not.toContain('历史暗号香蕉派');
      world.onEventsSettled([events[0]], 'delivered');
      world.onTurnEnded();

      ctx.cfg.welcome = { ...ctx.cfg.welcome!, mode: 'llm', includeContext: true, cooldownSec: 0 };
      sock!.send(JSON.stringify({
        post_type: 'notice', notice_type: 'group_increase', self_id: 90001,
        group_id: 1001, user_id: 404, time: Math.floor(Date.now() / 1000),
      }));
      await new Promise(r => setTimeout(r, 150));
      expect(events).toHaveLength(2);
      expect(events[1].text).toContain('历史暗号香蕉派');
    } finally {
      await world.stop();
      await new Promise<void>(r => wss.close(() => r()));
    }
  });
});

describe('1.0.0 onboarding & defaults', () => {
  it('normalizes common loopback WS shortcuts without weakening non-loopback rejection', () => {
    expect(normalizeLoopbackWsUrl('127.0.0.1:3001')).toBe('ws://127.0.0.1:3001');
    expect(normalizeLoopbackWsUrl('localhost:3001')).toBe('ws://127.0.0.1:3001');
    expect(normalizeLoopbackWsUrl('ws://localhost:3001/onebot/v11/ws')).toBe('ws://127.0.0.1:3001/onebot/v11/ws');
    expect(normalizeLoopbackWsUrl('http://127.0.0.1:3001/')).toBe('ws://127.0.0.1:3001');
    expect(normalizeLoopbackWsUrl('ws://example.test:3001')).toBe('ws://example.test:3001');
  });

  it('starts in zero-group standby, handles 401 auth via in-panel token save, auto-binds selfId and activates groups live', async () => {
    let requiredToken = 'secret-123';
    const wss = new WebSocketServer({
      host: '127.0.0.1',
      port: 0,
      verifyClient: ({ req }, done) => {
        if (!requiredToken || req.headers.authorization === `Bearer ${requiredToken}`) done(true);
        else done(false, 401, 'Unauthorized');
      },
    });
    await new Promise<void>(r => wss.once('listening', r));
    const port = (wss.address() as { port: number }).port;
    wss.on('connection', ws => {
      ws.on('message', raw => {
        const f = JSON.parse(raw.toString()) as { action: string; echo?: string };
        if (f.action === 'get_login_info') {
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: 90001 }, echo: f.echo }));
        } else if (f.action === 'get_group_list') {
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: [{ group_id: 10001, group_name: '新装测试群' }], echo: f.echo }));
        } else {
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { messages: [] }, echo: f.echo }));
        }
      });
    });

    const events: EventEnvelope[] = [];
    const worldDir = mkTempDir();
    const ctx = fakeWorldContext(definition, { scratchDir: worldDir });
    const storedSecrets = new Map<string, string>();
    Object.assign(ctx, {
      storeSecret: (name: string, val: string) => { storedSecrets.set(name, val); },
      secret: (name: string) => storedSecrets.get(name) ?? '',
    });
    Object.assign(ctx.cfg, {
      enabled: true,
      wsUrl: `ws://127.0.0.1:${port}`,
      expectedSelfId: '',
      groupIds: '',
    });
    const world = new QQMoteWorld(ctx, undefined, {
      reconnectBaseMs: 60_000,
      heartbeat: { heartbeatIntervalMs: 0 },
    });
    Object.assign(ctx, {
      restart: async () => { await world.stop(); await world.start(host); },
    });
    const host: WorldHost = {
      log: nullLogger(),
      modelFacts: { accepts: () => false },
      store: { latestCursor: () => events.length, range: () => events } as unknown as WorldHost['store'],
      pushEvent: async (input: Parameters<WorldHost['pushEvent']>[0]) => {
        const env: EventEnvelope = { ...input, blobs: undefined, origin: input.origin ?? 'external', cursor: events.length + 1, run: 'r1', contextDelivery: 'deliver' };
        events.push(env);
        return env;
      },
      drainPendingEvents: async () => {},
    } as unknown as WorldHost;

    try {
      // 1. Fresh start with missing token enters standby without throwing (keeps enabled switch ON)
      await expect(world.start(host)).resolves.toBeUndefined();
      const ui = world.webUi!('zh');
      const ov1 = await ui.invoke!('channels', 'overview', []) as { connection: { online: boolean; lastError: string; requested: string } };
      expect(ov1.connection.online).toBe(false);
      expect(ov1.connection.requested).toBe('auto');
      expect(ov1.connection.lastError).toMatch(/401|鉴权/);

      // 2. Save token + localhost shorthand in panel -> auto-normalizes, connects in standard mode, auto-binds expectedSelfId
      const saved = await ui.invoke!('channels', 'saveConnection', [{
        wsUrl: `localhost:${port}`,
        token: 'secret-123',
        chatMode: 'auto',
        enable: true,
      }]) as { online: boolean; normalizedWsUrl: string };
      expect(saved.online).toBe(true);
      expect(saved.normalizedWsUrl).toBe(`ws://127.0.0.1:${port}`);
      expect(storedSecrets.get('CORTICO_QQMOTE_TOKEN')).toBe('secret-123');
      expect(ctx.cfg.expectedSelfId).toBe('90001');

      // 3. Upgrade 0 groups -> listening group live without restart
      const ov2 = await ui.invoke!('channels', 'overview', []) as { groupsPage: { revision: string } };
      const sg = await ui.invoke!('channels', 'saveGroups', [ov2.groupsPage.revision, ['10001']]) as {
        groupsPage: { listening: string[] };
        channels: Array<{ id: string; listening: boolean }>;
      };
      expect(sg.groupsPage.listening).toEqual(['10001']);
      expect(sg.channels.some(c => c.id === '10001' && c.listening)).toBe(true);

      // 4. Disable token on NapCat side & clear token in panel
      requiredToken = '';
      await ui.invoke!('channels', 'saveConnection', [{ clearToken: true }]);
      expect(process.env.CORTICO_QQMOTE_TOKEN).toBeUndefined();
      const ov3 = await ui.invoke!('channels', 'overview', []) as { connection: { online: boolean; hasToken: boolean } };
      expect(ov3.connection.hasToken).toBe(false);
      expect(ov3.connection.online).toBe(true);
    } finally {
      await world.stop();
      await new Promise<void>(r => wss.close(() => r()));
    }
  });

  it('passes structured externalId on chat-turn/1 frames without leaking into scene text and refreshes group names on rename', async () => {
    const dir = mkTempDir();
    const pushed: EventEnvelope[] = [];
    const host = {
      store: { range: () => [], latestCursor: () => 0 },
      pushEvent: async (e: Omit<EventEnvelope, 'cursor' | 'run'>) => {
        const env = { ...e, cursor: pushed.length + 1, run: 'r-test' } as EventEnvelope;
        pushed.push(env);
        return env;
      },
      cognition: { request: async () => ({ text: JSON.stringify({ protocol: 'chat-turn', v: 1, historyToken: 'ht1', allowed: true, legacy: true }) }) },
      log: nullLogger(),
    } as unknown as WorldHost;
    const link = new ChatLink(host, 'sess1', 'gen1', ['history', 'archive', 'legacy-keys', 'member-actors'], 2);
    const storage = selectDelivery(dir, '90001', host, 'auto', true);
    const scope = opaqueId('90001', '1132585943');
    await link.begin(storage, QQMOTE_DEFAULTS, scope);
    const buf = new SceneBuffer('Asia/Shanghai', { maxLines: 20, maxTokens: 4000, maxAgeMs: 3600_000 });
    const line: Line = { id: 'm1', sender: '101', label: '鱼友', atMs: Date.now(), parts: ['早安'], called: true, mention: true, intact: true };
    buf.accept(line, line.atMs);
    const view = buf.snapshot(line, 'mention', 't1', scope, line.atMs, [], {
      kind: 'group', accountScope: opaqueId('90001', 'account'), scopeLabel: '鱼塘', scopeExternalId: '1132585943',
    })!;
    await link.archive({
      source: 'qqmote', type: 'qqmote.scene', senderKey: 'qqmote.group', tags: [],
      origin: 'external', ts: new Date(line.atMs).toISOString(), text: view.text,
      meta: { scene: { ...view.scene, receivedAtMs: line.atMs }, triggerKey: 'tk1', temporary: true, accountScope: opaqueId('90001', 'account'), primaryScope: scope },
    }, view, line);
    const env = pushed.at(-1)!;
    expect(env.text).toBe('chat-turn/1');
    const chat = env.meta?.chat as { conversation: Record<string, unknown>; messages: Array<{ body: string }> };
    expect(chat.conversation.externalId).toBe('1132585943');
    expect(chat.conversation.label).toBe('鱼塘');
    expect((env.meta?.scene as Record<string, unknown>).scopeExternalId).toBe('1132585943');
    expect(chat.messages.every(m => !m.body.includes('1132585943'))).toBe(true);
    expect(view.text).not.toContain('1132585943');

    // Verify observeGroupEvent updates groupNames immediately and invokes syncScopesToBot.
    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, { listenGroups: ['1132585943'] });
    const world = new QQMoteWorld(ctx) as unknown as {
      groupNames: Map<string, string>;
      syncScopesToBot: () => void;
      observeGroupEvent: (gid: string, raw: Record<string, unknown>) => void;
    };
    const syncSpy = vi.spyOn(world, 'syncScopesToBot').mockImplementation(() => undefined);
    world.groupNames.set('1132585943', '文明不熄之墟（微鱼塘）');
    world.observeGroupEvent('1132585943', { post_type: 'message', message_type: 'group', group_id: 1132585943, group_name: '鱼塘' });
    expect(world.groupNames.get('1132585943')).toBe('鱼塘');
    expect(syncSpy).toHaveBeenCalledTimes(1);
  });
});
