import { parseIdList, resolveAmbientConfig, type AmbientConfig } from './config.ts';
import { parseActiveHours } from './active-hours.ts';
import type { Line } from './normalize.ts';

const HEAT_WINDOW_MS = 180_000;
const ACTIVE_WAKE_GRACE_MS = 600_000;
const FOLLOWUP_WINDOW_MS = 180_000;
const NATURAL_ENGAGE_WINDOW_MS = 45_000;

interface GroupState {
  day: string;
  dailySpoke: number;
  lastSpokeAt: number;
  lastSpokeMsgId?: string;
  lastSilentAt: number;
  lastActiveWakeAt: number;
  lastOwnerAt: number;
  ignoredStreak: number;
  engagedStreak: number;
  silentStreak: number;
  awaitingFollowup: boolean;
}

function matchesKeyword(text: string, kw: string): boolean {
  if (!/^[a-z0-9_]+$/i.test(kw)) return text.includes(kw);
  return new RegExp(`\\b${kw}\\b`, 'i').test(text);
}

/** RoomSense 实质双人密聊识别：前 2 位发言人占比 >= 85% 且其余人总计不超过 1 条时避让不插话。 */
function isTwoPersonDuet(activeLines: readonly Line[], minSpeakers: number): boolean {
  if (minSpeakers < 3 || activeLines.length < 6) return false;
  const counts = new Map<string, number>();
  for (const row of activeLines) {
    counts.set(row.sender, (counts.get(row.sender) ?? 0) + 1);
  }
  if (counts.size < 3) return false;
  const sorted = [...counts.values()].sort((a, b) => b - a);
  const topTwo = sorted[0] + sorted[1];
  const rest = activeLines.length - topTwo;
  return topTwo / activeLines.length >= 0.85 && rest <= 1;
}

const PLACEHOLDER_RE = /(?:\[(?:图片|表情(?::[^\]]{1,20})?|语音|视频|文件|转发|卡片|其他消息|截断|提及)\]|@(?:全体|你)|\s+)/gu;

function lineText(line: Line): string {
  return line.parts.filter((p): p is string => typeof p === 'string').join('').normalize('NFKC');
}

export function hasMeaningfulText(line: Line): boolean {
  const plain = lineText(line).replace(PLACEHOLDER_RE, '');
  return [...plain].length >= 1;
}

/**
 * 四层零 Token 本地主动旁听闸门：
 * 1. 群白名单 + 活跃时段 + 共号静默；
 * 2. 热聊人数/条数 + 冷却/日上限 + 兴趣词锚点或低概率兜底；
 * 3. 模型 1 轮默认沉默评估（调用侧执行）；
 * 4. 无人接茬自动冷却翻倍，话题和语气交给模型判断。
 */
export class AmbientGate {
  private readonly states = new Map<string, GroupState>();
  private readonly clock: Intl.DateTimeFormat;

  constructor(
    private readonly getConfig: () => AmbientConfig | undefined,
    timezone: string,
    private readonly rng: () => number = Math.random,
  ) {
    this.clock = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
  }

  private nowParts(now: number) {
    const parts = Object.fromEntries(this.clock.formatToParts(now).map(p => [p.type, p.value]));
    return {
      day: `${parts.year}-${parts.month}-${parts.day}`,
      minutes: Number(parts.hour) * 60 + Number(parts.minute),
    };
  }

  private state(group: string, day: string): GroupState {
    let st = this.states.get(group);
    if (!st) {
      st = {
        day, dailySpoke: 0, lastSpokeAt: -Infinity, lastSilentAt: -Infinity,
        lastActiveWakeAt: -Infinity, lastOwnerAt: -Infinity,
        ignoredStreak: 0, engagedStreak: 0, silentStreak: 0, awaitingFollowup: false,
      };
      this.states.set(group, st);
    } else if (st.day !== day) {
      st.day = day;
      st.dailySpoke = 0;
    }
    return st;
  }

  private settleFollowup(st: GroupState, now: number) {
    if (st.awaitingFollowup && now - st.lastSpokeAt >= FOLLOWUP_WINDOW_MS) {
      st.awaitingFollowup = false;
      st.ignoredStreak = Math.min(2, st.ignoredStreak + 1);
      st.engagedStreak = 0;
    }
  }

  observe(group: string, line: Line, now: number) {
    const { day } = this.nowParts(now);
    const st = this.state(group, day);
    this.settleFollowup(st, now);
    if (line.shared) {
      st.lastOwnerAt = now;
      return;
    }
    if (line.bot || line.ignored) return;
    const targetsOther = (!!line.reply && !!st.lastSpokeMsgId && line.reply !== st.lastSpokeMsgId)
      || (line.parts.some(p => typeof p !== 'string') && !line.mention);
    // 自然正向接茬（直接引用 Bot 旁听句，或 45s 内发来无其他引用对象的有效发言）视为互动成功，清零冷场惩罚并适度放宽节流。
    if (st.awaitingFollowup && now - st.lastSpokeAt <= FOLLOWUP_WINDOW_MS) {
      const directReply = !!st.lastSpokeMsgId && line.reply === st.lastSpokeMsgId;
      const quickEngage = now - st.lastSpokeAt <= NATURAL_ENGAGE_WINDOW_MS && !targetsOther && hasMeaningfulText(line);
      if (directReply || quickEngage) {
        st.awaitingFollowup = false;
        st.ignoredStreak = 0;
        st.engagedStreak = Math.min(3, st.engagedStreak + 1);
      }
    }
  }

  onDirectWake(group: string, now: number) {
    const { day } = this.nowParts(now);
    const st = this.state(group, day);
    st.lastActiveWakeAt = now;
    st.silentStreak = 0;
    if (st.awaitingFollowup && now - st.lastSpokeAt <= FOLLOWUP_WINDOW_MS) {
      st.awaitingFollowup = false;
      st.ignoredStreak = 0;
      st.engagedStreak = Math.min(3, st.engagedStreak + 1);
    }
  }

  recordOutcome(group: string, now: number, spoke: boolean, messageId?: string) {
    const { day } = this.nowParts(now);
    const st = this.state(group, day);
    if (spoke) {
      st.dailySpoke++;
      st.lastSpokeAt = now;
      st.lastSpokeMsgId = messageId;
      st.silentStreak = 0;
      st.awaitingFollowup = true;
    } else {
      st.lastSilentAt = now;
      st.silentStreak = Math.min(4, st.silentStreak + 1);
    }
  }

  evaluate(
    group: string,
    recentWindow: readonly Line[],
    recentTail: readonly Line[],
    now: number,
  ): { ok: true; anchor: 'keyword' | 'heat' } | { ok: false; reason: string } {
    let cfg: AmbientConfig;
    try { cfg = resolveAmbientConfig(this.getConfig()); }
    catch { return { ok: false, reason: 'invalid-config' }; }
    if (!cfg.enabled) return { ok: false, reason: 'disabled' };
    const allowed = cfg.groups.trim() ? new Set(parseIdList(cfg.groups)) : new Set<string>();
    if (!allowed.has(group)) return { ok: false, reason: 'group-not-enabled' };

    const { day, minutes } = this.nowParts(now);
    const st = this.state(group, day);
    this.settleFollowup(st, now);


    const hours = parseActiveHours(cfg.hours);
    if (hours) {
      const inHours = hours.start <= hours.end
        ? minutes >= hours.start && minutes <= hours.end
        : minutes >= hours.start || minutes <= hours.end;
      if (!inHours) return { ok: false, reason: 'quiet-hours' };
    }

    if (cfg.ownerQuietSec > 0 && now - st.lastOwnerAt < cfg.ownerQuietSec * 1000) {
      return { ok: false, reason: 'owner-recent' };
    }
    if (st.dailySpoke >= cfg.maxPerDay) return { ok: false, reason: 'daily-cap' };
    const activeWakeGraceMs = Math.min(ACTIVE_WAKE_GRACE_MS, cfg.cooldownMin * 60_000);
    if (now - st.lastActiveWakeAt < activeWakeGraceMs) return { ok: false, reason: 'recent-direct-wake' };

    const baseCooldownMs = cfg.cooldownMin * 60_000;
    const effectiveCooldownMs = st.ignoredStreak > 0
      ? baseCooldownMs * (2 ** st.ignoredStreak)
      : st.engagedStreak > 0
        ? Math.round(baseCooldownMs * Math.max(0.65, 1 - 0.15 * st.engagedStreak))
        : baseCooldownMs;
    if (now - st.lastSpokeAt < effectiveCooldownMs) return { ok: false, reason: 'cooldown' };
    const silentMultiplier = Math.min(3, 1 + 0.5 * Math.max(0, st.silentStreak - 1));
    if (now - st.lastSilentAt < cfg.silentCooldownMin * 60_000 * silentMultiplier) {
      return { ok: false, reason: 'silent-cooldown' };
    }

    // 跳过免唤醒黑名单与纯媒体/表情占位触发句，避免旁听盲接“[图片]”或“[表情:xxx]”。
    const trigger = recentTail.at(-1);
    if (!trigger) return { ok: false, reason: 'media-only-trigger' };
    if (trigger.ignored) return { ok: false, reason: 'ignored-trigger' };
    if (!hasMeaningfulText(trigger)) {
      return { ok: false, reason: 'media-only-trigger' };
    }

    // Heat gate: public multi-person active chat in the last 3 minutes (excludes bots, shared owner & ignoreUsers).
    const cutoff = now - HEAT_WINDOW_MS;
    const activeLines = recentWindow.filter(l => !l.bot && !l.shared && !l.ignored && l.atMs >= cutoff);
    const speakers = new Set(activeLines.map(l => l.sender));
    if (speakers.size < cfg.minSpeakers || activeLines.length < cfg.minMessages) {
      return { ok: false, reason: 'low-heat' };
    }
    if (isTwoPersonDuet(activeLines, cfg.minSpeakers)) {
      return { ok: false, reason: 'two-person-duet' };
    }

    const tail = recentTail.slice(-8);

    // Interest keyword anchor (word-boundary safe for ASCII terms; only fresh messages after last ambient outcome).
    const keywords = cfg.keywords.split(/[,，]/).map(s => s.trim().toLowerCase()).filter(Boolean);
    if (keywords.length) {
      const freshAfter = Math.max(st.lastSpokeAt, st.lastSilentAt);
      const recentText = tail
        .filter(l => !l.ignored && !l.bot && !l.shared && l.atMs > freshAfter)
        .map(l => lineText(l).toLowerCase())
        .join('\n');
      if (recentText && keywords.some(kw => matchesKeyword(recentText, kw))) {
        return { ok: true, anchor: 'keyword' };
      }
    }

    const effectiveChance = st.ignoredStreak > 0
      ? cfg.fallbackChance / (1 + st.ignoredStreak)
      : Math.min(40, cfg.fallbackChance * (1 + 0.25 * st.engagedStreak));
    if (effectiveChance > 0 && this.rng() * 100 < effectiveChance) {
      return { ok: true, anchor: 'heat' };
    }
    return { ok: false, reason: 'chance-skip' };
  }

  reset() {
    this.states.clear();
  }
}
