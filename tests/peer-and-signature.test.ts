import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { ArchiveStore } from '../src/archive.ts';
import {
  matchSharedBotPeer, resolveSharedBotPeers, resolveSignatureConfig, safeSharedBotPeers,
  serializeSharedBotPeers, SIGNATURE_DEFAULTS,
} from '../src/config.ts';
import type { Line } from '../src/normalize.ts';
import { SceneBuffer } from '../src/scene.ts';
import { applySignature, isAllowedRemoteSignatureUrl, isPublicAddress } from '../src/signature.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function makeLine(patch: Partial<Line> = {}): Line {
  return {
    id: '1001',
    atMs: Date.now(),
    sender: '12345678',
    label: '测试共号',
    parts: ['你好呀'],
    called: false,
    mention: false,
    intact: true,
    ...patch,
  };
}

it('parses and validates sharedBotPeers rules and only tags messages that match Bot markers', () => {
  const rules = resolveSharedBotPeers([
    { userId: '2000001', botName: '同伴Bot', markers: ['~TAIL~', '[BOT]'], matchActionPrefix: false },
    { userId: '2000002', markers: [], matchActionPrefix: true },
  ]);
  expect(rules).toHaveLength(2);
  const serialized = serializeSharedBotPeers(rules);
  const map = safeSharedBotPeers(serialized);

  // Bot tail matches -> returns botName
  expect(matchSharedBotPeer(makeLine({ sender: '2000001', parts: ['欢迎新人 ~TAIL~'] }), map)).toBe('同伴Bot');
  // No marker gives no evidence about the operator.
  expect(matchSharedBotPeer(makeLine({ sender: '2000001', parts: ['今天午饭吃什么'] }), map)).toBeUndefined();
  // Action prefix rule matches leading bracketed action only
  expect(matchSharedBotPeer(makeLine({ sender: '2000002', parts: ['（耳朵一抖）叫我干嘛'] }), map)).toBe('Bot');
  expect(matchSharedBotPeer(makeLine({ sender: '2000002', parts: ['普通聊天没有括号起手'] }), map)).toBeUndefined();

  // Validation guards
  expect(() => resolveSharedBotPeers([{ userId: 'bad', markers: ['x'] }])).toThrow();
  expect(() => resolveSharedBotPeers([{ userId: '10001', markers: [] }])).toThrow();
  expect(() => resolveSharedBotPeers([
    { userId: '10001', markers: ['a'] },
    { userId: '10001', markers: ['b'] },
  ])).toThrow();
});

it('keeps peer-bot provenance in metadata without annotating chat or search results', () => {
  const now = Date.now();
  const buf = new SceneBuffer('Asia/Shanghai');
  const botLine = makeLine({
    id: 'm1', sender: '2000001', label: '共号', atMs: now - 2000,
    parts: ['欢迎新人 ~TAIL~'], ignored: true, peerBot: '同伴Bot', sharedPeer:true,
  });
  const trigger = makeLine({
    id: 'm2', sender: '3000001', label: '群友甲', atMs: now,
    parts: ['@你 刚才那句是谁发的'], mention: true,
  });
  buf.accept(botLine, now);
  buf.accept(trigger, now);

  const snap = buf.snapshot(trigger, 'mention', 'turn-peer', 'scope01', now);
  expect(snap).toBeDefined();
  expect(snap!.text).toContain('p2: "欢迎新人 ~TAIL~"');
  expect(snap!.scene.lines[0].provenance).toBe('peer-bot');
  expect(snap!.scene.lines[1].provenance).toBe('direct');

  // Verify archive flags, peer-bot filtering and ignored pX mapping.
  const dir = mkdtempSync(join(tmpdir(), 'qqm-peer-arch-'));
  dirs.push(dir);
  const archive = new ArchiveStore(dir, 'Asia/Shanghai');
  const scope = 'a'.repeat(32);
  archive.appendMessage(scope, '10001', botLine);
  // Unmatched messages stay in the digest under the same account.
  archive.appendMessage(scope, '10001', makeLine({
    id: 'h-shared', sender: '2000001', label: '共号', atMs: now - 1000, parts: ['我真人刚下课准备吃饭'], sharedPeer:true,
  }));
  // Pure ignored third-party Bot (ignored=true, no peerBot) -> gets pX so bot-mote's per-card allowAutoMemory controls it!
  archive.appendMessage(scope, '10001', makeLine({
    id: 'b-ignored', sender: '4000001', label: '问问', atMs: now - 500, parts: ['今天天气不错喵'], ignored: true,
  }));
  for (let i = 0; i < 6; i++) {
    archive.appendMessage(scope, '10001', makeLine({
      id: `h${i}`, sender: '3000001', label: '群友甲', atMs: now + i * 1000, parts: [`普通消息${i}`],
    }));
  }
  // Trailing peer-bot message -> must be skipped from text but consumed by cursor
  archive.appendMessage(scope, '10001', makeLine({
    id: 'm-tail-bot', sender: '2000001', label: '共号', atMs: now + 8000,
    parts: ['自动报时 ~TAIL~'], ignored: true, peerBot: '同伴Bot',
  }));
  archive.appendMessage(scope, '10001', makeLine({ id: 'end', atMs: now + 9000, parts: ['[图片]'] }));
  const batch = archive.pendingBatch(scope, { batchMessages: 120, intervalMin: 180, maxPerDay: 6, force: true, nowMs: now + 10_000 });
  expect(batch).toBeDefined();
  // Peer-bot lines are completely stripped from digest text
  expect(batch!.text).not.toContain('欢迎新人 ~TAIL~');
  expect(batch!.text).not.toContain('自动报时 ~TAIL~');
  expect(batch!.text).not.toContain('[疑似Bot]');
  expect(archive.quotedLine(scope,'m1','90001')).toMatchObject({sharedPeer:true,peerBot:'Bot',intact:false});
  expect(archive.searchMessages(scope,{query:'欢迎新人'})).toContain('共号: 欢迎新人');
  expect(archive.searchMessages(scope,{speaker:'共号'})).toContain('共号: 我真人刚下课准备吃饭');
  expect(batch!.text).toContain('我真人刚下课准备吃饭');
  expect(batch!.people.some(p => p.label === '共号' && p.externalId === '2000001' && p.sharedPeer)).toBe(true);
  // Ignored third-party Bot gets pX so bot-mote per-card allowAutoMemory decides whether to record
  expect(batch!.people.some(p => p.label === '问问' && p.externalId === '4000001')).toBe(true);
  // Recording the digest advances past trailing peer-bot lines -> 0 undigested left
  archive.recordDigest(scope, '10001', batch!.lastRowId, batch!.fromMs, batch!.toMs, batch!.msgCount, '摘要', now + 10_000, false);
  expect(archive.undigestedCount(scope)).toBe(0);
  archive.close();
});

it('applies mechanical signature across static, random, template, DM toggle, dedup, and safe remote fetch fallback', async () => {
  // Disabled -> verbatim
  expect(await applySignature('你好', { ...SIGNATURE_DEFAULTS }, { isDm: false, timezone: 'Asia/Shanghai' })).toBe('你好');

  // Static suffix + dedup
  const sufCfg = resolveSignatureConfig({ enabled: true, position: 'suffix', mode: 'static', text: '★', separator: 'space' });
  expect(await applySignature('晚上好', sufCfg, { isDm: false, timezone: 'Asia/Shanghai' })).toBe('晚上好 ★');
  expect(await applySignature('晚上好★', sufCfg, { isDm: false, timezone: 'Asia/Shanghai' })).toBe('晚上好★');
  // DM skipped when applyToDm is false
  expect(await applySignature('私聊你好', sufCfg, { isDm: true, timezone: 'Asia/Shanghai' })).toBe('私聊你好');

  // Prefix + newline + DM enabled
  const preCfg = resolveSignatureConfig({ enabled: true, position: 'prefix', mode: 'static', text: '[猫猫播报]', separator: 'newline', applyToDm: true });
  expect(await applySignature('明天晴天', preCfg, { isDm: true, timezone: 'Asia/Shanghai' })).toBe('[猫猫播报]\n明天晴天');

  // Random multi-line pool
  const randCfg = resolveSignatureConfig({ enabled: true, position: 'suffix', mode: 'random', text: '喵~\n咕~\n呜~', separator: 'space' });
  expect(await applySignature('收到', randCfg, { isDm: false, timezone: 'Asia/Shanghai', rng: () => 0.5 })).toBe('收到 咕~');

  // Template with timezone clock + inline pick
  const fixedMs = Date.parse('2026-12-15T06:30:00Z'); // 14:30 Asia/Shanghai (Tuesday = 周二)
  const tplCfg = resolveSignatureConfig({
    enabled: true, position: 'suffix', mode: 'template',
    text: '· {{ymd}} {{time}} {{weekday}} {{pick:喵|咕}}', separator: 'space',
  });
  expect(await applySignature('报时', tplCfg, { isDm: false, timezone: 'Asia/Shanghai', nowMs: fixedMs, rng: () => 0.0 })).toBe(
    '报时 · 2026-12-15 14:30 周二 喵',
  );

  // Remote URL validation
  expect(isAllowedRemoteSignatureUrl('https://v1.hitokoto.cn/?encode=text')).toBe(true);
  expect(isAllowedRemoteSignatureUrl('http://127.0.0.1:8080/sig')).toBe(true);
  expect(isAllowedRemoteSignatureUrl('http://example.com/insecure')).toBe(false);
  expect(() => resolveSignatureConfig({ enabled: true, remoteUrl: 'http://example.com/insecure' })).toThrow();

  // Remote JSON fetch success + silent fallback on failure
  const remoteCfg = resolveSignatureConfig({
    enabled: true, position: 'suffix', mode: 'template', text: '「{{remote}}」', separator: 'space',
    remoteUrl: 'https://quote.example/api',
  });
  const okFetch = (async () => new Response(JSON.stringify({ hitokoto: '人间值得' }), {
    status: 200, headers: { 'content-type': 'application/json' },
  })) as typeof fetch;
  expect(await applySignature('晚安', remoteCfg, { isDm: false, timezone: 'Asia/Shanghai', fetchImpl: okFetch })).toBe('晚安 「人间值得」');

  const failFetch = (async () => { throw new Error('network down'); }) as typeof fetch;
  expect(await applySignature('晚安', remoteCfg, { isDm: false, timezone: 'Asia/Shanghai', fetchImpl: failFetch })).toBe('晚安');
});

it('blocks SSRF targets (private IPs, credentials, non-443 public ports, DNS rebinding) and disables redirects on remote signature fetches', async () => {
  // Public vs private IP classification
  expect(isPublicAddress('1.1.1.1')).toBe(true);
  expect(isPublicAddress('2606:4700:4700::1111')).toBe(true);
  for (const priv of [
    '127.0.0.1', '127.0.0.2', '10.0.0.1', '172.16.0.1', '192.168.1.1',
    '169.254.169.254', '100.64.0.1', '0.0.0.0',
    '::1', 'fe80::1', 'fc00::1', 'fd12::1', '::ffff:127.0.0.1', '2001:db8::1',
  ]) {
    expect(isPublicAddress(priv)).toBe(false);
  }

  // URL gate blocks internal IP literals, credentials, non-443 public ports, and non-HTTPS public URLs
  for (const badUrl of [
    'https://169.254.169.254/latest/meta-data',
    'https://10.0.0.1/sig',
    'https://172.16.0.1/sig',
    'https://192.168.1.1/sig',
    'https://100.64.0.1/sig',
    'https://127.0.0.2/sig',
    'https://0.0.0.0/sig',
    'https://[fe80::1]/sig',
    'https://[fc00::1]/sig',
    'https://[::ffff:127.0.0.1]/sig',
    'https://[2001:db8::1]/sig',
    'https://user:pass@v1.hitokoto.cn/sig',
    'https://v1.hitokoto.cn:8443/sig',
  ]) {
    expect(isAllowedRemoteSignatureUrl(badUrl)).toBe(false);
  }

  const remoteCfg = resolveSignatureConfig({
    enabled: true, position: 'suffix', mode: 'template', text: '「{{remote}}」', separator: 'space',
    remoteUrl: 'https://rebind.example/sig',
  });

  // DNS resolving to cloud metadata or mixed public+loopback must abort BEFORE calling fetchImpl
  let fetchCalled = 0;
  const spyFetch = (async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    fetchCalled++;
    expect(init?.redirect).toBe('error');
    expect(init?.credentials).toBe('omit');
    expect(init?.referrerPolicy).toBe('no-referrer');
    return new Response('清风徐来', { status: 200, headers: { 'content-type': 'text/plain' } });
  }) as typeof fetch;

  expect(await applySignature('你好', remoteCfg, {
    isDm: false, timezone: 'Asia/Shanghai', fetchImpl: spyFetch,
    lookupImpl: async () => [{ address: '169.254.169.254', family: 4 }],
  })).toBe('你好');
  expect(fetchCalled).toBe(0);

  expect(await applySignature('你好', remoteCfg, {
    isDm: false, timezone: 'Asia/Shanghai', fetchImpl: spyFetch,
    lookupImpl: async () => [{ address: '1.1.1.1', family: 4 }, { address: '127.0.0.1', family: 4 }],
  })).toBe('你好');
  expect(fetchCalled).toBe(0);

  // Public DNS resolution succeeds and strictly enforces redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer'
  expect(await applySignature('你好', remoteCfg, {
    isDm: false, timezone: 'Asia/Shanghai', fetchImpl: spyFetch,
    lookupImpl: async () => [{ address: '1.1.1.1', family: 4 }],
  })).toBe('你好 「清风徐来」');
  expect(fetchCalled).toBe(1);
});

it('does not append timezone suffix to the mechanical signature preview text', async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const src = readFileSync(join(import.meta.dirname, '..', 'webui', 'tuning.ts'), 'utf8');
  expect(src).toContain('sigPreview.textContent = fillTemplate(t.tuningSigPreviewSample, { sample });');
  expect(src).not.toMatch(/sigPreview\.textContent[^\n]*snap\.timezone/);
});
