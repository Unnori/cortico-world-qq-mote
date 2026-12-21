import { expect, it } from 'vitest';
import { coerceGroupValues, readGroupValues } from 'cortico/core/config-schema.ts';
import { CORE_DEFAULTS } from 'cortico/core/config.ts';
import { connection, limitsConfigGroup, qqmoteConfigGroup, resolveStickerConfig, type Limits } from '../src/config.ts';
import { ChatLimits, fingerprint, WakeBudget } from '../src/limits.ts';
import { normalize } from '../src/normalize.ts';
import definition from '../src/index.ts';
import zh from '../src/locales/zh.json' with { type: 'json' };

const base = Date.parse('2026-12-13T10:00:00+08:00');
const settings = definition.defaults().limits;
function session(patch: Partial<Limits> = {}, timezone = 'Asia/Shanghai') {
  let notices = 0;
  const guard = new ChatLimits({ ...settings, ...patch }, timezone, () => { notices++; });
  function wake(seconds: number, id = 'actor', digest?: string) {
    const now = base + seconds * 1000;
    const denied = guard.check(id, digest, now);
    if (denied) return denied;
    guard.delivered(id, digest, now);
  }
  return { guard, wake, notices: () => notices };
}

it('keeps sticker tagging at four by default and accepts the same 1–10 range in the host and local config', () => {
  const group = qqmoteConfigGroup(zh);
  const key = 'worlds.qqmote.stickers.autoTag.batchSize';
  const config = { ...CORE_DEFAULTS, worlds: { qqmote: definition.defaults() } };
  expect(readGroupValues(config, group)[key]).toBe(4);
  expect(resolveStickerConfig({ enabled: true }).autoTag.batchSize).toBe(4);
  expect(group.schema.properties[key]).toMatchObject({ 'x-hot': true, description: zh.stickersAutoTagBatchSizeHint });
  for (const batchSize of [1, 4, 5, 6, 10]) {
    expect(coerceGroupValues(group, { [key]: batchSize })).toEqual({ values: { [key]: batchSize } });
    expect(resolveStickerConfig({ enabled: true, autoTag: { batchSize } }).autoTag.batchSize).toBe(batchSize);
  }
  // Cortico normalizes integer fields before range checks; direct config must already be integral.
  expect(coerceGroupValues(group, { [key]: 1.5 })).toEqual({ values: { [key]: 1 } });
  expect(() => resolveStickerConfig({ enabled: true, autoTag: { batchSize: 1.5 } })).toThrow(/1–10/);
  for (const batchSize of [0, 11, NaN]) {
    expect(coerceGroupValues(group, { [key]: batchSize })).toHaveProperty('error');
    expect(() => resolveStickerConfig({ enabled: true, autoTag: { batchSize } })).toThrow(/1–10/);
  }
});

it('round-trips the per-deployment settings through the host schema and rejects invalid local overrides', () => {
  const cfg = { ...definition.defaults(), wsUrl: 'ws://127.0.0.1:15000', groupIds: '404' };
  const group = limitsConfigGroup(zh);
  const config = { ...CORE_DEFAULTS, worlds: { qqmote: cfg } };
  const values = readGroupValues(config, group);
  expect(coerceGroupValues(group, values)).toEqual({ values });
  for (const [key, value] of Object.entries(settings)) expect(values[`worlds.qqmote.limits.${key}`]).toBe(value);
  expect(coerceGroupValues(group, { 'worlds.qqmote.limits.maxDaily': -1 })).toHaveProperty('error');
  expect(() => connection(cfg)).not.toThrow();
  for (const patch of [{ minIntervalSec: NaN }, { backoffMaxSec: 10 }, { resetHour: 24 }, { maxPer180Sec: 0 }]) {
    expect(() => connection({ ...cfg, limits: { ...settings, ...patch } })).toThrow();
  }
  cfg.limits.maxDaily = 50;
  expect(definition.defaults().limits.maxDaily).toBe(0);
});

it('keeps the original admission times for slow and out-of-order replies across channels', () => {
  const budget = new WakeBudget({ ...settings, maxGlobalPer5Sec: 1, maxGlobalPerMinute: 2 });
  expect(budget.reserve('slow', base)).toBe(true);
  budget.submitted('slow', base);
  expect(budget.full(base + 4999)).toBe(true);
  expect(budget.reserve('fast', base + 5000)).toBe(true);
  budget.submitted('fast', base + 5000);
  budget.settle('fast', base + 5000);
  budget.settle('slow', base);
  expect(budget.full(base + 59_999)).toBe(true);
  expect(budget.full(base + 60_000)).toBe(false);
});

it('grants a single quick follow-up; merely checking, repeating and hitting the gap spend no allowance', () => {
  const { guard, wake } = session();
  expect(wake(0, 'a', 'question')).toBeUndefined();
  expect(wake(1, 'b', 'question')).toBe('repeat');
  expect(guard.check('a', 'follow', base + 1000)).toBeUndefined();
  expect(wake(1, 'a', 'follow')).toBeUndefined();
  expect(wake(6, 'a')).toBe('gap');
  expect(wake(10.999, 'a')).toBe('gap');
  expect(wake(11, 'a')).toBeUndefined();
  expect(wake(12, 'a')).toBeUndefined();
  expect(wake(59.999, 'b', 'question')).toBe('repeat');
  expect(wake(60, 'b', 'question')).toBeUndefined();
  expect(guard.stats.wakes).toBe(5);
});

it('applies both personal windows; strikes double to the cap, then reset independently of the long window', () => {
  const { wake } = session();
  for (let i = 0; i < 5; i++) expect(wake(i * 20)).toBeUndefined();
  expect(wake(100)).toBe('short');
  expect(wake(129.999)).toBe('cooldown');
  expect(wake(130)).toBe('short');
  expect(wake(189.999)).toBe('cooldown');
  expect(wake(190)).toBeUndefined();
  const long = session({ maxPer40Minutes: 1 });
  expect(long.wake(0)).toBeUndefined();
  let at = 20;
  for (const delay of [30, 60, 120, 240, 300, 300]) {
    expect(long.wake(at)).toBe('long');
    expect(long.wake(at + delay - 0.001)).toBe('cooldown');
    at += delay;
  }
  at += 900;
  expect(long.wake(at)).toBe('long');
  expect(long.wake(at + 29.999)).toBe('cooldown');
  expect(long.wake(at + 30)).toBe('long');
  expect(long.wake(2400)).toBeUndefined();
  const steady = session();
  for (let i = 0; i < 20; i++) expect(steady.wake(100 * i)).toBeUndefined();
  expect(steady.wake(2000)).toBe('long');
  expect(steady.wake(2400)).toBeUndefined();
});

it('uses distinct 5 s, 60 s and 600 s sliding cutoffs, even across people', () => {
  const { wake, guard } = session({ maxGlobalPer5Sec: 2, maxGlobalPerMinute: 8, maxGroupPer10Minutes: 12 });
  for (const s of [0, 5, 10, 15]) {
    expect(wake(s, `a${s}`)).toBeUndefined();
    expect(wake(s, `b${s}`)).toBeUndefined();
    expect(wake(s + 4.999, 'c')).toBe('burst');
  }
  expect(wake(59.999, 'c')).toBe('minute');
  for (const s of [60, 65, 70, 75]) expect(wake(s, `u${s}`)).toBeUndefined();
  expect(wake(599.999, 'c')).toBe('group');
  expect(wake(600, 'c')).toBeUndefined();
  expect(guard.stats.wakes).toBe(13);
});

it('resets daily at local 08:00, once per person, including spring and autumn clock changes', () => {
  for (const date of ['2026-03-08T08:00:00-04:00', '2026-11-01T08:00:00-05:00']) {
    const { wake, notices } = session({ maxDaily: 1 }, 'America/New_York');
    const reset = (Date.parse(date) - base) / 1000;
    expect(wake(reset - 12 * 3600)).toBeUndefined();
    expect(wake(reset - 3600)).toBe('daily');
    expect(wake(reset - 3599, 'other')).toBeUndefined();
    expect(wake(reset - 0.001)).toBe('daily');
    expect(notices()).toBe(1);
    expect(wake(reset)).toBeUndefined();
    expect(wake(reset + 30)).toBe('daily');
    expect(notices()).toBe(2);
  }
});

it('counts actual send attempts in the separate send window and never grants a slot while backing off', () => {
  const { guard, wake } = session();
  for (let i = 0; i < 12; i++) expect(guard.claimSend(base + i)).toBe(true);
  expect(guard.claimSend(base + 299999)).toBe(false);
  expect(wake(299.999)).toBe('send');
  guard.backoff = true;
  expect(guard.claimSend(base + 300000)).toBe(false);
  expect(wake(300)).toBe('backoff');
  guard.backoff = false;
  expect(guard.claimSend(base + 300000)).toBe(true);
  expect(guard.stats).toMatchObject({ attempts: 13, confirmed: 0, wakes: 0 });
});

function line(value: string, target?: string, reply?: string) {
  const message = [
    ...(reply ? [{ type: 'reply', data: { id: reply } }] : []),
    { type: 'at', data: { qq: '500' } },
    ...(target ? [{ type: 'at', data: { qq: target } }] : []),
    { type: 'text', data: { text: value } },
  ];
  return normalize({ post_type: 'message', message_type: 'group', group_id: 40, user_id: 50, message_id: 1,
    time: base / 1000, message }, '40', '500')!;
}

it('compares complete short sentences without collapsing numbers, symbols, mention targets or quotes', () => {
  const fp = (...args: Parameters<typeof line>) => fingerprint(line(...args));
  expect(fp(' Ｃ＋＋   17！')).toBe(fp('C++ 17'));
  const prefix = '我有一个可能非常复杂的技术问题想问你';
  const values = [fp(`${prefix}编译`), fp(`${prefix}链接`), fp('C++ 17'), fp('C++ 20'), fp('C 17'),
    fp('1+2'), fp('1-2'), fp('看看', '44'), fp('看看', '45'), fp('看看', '45', '7'), fp('看看', '45', '8')];
  expect(new Set(values).size).toBe(values.length);
  expect(fp('𠮷'.repeat(80))).toBeDefined();
  for (const value of ['', '啊', '很'.repeat(81), '长'.repeat(901), 'token=private']) expect(fp(value)).toBeUndefined();
});

it('keeps conflict detection opt-in, bounded to model-reported skips, and rechecks a pending send', () => {
  for (const enabled of [false, true]) {
    const { guard, wake } = session({ muteOnConflict: enabled });
    guard.recordConflict(base);
    guard.recordConflict(base + 300000);
    guard.recordConflict(base + 300001);
    expect(guard.allowsSticker(base + 300002)).toBe(true);
    expect(wake(301)).toBeUndefined();
    guard.recordConflict(base + 302000);
    expect(guard.allowsSticker(base + 302001)).toBe(!enabled);
    expect(guard.claimSend(base + 302001)).toBe(!enabled);
    expect(wake(901.999)).toBe(enabled ? 'conflict' : undefined);
    expect(wake(902)).toBeUndefined();
  }
});
