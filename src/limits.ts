import { createHash } from 'node:crypto';
import type { Limits } from './config.ts';
import type { Line } from './normalize.ts';

const MINUTE = 60_000;
const MAX_PEOPLE = 4096;
type Person = {
  wakes: number[];
  quick: number;
  lastAtMs: number;
  strikes: number;
  untilMs: number;
  day: number;
  daily: number;
  notified: boolean;
};

// 完整短句与结构化目标一起比较（纳入发言人维度避免群聊多人互道早安/短问互相误伤）。
export function fingerprint(line: Line, isDm = false): string | undefined {
  if (!line.intact) return;
  const parts = line.parts.map(p => typeof p === 'string'
    ? p.normalize('NFKC').trim().replace(/\s+/gu, ' ') : p);
  const last = parts.at(-1);
  if (typeof last === 'string') parts[parts.length - 1] = last.replace(/[。!?、，,~…]+$/u, '').trimEnd();
  const content = parts.filter(p => typeof p === 'string' && p !== '@你').join('');
  const size = [...content].length;
  const minSize = isDm ? 6 : 2;
  if (size < minSize || size > 80) return;
  return createHash('sha256').update(JSON.stringify([line.sender, line.reply, line.mention, parts.filter(Boolean)])).digest('hex');
}

function prune(times: number[], from: number) {
  while (times.length && times[0] <= from) times.shift();
}

function full(times: number[], max: number, from: number) {
  return times.length >= max && times[times.length - max] > from;
}

/** pushEvent 到结清之间预占名额，防止多个 Core 同时穿过部署滑窗。 */
export class WakeBudget {
  private readonly delivered: number[] = [];
  private readonly pending = new Map<string, number>();
  private readonly readLimits: () => Limits;
  constructor(limitsSource: Limits | (() => Limits)) {
    if (typeof limitsSource === 'function') {
      this.readLimits = limitsSource;
    } else {
      const snap = { ...limitsSource };
      this.readLimits = () => snap;
    }
  }

  full(now: number) {
    const limits = this.readLimits();
    prune(this.delivered, now - MINUTE);
    let free = limits.maxGlobalPer5Sec;
    let minute = this.delivered.length;
    for (const at of this.pending.values()) {
      if (at > now - 5000) free--;
      if (at > now - MINUTE) minute++;
    }
    return free <= 0 || full(this.delivered, free, now - 5000)
      || minute >= limits.maxGlobalPerMinute;
  }

  reserve(turn: string, now: number) {
    if (this.full(now)) return false;
    this.pending.set(turn, Infinity);
    return true;
  }

  // 推理期间按请求发起时间占用滑窗。忙碌重试更新同一份预占，未受理时直接释放。
  submitted(turn: string, now: number) {
    this.pending.set(turn, now);
  }

  settle(turn: string, now?: number) {
    if (!this.pending.delete(turn) || now === undefined) return;
    // 跨群回执可能乱序，滑窗仍以发起时间排序。
    let at = this.delivered.length;
    while (at && this.delivered[at - 1] > now) at--;
    this.delivered.splice(at, 0, now);
  }

  reset() { this.delivered.length = 0; }
}

export type SendBlockReason = 'backoff' | 'conflict' | 'send';
export type SendRejectReason = 'send_limit' | 'conflict' | 'backoff' | 'cancelled' | 'expired' | 'platform_rejected' | 'echo_unavailable';
export type PartialSendReason =
  | 'send_limit'
  | 'cancelled'
  | 'conflict'
  | 'backoff'
  | 'platform_rejected'
  | 'unknown_receipt'
  | 'second_bubble_failed'
  | 'sticker_failed';

export const SEND_BLOCK_TEXT: Readonly<Record<SendBlockReason, string>> = {
  send: '未发送：发送频率已达上限（5 分钟滑窗限流）',
  conflict: '未发送：触发冲突静默保护',
  backoff: '未发送：暂停退避中',
};

export const PARTIAL_REASON_LABEL: Readonly<Record<PartialSendReason, string>> = {
  send_limit: '限流拦截',
  cancelled: '已取消',
  conflict: '触发冲突静默',
  backoff: '暂停退避中',
  platform_rejected: '平台拒绝',
  unknown_receipt: '回执未确认',
  second_bubble_failed: '第二气泡发送失败',
  sticker_failed: '独立表情发送失败',
};

export function blockToRejectReason(reason: SendBlockReason): SendRejectReason {
  return reason === 'send' ? 'send_limit' : reason;
}

export interface SendWindowSnapshot {
  limit: number;
  used: number;
  attempted: number;
  reserved: number;
  remaining: number;
  nextRecoverMs: number | null;
  autoMergeSingleBubble: boolean;
  block?: SendBlockReason;
  lastBlockReason?: string;
  lastBlockAtMs?: number;
  lastPartialReason?: PartialSendReason;
  lastPartialAtMs?: number;
}

export function idleSendWindowSnapshot(limits: Limits): SendWindowSnapshot {
  const limit = limits.maxSendsPer5Minutes;
  return {
    limit,
    used: 0,
    attempted: 0,
    reserved: 0,
    remaining: limit,
    nextRecoverMs: null,
    autoMergeSingleBubble: limit === 1,
  };
}

export interface SendLease {
  readonly granted: number;
  canAttempt(now: number): { ok: true } | { ok: false; reason: SendBlockReason | 'exhausted' };
  beginAttempt(now: number): { ok: true } | { ok: false; reason: SendBlockReason | 'exhausted' };
  shrinkTo(maxTotalSlots: number): void;
  release(): void;
}

/** 一份实例只服务一个账号与群。检查可重复，只有 delivered 和实际发送前各入账一次。 */
export class ChatLimits {
  private readonly readCfg: () => Limits;
  private get cfg(): Limits { return this.readCfg(); }
  private readonly calendar: Intl.DateTimeFormat;
  private readonly people = new Map<string, Person>();
  private readonly echoes = new Map<string, number>();
  private readonly wakes: number[] = [];
  private readonly sends: number[] = [];
  private readonly hits: number[] = [];
  private readonly reservations = new Set<{ count: number }>();
  private mutedUntilMs = 0;
  private lastBlock?: { reason: string; atMs: number };
  private lastPartial?: { reason: PartialSendReason; atMs: number };
  backoff = false;
  readonly stats = { wakes: 0, attempts: 0, confirmed: 0, blocked: 0, pulls: 0 };

  constructor(limitsSource: Limits | (() => Limits), timezone: string, private readonly notify: () => void) {
    if (typeof limitsSource === 'function') {
      this.readCfg = limitsSource;
    } else {
      const snap = { ...limitsSource };
      this.readCfg = () => snap;
    }
    this.calendar = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23',
    });
  }

  notePartial(reason: PartialSendReason, atMs: number) {
    this.lastPartial = { reason, atMs };
  }

  // 用当地日历日期进退一天，夏令时切换时一天未必正好 24 小时。
  private day(now: number) {
    if (!this.cfg.maxDaily) return 0;
    const { year, month, day, hour } = Object.fromEntries(this.calendar.formatToParts(now)
      .map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(year, month - 1, day - Number(hour < this.cfg.resetHour));
  }

  /** Only a validated, single-use skip can report a direct conflict. */
  recordConflict(now: number) {
    if (!this.cfg.muteOnConflict || now < this.mutedUntilMs) return;
    prune(this.hits, now - 5 * MINUTE);
    this.hits.push(now);
    if (this.hits.length >= 3) {
      this.mutedUntilMs = now + 10 * MINUTE;
      this.hits.length = 0;
    }
  }

  get pauseAfterError() { return this.cfg.pauseAfterError; }
  allowsSticker(now: number) {
    return now >= this.mutedUntilMs;
  }

  private reservedCount() {
    let sum = 0;
    for (const r of this.reservations) sum += r.count;
    return sum;
  }

  private activeSendCount(now: number) {
    const from = now - 5 * MINUTE;
    let count = 0;
    for (let i = this.sends.length - 1; i >= 0 && this.sends[i] > from; i--) count++;
    return count;
  }

  private recordAttemptTimestamp(now: number) {
    prune(this.sends, now - 5 * MINUTE);
    let at = this.sends.length;
    while (at > 0 && this.sends[at - 1] > now) at--;
    this.sends.splice(at, 0, now);
    this.stats.attempts++;
  }

  releaseReservations() {
    for (const token of this.reservations) token.count = 0;
    this.reservations.clear();
  }

  reset() {
    this.releaseReservations();
    this.people.clear();
    this.echoes.clear();
    this.wakes.length = this.sends.length = this.hits.length = 0;
    this.mutedUntilMs = 0;
    this.lastBlock = undefined;
    this.lastPartial = undefined;
    Object.assign(this.stats, { wakes: 0, attempts: 0, confirmed: 0, blocked: 0, pulls: 0 });
  }

  private sendBlock(now: number): SendBlockReason | undefined {
    if (this.backoff) return 'backoff';
    if (now < this.mutedUntilMs) return 'conflict';
    if (this.activeSendCount(now) + this.reservedCount() >= this.cfg.maxSendsPer5Minutes) return 'send';
    return undefined;
  }

  sendWindowSnapshot(now: number): SendWindowSnapshot {
    prune(this.sends, now - 5 * MINUTE);
    const limit = this.cfg.maxSendsPer5Minutes;
    const attempted = this.sends.length;
    const reserved = this.reservedCount();
    const used = attempted + reserved;
    const remaining = Math.max(0, limit - used);
    const block: SendBlockReason | undefined = this.backoff
      ? 'backoff'
      : now < this.mutedUntilMs
        ? 'conflict'
        : remaining <= 0
          ? 'send'
          : undefined;
    const recoverIdx = remaining === 0 ? Math.max(0, used - limit) : 0;
    const nextRecoverMs = this.sends.length > recoverIdx
      ? Math.max(0, this.sends[recoverIdx] + 5 * MINUTE - now)
      : null;
    return {
      limit,
      used,
      attempted,
      reserved,
      remaining,
      nextRecoverMs,
      autoMergeSingleBubble: !block && remaining === 1,
      ...(block ? { block } : {}),
      ...(this.lastBlock ? { lastBlockReason: this.lastBlock.reason, lastBlockAtMs: this.lastBlock.atMs } : {}),
      ...(this.lastPartial ? { lastPartialReason: this.lastPartial.reason, lastPartialAtMs: this.lastPartial.atMs } : {}),
    };
  }

  reserveSend(want: number, now: number, opts?: { priority?: 'normal' | 'delivery'; deliveryReserve?: number }):
    | { ok: true; granted: number; lease: SendLease }
    | { ok: false; reason: SendBlockReason } {
    if (this.backoff || now < this.mutedUntilMs) {
      const reason: SendBlockReason = this.backoff ? 'backoff' : 'conflict';
      this.stats.blocked++;
      this.lastBlock = { reason, atMs: now };
      return { ok: false, reason };
    }
    prune(this.sends, now - 5 * MINUTE);
    const limit = this.cfg.maxSendsPer5Minutes;
    const rawReserve = opts?.deliveryReserve ?? 0;
    const effectiveReserve = opts?.priority === 'delivery' || limit < 3 ? 0 : Math.min(rawReserve, limit - 1);
    const effectiveCap = Math.max(1, limit - effectiveReserve);
    const free = effectiveCap - (this.sends.length + this.reservedCount());
    if (free <= 0) {
      this.stats.blocked++;
      this.lastBlock = { reason: 'send', atMs: now };
      return { ok: false, reason: 'send' };
    }
    const target = Math.max(1, Math.floor(want));
    const granted = Math.min(target, free);
    const token: { count: number } = { count: granted };
    let attempted = 0;
    let currentGranted = granted;
    this.reservations.add(token);
    const release = () => {
      token.count = 0;
      this.reservations.delete(token);
    };
    const shrinkTo = (maxTotalSlots: number) => {
      const cap = Math.max(0, Math.floor(maxTotalSlots));
      const keep = Math.max(0, cap - attempted);
      if (keep < token.count) {
        token.count = keep;
        currentGranted = attempted + keep;
        if (token.count <= 0) this.reservations.delete(token);
      }
    };
    const canAttempt = (attemptAt: number): { ok: true } | { ok: false; reason: SendBlockReason | 'exhausted' } => {
      if (!this.reservations.has(token) || token.count <= 0) return { ok: false, reason: 'exhausted' };
      if (this.backoff || attemptAt < this.mutedUntilMs) {
        const reason: SendBlockReason = this.backoff ? 'backoff' : 'conflict';
        release();
        this.stats.blocked++;
        this.lastBlock = { reason, atMs: attemptAt };
        return { ok: false, reason };
      }
      return { ok: true };
    };
    const beginAttempt = (attemptAt: number): { ok: true } | { ok: false; reason: SendBlockReason | 'exhausted' } => {
      const check = canAttempt(attemptAt);
      if (!check.ok) return check;
      token.count--;
      attempted++;
      if (token.count <= 0) this.reservations.delete(token);
      this.recordAttemptTimestamp(attemptAt);
      return { ok: true };
    };
    return {
      ok: true,
      granted,
      lease: {
        get granted() { return currentGranted; },
        canAttempt,
        beginAttempt,
        shrinkTo,
        release,
      },
    };
  }

  check(sender: string, digest: string | undefined, now: number) {
    const limit = this.cfg;
    const block = this.sendBlock(now);
    if (block) return block;
    if (digest && (this.echoes.get(digest) ?? -Infinity) > now - limit.repeatSec * 1000) return 'repeat';
    if (full(this.wakes, limit.maxGlobalPer5Sec, now - 5000)) return 'burst';
    if (full(this.wakes, limit.maxGlobalPerMinute, now - MINUTE)) return 'minute';
    if (full(this.wakes, limit.maxGroupPer10Minutes, now - 10 * MINUTE)) return 'group';
    const p = this.people.get(sender);
    const quiet = limit.resetQuietMinutes * MINUTE;
    if (!p) {
      if (this.people.size < MAX_PEOPLE) return;
      const day = this.day(now);
      for (const [key, state] of this.people) {
        if (now >= state.untilMs && now - state.lastAtMs >= Math.max(quiet, 40 * MINUTE)
          && (!limit.maxDaily || state.day !== day)) this.people.delete(key);
      }
      if (this.people.size >= MAX_PEOPLE) return 'capacity';
      return;
    }
    if (now - p.lastAtMs >= quiet) p.strikes = 0;
    p.lastAtMs = now;
    if (now < p.untilMs) return 'cooldown';
    if (limit.maxDaily && p.day === this.day(now) && p.daily >= limit.maxDaily) {
      if (!p.notified) { p.notified = true; this.notify(); }
      return 'daily';
    }
    if (now - p.wakes.at(-1)! < limit.minIntervalSec * 1000 && p.quick >= limit.maxQuickFollows) return 'gap';
    const short = full(p.wakes, limit.maxPer180Sec, now - 3 * MINUTE);
    if (short || full(p.wakes, limit.maxPer40Minutes, now - 40 * MINUTE)) {
      p.untilMs = now + Math.min(limit.backoffMaxSec, limit.backoffBaseSec * 2 ** p.strikes) * 1000;
      p.strikes = Math.min(16, p.strikes + 1);
      return short ? 'short' : 'long';
    }
  }

  delivered(sender: string, digest: string | undefined, now: number) {
    const day = this.day(now);
    const p = this.people.get(sender) ?? {
      wakes: [] as number[], quick: 0, strikes: 0, untilMs: 0, lastAtMs: now, day, daily: 0, notified: false,
    };
    if (day !== p.day) { p.day = day; p.daily = 0; p.notified = false; }
    p.daily++;
    p.lastAtMs = now;
    prune(p.wakes, now - 40 * MINUTE);
    p.quick = p.wakes.length && now - p.wakes.at(-1)! < this.cfg.minIntervalSec * 1000 ? p.quick + 1 : 0;
    p.wakes.push(now);
    this.people.set(sender, p);
    prune(this.wakes, now - 10 * MINUTE);
    this.wakes.push(now);
    if (digest && this.cfg.repeatSec) {
      for (const [key, at] of this.echoes) {
        if (at > now - this.cfg.repeatSec * 1000) break;
        this.echoes.delete(key);
      }
      this.echoes.set(digest, now);
    }
    this.stats.wakes++;
  }

  claimSend(now: number, opts?: { priority?: 'normal' | 'delivery'; deliveryReserve?: number }) {
    const res = this.reserveSend(1, now, opts);
    if (!res.ok) return false;
    const step = res.lease.beginAttempt(now);
    res.lease.release();
    return step.ok;
  }
}
