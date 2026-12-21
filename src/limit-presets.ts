export const LIMIT_RANGES = {
  minIntervalSec: [10, 0, 600],
  maxQuickFollows: [1, 0, 10],
  maxPer180Sec: [5, 1, 256],
  maxPer40Minutes: [20, 1, 1024],
  backoffBaseSec: [30, 1, 300],
  backoffMaxSec: [300, 1, 3600],
  resetQuietMinutes: [15, 1, 1440],
  repeatSec: [60, 0, 600],
  maxGroupPer10Minutes: [20, 1, 1024],
  maxGlobalPer5Sec: [3, 1, 256],
  maxGlobalPerMinute: [16, 1, 1024],
  maxSendsPer5Minutes: [12, 1, 1024],
  maxDaily: [0, 0, 10000],
  resetHour: [8, 0, 23],
} as const;

export type LimitKey = keyof typeof LIMIT_RANGES;
export const LIMIT_KEYS = Object.keys(LIMIT_RANGES) as LimitKey[];
export type Limits = Record<LimitKey, number> & { muteOnConflict: boolean; pauseAfterError: boolean };

export const DEFAULT_LIMITS: Limits = {
  minIntervalSec: 10,
  maxQuickFollows: 1,
  maxPer180Sec: 5,
  maxPer40Minutes: 20,
  backoffBaseSec: 30,
  backoffMaxSec: 300,
  resetQuietMinutes: 15,
  repeatSec: 60,
  maxGroupPer10Minutes: 20,
  maxGlobalPer5Sec: 3,
  maxGlobalPerMinute: 16,
  maxSendsPer5Minutes: 12,
  maxDaily: 0,
  resetHour: 8,
  muteOnConflict: false,
  pauseAfterError: false,
};

export type ConcreteLimitPresetId = 'quiet' | 'daily' | 'active';
export type LimitPresetId = ConcreteLimitPresetId | 'custom';

export const PRESET_RATE_KEYS = [
  'maxSendsPer5Minutes',
  'maxGroupPer10Minutes',
  'maxPer180Sec',
  'maxPer40Minutes',
  'minIntervalSec',
  'maxQuickFollows',
  'backoffBaseSec',
  'backoffMaxSec',
  'resetQuietMinutes',
  'repeatSec',
  'maxGlobalPer5Sec',
  'maxGlobalPerMinute',
] as const;

export type PresetRateKey = (typeof PRESET_RATE_KEYS)[number];

export const LIMIT_PRESET_PATCHES: Readonly<Record<ConcreteLimitPresetId, Readonly<Record<PresetRateKey, number>>>> = {
  quiet: {
    maxSendsPer5Minutes: 6,
    maxGroupPer10Minutes: 10,
    maxPer180Sec: 3,
    maxPer40Minutes: 12,
    minIntervalSec: 20,
    maxQuickFollows: 0,
    backoffBaseSec: 60,
    backoffMaxSec: 600,
    resetQuietMinutes: 20,
    repeatSec: 120,
    maxGlobalPer5Sec: 2,
    maxGlobalPerMinute: 10,
  },
  daily: {
    maxSendsPer5Minutes: 12,
    maxGroupPer10Minutes: 20,
    maxPer180Sec: 5,
    maxPer40Minutes: 20,
    minIntervalSec: 10,
    maxQuickFollows: 1,
    backoffBaseSec: 30,
    backoffMaxSec: 300,
    resetQuietMinutes: 15,
    repeatSec: 60,
    maxGlobalPer5Sec: 3,
    maxGlobalPerMinute: 16,
  },
  active: {
    maxSendsPer5Minutes: 24,
    maxGroupPer10Minutes: 40,
    maxPer180Sec: 10,
    maxPer40Minutes: 60,
    minIntervalSec: 3,
    maxQuickFollows: 3,
    backoffBaseSec: 15,
    backoffMaxSec: 180,
    resetQuietMinutes: 10,
    repeatSec: 20,
    maxGlobalPer5Sec: 5,
    maxGlobalPerMinute: 30,
  },
};

export const GROUP_OVERRIDE_NUM_KEYS = [
  'maxSendsPer5Minutes',
  'maxGroupPer10Minutes',
  'maxPer180Sec',
  'minIntervalSec',
] as const;

export type GroupOverrideNumKey = (typeof GROUP_OVERRIDE_NUM_KEYS)[number];

export interface GroupLimitOverride {
  preset: LimitPresetId;
  maxSendsPer5Minutes?: number;
  maxGroupPer10Minutes?: number;
  maxPer180Sec?: number;
  minIntervalSec?: number;
}

export function detectLimitPreset(limits: Limits): LimitPresetId {
  if (limits.maxDaily !== 0) return 'custom';
  for (const id of ['daily', 'quiet', 'active'] as const) {
    const patch = LIMIT_PRESET_PATCHES[id];
    if (PRESET_RATE_KEYS.every(key => limits[key] === patch[key])) return id;
  }
  return 'custom';
}

export function applyLimitPresetToLimits(current: Limits, preset: ConcreteLimitPresetId): Limits {
  return { ...current, ...LIMIT_PRESET_PATCHES[preset], maxDaily: 0 };
}

export function resolveEffectiveGroupLimits(globalLimits: Limits, override?: GroupLimitOverride): Limits {
  if (!override) return { ...globalLimits };
  if (override.preset !== 'custom') {
    return { ...globalLimits, ...LIMIT_PRESET_PATCHES[override.preset] };
  }
  const out: Limits = { ...globalLimits };
  for (const key of GROUP_OVERRIDE_NUM_KEYS) {
    const val = override[key];
    if (typeof val === 'number' && Number.isSafeInteger(val)) out[key] = val;
  }
  out.maxPer40Minutes = Math.max(globalLimits.maxPer40Minutes, out.maxPer180Sec);
  // Per-channel 1m guard should not choke an intentionally higher custom 10m override;
  // deployment-wide WakeBudget still enforces globalLimits.maxGlobalPerMinute & maxGlobalPer5Sec.
  out.maxGlobalPerMinute = Math.max(globalLimits.maxGlobalPerMinute, Math.ceil(out.maxGroupPer10Minutes / 2));
  return out;
}

const MAX_GROUP_OVERRIDES = 512;
const VALID_PRESETS = new Set<string>(['quiet', 'daily', 'active', 'custom']);
const VALID_GROUP_ID_RE = /^[1-9]\d*$/;

export function resolveGroupLimits(raw?: unknown): Record<string, GroupLimitOverride> {
  if (raw === undefined || raw === null || raw === '') return {};
  let parsed: unknown;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('请检查按群限流覆盖 JSON 格式');
    }
  } else {
    parsed = raw;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('按群限流覆盖须为以群号为键的对象');
  }
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length > MAX_GROUP_OVERRIDES) {
    throw new Error(`按群限流覆盖数量不能超过 ${MAX_GROUP_OVERRIDES} 个`);
  }
  const out: Record<string, GroupLimitOverride> = {};
  for (const [groupId, value] of entries) {
    if (!VALID_GROUP_ID_RE.test(groupId) || !Number.isSafeInteger(Number(groupId))) {
      throw new Error(`按群限流覆盖的群号无效：${groupId}`);
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`群 ${groupId} 的限流覆盖格式无效`);
    }
    const obj = value as Record<string, unknown>;
    const preset = obj.preset;
    if (typeof preset !== 'string' || !VALID_PRESETS.has(preset)) {
      throw new Error(`群 ${groupId} 的限流预设无效`);
    }
    if (preset !== 'custom') {
      out[groupId] = { preset: preset as ConcreteLimitPresetId };
      continue;
    }
    const normalized: GroupLimitOverride = { preset: 'custom' };
    for (const key of GROUP_OVERRIDE_NUM_KEYS) {
      const v = obj[key];
      if (v === undefined) continue;
      const [, min, max] = LIMIT_RANGES[key];
      if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) {
        throw new Error(`群 ${groupId} 的限流参数 ${key} 超出允许范围（${min}–${max}）`);
      }
      normalized[key] = v;
    }
    out[groupId] = normalized;
  }
  return out;
}

export function serializeGroupLimits(map?: Record<string, GroupLimitOverride>): string {
  if (!map) return '';
  const keys = Object.keys(map).sort((a, b) => a.localeCompare(b));
  if (!keys.length) return '';
  const sorted: Record<string, GroupLimitOverride> = {};
  for (const key of keys) sorted[key] = map[key];
  return JSON.stringify(sorted);
}

export interface QuotaSnapshotLike {
  limit: number;
  used: number;
  attempted: number;
  reserved: number;
  remaining: number;
  nextRecoverMs: number | null;
  autoMergeSingleBubble: boolean;
  block?: 'backoff' | 'conflict' | 'send';
  lastBlockReason?: string;
  lastBlockAtMs?: number;
  lastPartialReason?: string;
  lastPartialAtMs?: number;
}

export interface QuotaTextMap {
  quotaHeaderGroup: string;
  quotaHeaderDm: string;
  quotaAttemptedLine: string;
  quotaAttemptedReservedLine: string;
  quotaRecoverSecLine: string;
  quotaRecoverMinSecLine: string;
  quotaIdleLine: string;
  quotaMergeLine: string;
  quotaSplitReadyLine: string;
  quotaSingleReadyLine: string;
  quotaBlockedSendLine: string;
  quotaBlockedConflictLine: string;
  quotaBlockedBackoffLine: string;
  quotaLastBlockLine: string;
  quotaLastPartialLine: string;
  quotaReasonSend: string;
  quotaReasonConflict: string;
  quotaReasonBackoff: string;
  quotaAgoJustNow: string;
  quotaAgoSec: string;
  quotaAgoMin: string;
}

const PARTIAL_FALLBACK_LABELS: Readonly<Record<string, string>> = {
  send_limit: '限流拦截',
  cancelled: '已取消',
  conflict: '触发冲突静默',
  backoff: '暂停退避中',
  platform_rejected: '平台拒绝',
  unknown_receipt: '回执未确认',
  second_bubble_failed: '第二气泡发送失败',
  sticker_failed: '独立表情发送失败',
};

function fmtTpl(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}

function fmtAgo(t: QuotaTextMap, atMs: number, nowMs: number): string {
  const sec = Math.max(0, Math.floor((nowMs - atMs) / 1000));
  if (sec < 5) return t.quotaAgoJustNow;
  if (sec < 60) return fmtTpl(t.quotaAgoSec, { sec });
  return fmtTpl(t.quotaAgoMin, { min: Math.floor(sec / 60) });
}

function blockReasonText(t: QuotaTextMap, reason: string): string {
  if (reason === 'conflict') return t.quotaReasonConflict;
  if (reason === 'backoff') return t.quotaReasonBackoff;
  return t.quotaReasonSend;
}

export interface FormattedQuotaStatus {
  header: string;
  lines: string[];
  notes: string[];
  tone: 'ok' | 'warn' | 'danger';
}

export function formatQuotaStatusLines(
  t: QuotaTextMap,
  snap: QuotaSnapshotLike,
  opts: { isDm: boolean; splitBubbles: boolean; nowMs?: number; elapsedMs?: number },
): FormattedQuotaStatus {
  const nowMs = opts.nowMs ?? Date.now();
  const elapsedMs = Math.max(0, opts.elapsedMs ?? 0);
  const header = fmtTpl(opts.isDm ? t.quotaHeaderDm : t.quotaHeaderGroup, {
    used: snap.used,
    limit: snap.limit,
  });

  const lines: string[] = [];
  if (snap.attempted === 0 && snap.reserved === 0) {
    lines.push(t.quotaIdleLine);
  } else if (snap.reserved > 0) {
    lines.push(fmtTpl(t.quotaAttemptedReservedLine, { attempted: snap.attempted, reserved: snap.reserved }));
  } else {
    lines.push(fmtTpl(t.quotaAttemptedLine, { attempted: snap.attempted }));
  }

  if (snap.nextRecoverMs !== null && snap.attempted > 0) {
    const remainSec = Math.max(0, Math.ceil((snap.nextRecoverMs - elapsedMs) / 1000));
    if (remainSec >= 60) {
      lines.push(fmtTpl(t.quotaRecoverMinSecLine, { min: Math.floor(remainSec / 60), sec: remainSec % 60 }));
    } else {
      lines.push(fmtTpl(t.quotaRecoverSecLine, { sec: remainSec }));
    }
  }

  let tone: 'ok' | 'warn' | 'danger' = 'ok';
  if (snap.block === 'conflict') {
    lines.push(t.quotaBlockedConflictLine);
    tone = 'danger';
  } else if (snap.block === 'backoff') {
    lines.push(t.quotaBlockedBackoffLine);
    tone = 'danger';
  } else if (snap.remaining <= 0) {
    lines.push(t.quotaBlockedSendLine);
    tone = 'danger';
  } else if (snap.autoMergeSingleBubble || snap.remaining === 1) {
    lines.push(t.quotaMergeLine);
    tone = 'warn';
  } else if (opts.splitBubbles) {
    lines.push(fmtTpl(t.quotaSplitReadyLine, { remaining: snap.remaining }));
  } else {
    lines.push(fmtTpl(t.quotaSingleReadyLine, { remaining: snap.remaining }));
  }

  const notes: string[] = [];
  if (snap.lastBlockReason && typeof snap.lastBlockAtMs === 'number') {
    notes.push(fmtTpl(t.quotaLastBlockLine, {
      reason: blockReasonText(t, snap.lastBlockReason),
      ago: fmtAgo(t, snap.lastBlockAtMs, nowMs),
    }));
  }
  if (snap.lastPartialReason && typeof snap.lastPartialAtMs === 'number') {
    notes.push(fmtTpl(t.quotaLastPartialLine, {
      reason: PARTIAL_FALLBACK_LABELS[snap.lastPartialReason] ?? snap.lastPartialReason,
      ago: fmtAgo(t, snap.lastPartialAtMs, nowMs),
    }));
  }

  return { header, lines, notes, tone };
}
