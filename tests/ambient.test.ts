import { describe, expect, it } from 'vitest';
import { AmbientGate } from '../src/ambient.ts';
import { AMBIENT_DEFAULTS, resolveAmbientConfig, type AmbientConfig } from '../src/config.ts';
import type { Line } from '../src/normalize.ts';

const baseNow = Date.parse('2026-12-13T14:00:00+08:00'); // 14:00 local

function mkLine(id: number, sender: string, text: string, atMs = baseNow - 5_000, extra: Partial<Line> = {}): Line {
  return {
    id: String(id),
    atMs,
    sender,
    label: `U${sender}`,
    parts: [text],
    called: false,
    mention: false,
    intact: true,
    ...extra,
  };
}

function livelyChat(now = baseNow, keywordText = '今天这个猫粮打折了'): Line[] {
  return [
    mkLine(1, '101', '大家午饭吃啥', now - 40_000),
    mkLine(2, '102', '刚点了个外卖', now - 30_000),
    mkLine(3, '103', '我也饿了', now - 25_000),
    mkLine(4, '101', '顺便看一眼快递', now - 20_000),
    mkLine(5, '102', keywordText, now - 10_000),
    mkLine(6, '103', '哈哈真的假的', now - 5_000),
  ];
}

describe('AmbientGate 4-layer low-intrusion filter', () => {
  it('rejects malformed hours both on configuration and on live evaluation', () => {
    const cfg = { ...AMBIENT_DEFAULTS, enabled: true, groups: '1001', keywords: '猫粮' };
    const gate = new AmbientGate(() => cfg, 'Asia/Shanghai');
    const chat = livelyChat();
    for (const hours of ['25:00-26:00', '12:60-14:00', '08:00-12:73', '24:00-02:00', '8:00-24:01', 'bad']) {
      cfg.hours = hours;
      expect(() => resolveAmbientConfig(cfg)).toThrow(/活跃时段/);
      expect(gate.evaluate('1001', chat, chat, baseNow)).toEqual({ ok: false, reason: 'invalid-config' });
    }
    cfg.hours = '22:00-6:00';
    expect(gate.evaluate('1001', chat, chat, baseNow)).toEqual({ ok: false, reason: 'quiet-hours' });
    const night = Date.parse('2026-12-13T03:00:00+08:00');
    expect(gate.evaluate('1001', livelyChat(night), livelyChat(night), night).ok).toBe(true);
    for (const hours of [' ', '0:00-24:00']) {
      cfg.hours = hours;
      expect(gate.evaluate('1001', chat, chat, baseNow).ok).toBe(true);
    }
  });

  it('enforces enable flag, group whitelist, active hours, and owner quiet window', () => {
    let cfg: AmbientConfig = { ...AMBIENT_DEFAULTS, enabled: false, groups: '1001', keywords: '猫粮', fallbackChance: 0 };
    const gate = new AmbientGate(() => cfg, 'Asia/Shanghai', () => 0.99);
    const chat = livelyChat();

    expect(gate.evaluate('1001', chat, chat, baseNow)).toEqual({ ok: false, reason: 'disabled' });

    cfg = { ...cfg, enabled: true };
    expect(gate.evaluate('2002', chat, chat, baseNow)).toEqual({ ok: false, reason: 'group-not-enabled' });

    // Outside active hours (03:00 local vs 10:00-23:00)
    const night = Date.parse('2026-12-13T03:00:00+08:00');
    const nightChat = livelyChat(night);
    expect(gate.evaluate('1001', nightChat, nightChat, night)).toEqual({ ok: false, reason: 'quiet-hours' });

    // Owner spoke recently -> suppressed for ownerQuietSec
    gate.observe('1001', mkLine(99, 'shared:900', '我来回一下', baseNow - 10_000, { shared: true }), baseNow - 10_000);
    expect(gate.evaluate('1001', chat, chat, baseNow)).toEqual({ ok: false, reason: 'owner-recent' });

    // After ownerQuietSec (120s) passes, keyword matches cleanly
    const later = baseNow + 130_000;
    const laterChat = livelyChat(later);
    expect(gate.evaluate('1001', laterChat, laterChat, later)).toEqual({ ok: true, anchor: 'keyword' });
  });

  it('requires chat heat and skips media-only triggers while delegating topic mood judgment to the model', () => {
    const cfg: AmbientConfig = {
      ...AMBIENT_DEFAULTS, enabled: true, groups: '1001', keywords: '猫粮', fallbackChance: 0,
      minSpeakers: 3, minMessages: 6,
    };
    const gate = new AmbientGate(() => cfg, 'Asia/Shanghai', () => 0.99);

    // Only 2 speakers -> low-heat
    const twoSpeakers = [
      mkLine(1, '101', '猫粮', baseNow - 20_000),
      mkLine(2, '102', '好', baseNow - 15_000),
      mkLine(3, '101', '再看看', baseNow - 10_000),
      mkLine(4, '102', '行', baseNow - 8_000),
      mkLine(5, '101', '下单', baseNow - 5_000),
      mkLine(6, '102', '冲', baseNow - 2_000),
    ];
    expect(gate.evaluate('1001', twoSpeakers, twoSpeakers, baseNow)).toEqual({ ok: false, reason: 'low-heat' });

    // No dead keyword pre-veto on mood or stack traces; model decides via qqmote_skip vs qqmote_reply
    const sadChat = livelyChat(baseNow, '猫粮买错了我好抑郁今天被裁员了');
    expect(gate.evaluate('1001', sadChat, sadChat, baseNow)).toEqual({ ok: true, anchor: 'keyword' });

    const errorChat = livelyChat(baseNow, '猫粮 Error: ECONNREFUSED at foo.ts:12:4');
    expect(gate.evaluate('1001', errorChat, errorChat, baseNow)).toEqual({ ok: true, anchor: 'keyword' });

    // Media-only placeholder trigger is skipped so ambient never fires blind on "[图片]"
    const mediaTriggerChat = [...livelyChat(baseNow), mkLine(7, '103', '[图片]', baseNow - 1_000)];
    expect(gate.evaluate('1001', mediaTriggerChat, mediaTriggerChat, baseNow)).toEqual({ ok: false, reason: 'media-only-trigger' });
  });

  it('uses fallbackChance when no keyword matches, and enforces silent cooldown + active-wake grace', () => {
    const cfg: AmbientConfig = {
      ...AMBIENT_DEFAULTS, enabled: true, groups: '1001', keywords: '猫粮', fallbackChance: 20, silentCooldownMin: 10,
    };
    let roll = 0.5;
    const gate = new AmbientGate(() => cfg, 'Asia/Shanghai', () => roll);
    const chat = livelyChat(baseNow, '今天天气真不错');

    expect(gate.evaluate('1001', chat, chat, baseNow)).toEqual({ ok: false, reason: 'chance-skip' });
    roll = 0.1;
    expect(gate.evaluate('1001', chat, chat, baseNow)).toEqual({ ok: true, anchor: 'heat' });

    // Silent evaluation starts 10-minute silent cooldown
    gate.recordOutcome('1001', baseNow, false);
    expect(gate.evaluate('1001', chat, chat, baseNow + 60_000)).toEqual({ ok: false, reason: 'silent-cooldown' });
    const afterSilent = baseNow + 11 * 60_000;
    expect(gate.evaluate('1001', livelyChat(afterSilent, '天气'), livelyChat(afterSilent, '天气'), afterSilent))
      .toEqual({ ok: true, anchor: 'heat' });

    // Direct wake starts 10-minute grace period
    gate.onDirectWake('1001', afterSilent);
    expect(gate.evaluate('1001', livelyChat(afterSilent + 60_000, '天气'), livelyChat(afterSilent + 60_000, '天气'), afterSilent + 60_000))
      .toEqual({ ok: false, reason: 'recent-direct-wake' });
  });

  it('doubles cooldown when ignored, resets streak on followup, caps daily replies, and leaves unrelated complaints to the model', () => {
    const cfg: AmbientConfig = {
      ...AMBIENT_DEFAULTS, enabled: true, groups: '1001', keywords: '猫粮', fallbackChance: 0,
      cooldownMin: 30, maxPerDay: 2,
    };
    const gate = new AmbientGate(() => cfg, 'Asia/Shanghai', () => 0.99);

    // 1st ambient reply at 14:00, nobody follows up within 3 min -> ignoredStreak becomes 1 -> 60 min cooldown!
    gate.recordOutcome('1001', baseNow, true);
    const at40m = baseNow + 40 * 60_000;
    expect(gate.evaluate('1001', livelyChat(at40m), livelyChat(at40m), at40m)).toEqual({ ok: false, reason: 'cooldown' });
    const at65m = baseNow + 65 * 60_000;
    expect(gate.evaluate('1001', livelyChat(at65m), livelyChat(at65m), at65m)).toEqual({ ok: true, anchor: 'keyword' });

    // 2nd ambient reply at 15:05 -> hits daily cap (2)
    gate.recordOutcome('1001', at65m, true);
    // Someone engages within 3 min -> resets ignoredStreak
    gate.onDirectWake('1001', at65m + 30_000);
    const at140m = at65m + 75 * 60_000;
    expect(gate.evaluate('1001', livelyChat(at140m), livelyChat(at140m), at140m)).toEqual({ ok: false, reason: 'daily-cap' });

    // Next day resets daily cap
    const nextDay = Date.parse('2026-12-14T14:00:00+08:00');
    expect(gate.evaluate('1001', livelyChat(nextDay), livelyChat(nextDay), nextDay)).toEqual({ ok: true, anchor: 'keyword' });
    gate.recordOutcome('1001', nextDay, true);

    // An unrelated complaint must not suppress later evaluations
    gate.observe('1001', mkLine(500, '104', '楼上装修好吵', nextDay + 30_000), nextDay + 30_000);
    const nextDayLater = nextDay + 120 * 60_000;
    expect(gate.evaluate('1001', livelyChat(nextDayLater), livelyChat(nextDayLater), nextDayLater))
      .toEqual({ ok: true, anchor: 'keyword' });

    // Next day is eligible too
    const thirdDay = Date.parse('2026-12-15T14:00:00+08:00');
    expect(gate.evaluate('1001', livelyChat(thirdDay), livelyChat(thirdDay), thirdDay)).toEqual({ ok: true, anchor: 'keyword' });
  });

  it('excludes ignored users from ambient heat, triggers, keyword bait, and engagement', () => {
    const cfg: AmbientConfig = {
      ...AMBIENT_DEFAULTS, enabled: true, groups: '1001', keywords: '猫粮', fallbackChance: 0,
      minSpeakers: 2, minMessages: 4,
    };
    const gate = new AmbientGate(() => cfg, 'Asia/Shanghai', () => 0.99);

    // 1. Trigger sent by an ignored bot -> rejected immediately
    const botTrigger = [...livelyChat(baseNow), mkLine(90, '88001', '猫粮打折了', baseNow - 1_000, { ignored: true })];
    expect(gate.evaluate('1001', botTrigger, botTrigger, baseNow)).toEqual({ ok: false, reason: 'ignored-trigger' });

    // 2. Two ignored bots chatting cannot create chat heat
    const botChat = [
      mkLine(1, '88001', '猫粮', baseNow - 20_000, { ignored: true }),
      mkLine(2, '88002', '好耶', baseNow - 15_000, { ignored: true }),
      mkLine(3, '88001', '买买买', baseNow - 10_000, { ignored: true }),
      mkLine(4, '101', '嗯嗯', baseNow - 5_000),
    ];
    expect(gate.evaluate('1001', botChat, botChat, baseNow)).toEqual({ ok: false, reason: 'low-heat' });

    // 3. Keyword mentioned ONLY by an ignored bot does not bait ambient even when humans are chatting
    const botKeywordChat = [
      mkLine(1, '101', '今天天气不错', baseNow - 30_000),
      mkLine(2, '102', '确实挺暖和', baseNow - 25_000),
      mkLine(3, '88001', '猫粮猫粮', baseNow - 20_000, { ignored: true }),
      mkLine(4, '101', '出去走走', baseNow - 10_000),
      mkLine(5, '102', '好主意', baseNow - 5_000),
    ];
    expect(gate.evaluate('1001', botKeywordChat, botKeywordChat, baseNow)).toEqual({ ok: false, reason: 'chance-skip' });

    // 4. Pushback phrase from an ignored bot does not mute ambient for humans
    gate.recordOutcome('1001', baseNow - 60 * 60_000, true);
    gate.observe('1001', mkLine(95, '88001', '别插嘴好吵', baseNow - 60 * 60_000 + 5_000, { ignored: true }), baseNow - 60 * 60_000 + 5_000);
    const later = baseNow + 90 * 60_000;
    expect(gate.evaluate('1001', livelyChat(later), livelyChat(later), later)).toEqual({ ok: true, anchor: 'keyword' });
  });

  it('adaptively modulates cooldown/chance on engagement or consecutive silence, checks word boundaries, and avoids two-person duets', () => {
    const cfg: AmbientConfig = {
      ...AMBIENT_DEFAULTS, enabled: true, groups: '1001', keywords: 'ai, 猫粮', fallbackChance: 10,
      cooldownMin: 30, silentCooldownMin: 10, minSpeakers: 3, minMessages: 6, maxPerDay: 4,
    };
    let roll = 0.11; // 11 >= 10% base fallbackChance (skipped at baseline, passes at 12.5% after engagement!)
    const gate = new AmbientGate(() => cfg, 'Asia/Shanghai', () => roll);

    // 1. ASCII keyword word-boundary: "email" must NOT trigger keyword "ai", while "AI工具" / "ai 工具" DOES
    const emailChat = livelyChat(baseNow, '我发了一封email过去');
    expect(gate.evaluate('1001', emailChat, emailChat, baseNow)).toEqual({ ok: false, reason: 'chance-skip' });
    const aiChat = livelyChat(baseNow, '最近这个 ai 工具真好用');
    expect(gate.evaluate('1001', aiChat, aiChat, baseNow)).toEqual({ ok: true, anchor: 'keyword' });

    // 2. RoomSense two-person duet avoidance: 2 speakers hold 7/8 messages (87.5%) and 3rd sent only 1 -> skip
    const duetChat = [
      mkLine(1, '101', 'ai 方案一', baseNow - 60_000),
      mkLine(2, '102', '我觉得不行', baseNow - 50_000),
      mkLine(3, '101', '那改参数', baseNow - 40_000),
      mkLine(4, '102', '还是慢', baseNow - 30_000),
      mkLine(5, '101', '换模型呢', baseNow - 20_000),
      mkLine(6, '102', '可以试试', baseNow - 15_000),
      mkLine(7, '103', '路过', baseNow - 10_000),
      mkLine(8, '101', '那我先测', baseNow - 5_000),
    ];
    expect(gate.evaluate('1001', duetChat, duetChat, baseNow)).toEqual({ ok: false, reason: 'two-person-duet' });

    // 3. Natural human follow-up engagement within 45s resets ignoredStreak, tightens cooldown (30m -> 25.5m) & boosts chance (10% -> 12.5%)
    gate.recordOutcome('1001', baseNow, true, 'bot-msg-1');
    gate.observe('1001', mkLine(201, '104', '哈哈确实笑死', baseNow + 20_000), baseNow + 20_000);
    // At +26 min (< 30m base, > 25.5m engaged cooldown), roll=0.11 (11 < 12.5% boosted chance) passes!
    const at26m = baseNow + 26 * 60_000;
    const neutralChat = livelyChat(at26m, '今天天气还行');
    expect(gate.evaluate('1001', neutralChat, neutralChat, at26m)).toEqual({ ok: true, anchor: 'heat' });

    // 4. Consecutive silences step up silentCooldown (1st: 10m, 2nd: 15m)
    gate.recordOutcome('1001', at26m, false);
    const at37m = at26m + 11 * 60_000;
    expect(gate.evaluate('1001', livelyChat(at37m, '天气'), livelyChat(at37m, '天气'), at37m)).toEqual({ ok: true, anchor: 'heat' });
    gate.recordOutcome('1001', at37m, false); // 2nd consecutive silence -> 15 min cooldown!
    const at49m = at37m + 12 * 60_000;
    expect(gate.evaluate('1001', livelyChat(at49m, '天气'), livelyChat(at49m, '天气'), at49m))
      .toEqual({ ok: false, reason: 'silent-cooldown' });
    const at53m = at37m + 16 * 60_000;
    roll = 0.05;
    expect(gate.evaluate('1001', livelyChat(at53m, '天气'), livelyChat(at53m, '天气'), at53m)).toEqual({ ok: true, anchor: 'heat' });
  });
});
