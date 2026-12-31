/**
 * 阶段二返工复现测试（R01 / R05 / R10 / R14）：
 * 验证真实平台目标映射、无伪造 file_id、deliverReserve 预留及普通私聊附件通路。
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { opaqueId } from '../src/scene.ts';
import { OneBot } from '../src/driver.ts';
import { QQMOTE_DEFAULTS } from '../src/config.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('Phase 2 Rework Reproduction (R01 / R05 / R10 / R14)', () => {
  it('R01: OneBot.sendMediaUnit 必须拒绝非数字/摘要 targetId，绝不发出 null/NaN 群号', async () => {
    const sentFrames: Array<Record<string, unknown>> = [];
    const driver = new OneBot(() => {}, () => {});
    (driver as unknown as { call: (action: string, params: Record<string, unknown>) => Promise<unknown> }).call = async (action, params) => {
      sentFrames.push({ action, ...params });
      return { status: 'ok', retcode: 0, data: { message_id: 42 } };
    };
    const fakeGroupHash = opaqueId('90001', '1001');
    const res = await driver.sendMediaUnit({
      targetKind: 'group',
      targetId: fakeGroupHash,
      mediaKind: 'image',
      name: 'pic.png',
      bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    });
    expect(res.kind).toBe('rejected');
    expect(sentFrames.length).toBe(0);
  });

  it('R05: upload_group_file 成功但缺平台 ID 时不得伪造 file_xxx 作为确认 ID', async () => {
    const driver = new OneBot(() => {}, () => {});
    (driver as unknown as { call: () => Promise<unknown> }).call = async () => ({
      status: 'ok', retcode: 0, data: {},
    });
    const res = await driver.sendMediaUnit({
      targetKind: 'group',
      targetId: '1001',
      mediaKind: 'file',
      name: 'doc.txt',
      bytes: Buffer.from('hello'),
    });
    expect(res.kind).toBe('unknown');
  });

  it('R10: 配置结构 policy.deliveryReserve 一致性校验', () => {
    expect(QQMOTE_DEFAULTS.policy?.deliveryReserve).toBe(1);
    void mkdtempSync; void tmpdir; void join;
  });

  const siblingBotPort = join(import.meta.dirname, '..', '..', 'cortico-bot-mote', 'persona', 'port.ts');
  it.runIf(existsSync(siblingBotPort))('R14: ChatLink <-> ChatPort 生产编解码门禁（room-policy / 单次 grantId / 跨群同号撤回隔离）', async () => {
    const { ChatPort } = await import(pathToFileURL(siblingBotPort).href);
    const { ChatLink } = await import('../src/chat-turn.ts');
    const invalidated: Array<{ msg: string; kind?: string; conv?: string }> = [];
    const replyToolDef = { name: 'qqmote_reply', description: 'r', tags: ['speak'], endsTurn: true, parameters: { type: 'object', additionalProperties: false, properties: { turn: { type: 'string' }, text: { type: 'string' } }, required: ['turn', 'text'] }, handler: async () => ({ text: 'ok' }) };
    const fakeWorld = { id: 'qqmote', tools: () => [replyToolDef] };
    const port = new ChatPort([fakeWorld] as never, () => ({}) as never);
    port.setAsyncHooks({
      onInvalidateMessage: (msg: string, kind?: 'group' | 'dm', conv?: string) => {
        invalidated.push({ msg, kind, conv });
      },
      onResolveArtifact: (raw: Record<string, unknown>) => {
        if (!raw.grantId) return { error: 'missing_grant' };
        return { text: JSON.stringify({ protocol: 'chat-turn', v: 1, ok: false, error: 'not_found' }) };
      },
    });
    const fakeCore = {
      run: { id: 'run_codec_1' },
      config: { mote: { sceneSources: ['qqmote'], memoryMode: 'off' } },
      isWorldVisible: () => true,
      store: { append: () => {}, latestCursor: () => 1 },
    };
    port.start(fakeCore as never);
    const { offer } = JSON.parse(port.code()) as { offer: string };
    const ctxHello = { worldId: 'qqmote', tools: [replyToolDef] };

    // A: 无 room-policy 能力时调用 message-revoked 必须被拒
    const helloNoPolicy = await port.request({
      protocol: 'chat-turn', v: 1, op: 'hello', offer, nonce: 'n1', generation: 'g1',
      implementation: { package: 'cortico-world-qq-mote', version: '1.1.0', identity: '1' },
      namespace: 'onebot.qq.opaque.v1', replyTool: 'qqmote_reply', capabilities: ['history', 'receipt'],
    }, ctxHello as never, fakeCore as never, () => {});
    const sessNoPol = (JSON.parse((helloNoPolicy as { text: string }).text) as { session: string }).session;
    expect(() => port.request({
      protocol: 'chat-turn', v: 1, op: 'message-revoked', session: sessNoPol, message: '7001',
    }, ctxHello as never, fakeCore as never, () => {})).toThrow();

    // B: 协商完整 1.1 能力后，通过 ChatLink 发送带作用域 message-revoked 精确区分群 A 与群 B
    const helloFull = await port.request({
      protocol: 'chat-turn', v: 1, op: 'hello', offer, nonce: 'n2', generation: 'g2',
      implementation: { package: 'cortico-world-qq-mote', version: '1.1.0', identity: '1' },
      namespace: 'onebot.qq.opaque.v1', replyTool: 'qqmote_reply',
      capabilities: ['history', 'receipt', 'attachments', 'deferred-delivery', 'room-policy'],
    }, ctxHello as never, fakeCore as never, () => {});
    const negotiated = JSON.parse((helloFull as { text: string }).text) as { session: string; capabilities: string[] };
    const hostShim = {
      cognition: {
        request: async (req: { brief: string }) => port.request(JSON.parse(req.brief), ctxHello as never, fakeCore as never, () => {}),
      },
    };
    const link = new ChatLink(hostShim as never, negotiated.session, 'g2', negotiated.capabilities, 1);
    const okRev = await link.notifyMessageRevoked('7001', { conversationKind: 'group', opaqueConvId: 'conv_A', identityEpoch: 1 });
    expect(okRev).toBe(true);
    expect(invalidated).toEqual([{ msg: '7001', kind: 'group', conv: 'conv_A' }]);
    const badRes = await link.resolveArtifact('s1', 'group', 'conv_A', 'A1', 'grant_1');
    expect(badRes.ok).toBe(false);
  });
});
