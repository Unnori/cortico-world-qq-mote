import { createHash } from 'node:crypto';
import { estimateTokens } from 'cortico/core/util.ts';
import type { Line, Reason } from './normalize.ts';
import { EMOJI_PLACEHOLDER_RE } from './qface-map.ts';
import { repeatLabel, Repetitions } from './repetition.ts';

export const DEFAULT_MAX_LINES = 50;
export const DEFAULT_MAX_TOKENS = 3200;
export const DEFAULT_MAX_AGE_MS = 12 * 60 * 60 * 1000;
/** 容忍 OneBot/QQ 服务端与本机 ±3 分钟时钟偏移；超前时间戳原地钳制到本机当前时刻，避免整群漏消息或乱序。 */
export const MAX_FUTURE_SKEW_MS = 180_000;
export const LIVE_STALE_MS = 180_000;
const HISTORY_LINE_CHARS = 320;
const RECENT_PLACEHOLDER_TAIL = 15;
const FOLD_GAP_MS = 120_000;
const PURE_PLACEHOLDERS = new Set(['[图片]', '[表情]', '[语音]', '[视频]', '[文件]', '[转发]', '[卡片]', '[其他消息]']);

function rawBufferCap(maxLines: number): number {
  return Math.min(300, Math.max(maxLines * 3, 180));
}

function purePlaceholderToken(line: Line): string | undefined {
  if (line.bot || line.reply || !line.parts.length) return;
  let token: string | undefined;
  for (const part of line.parts) {
    if (typeof part !== 'string') return;
    const normalized = EMOJI_PLACEHOLDER_RE.test(part) ? '[表情]' : part;
    if (!PURE_PLACEHOLDERS.has(normalized)) return;
    if (!token) token = normalized;
    else if (token !== normalized) return 'mixed';
  }
  return token;
}

/**
 * 压缩无信息的纯媒体占位，防止表情包刷屏挤掉有效文字上下文：
 * 1. 超过近 15 条媒体尾且未被任何消息引用的纯占位行直接省略（这些旧图本就不载入原图，绝不白占 maxLines）；
 * 2. 近 15 条内同一发言人连续发送的无附件纯占位（如连发 [表情]/[卡片]）折叠为 [表情×N]；
 *    带可下载 media 的近 15 条图片行保留独立行号，保证 media.ts 按最新优先准确索引 mX#Y。
 */
function compactSceneRows(rawRows: readonly Line[], trigger: Line): Line[] {
  const referenced = new Set<string>([trigger.id, ...(trigger.groupContext?.linked ?? [])]);
  if (trigger.groupContext?.recent) referenced.add(trigger.groupContext.recent);
  for (const row of rawRows) {
    if (row.reply) referenced.add(row.reply);
  }
  const tailStart = Math.max(0, rawRows.length - 1 - RECENT_PLACEHOLDER_TAIL);
  const out: Line[] = [];
  let runToken: string | undefined;
  let runCount = 0;

  for (let i = 0; i < rawRows.length; i++) {
    const row = rawRows[i];
    const isProtected = referenced.has(row.id) || i === rawRows.length - 1;
    const token = isProtected ? undefined : purePlaceholderToken(row);

    // 15 条媒体尾之外的旧纯占位直接过滤，释放 maxLines 给真实文字发言
    if (i < tailStart && token !== undefined) {
      runToken = undefined;
      runCount = 0;
      continue;
    }

    // 近 15 条尾内：仅折叠不含可下载 media 的同人连续纯占位，绝不打乱近端图片 mX#Y 最新顺序
    const foldable = token !== undefined && token !== 'mixed' && !row.media?.length;
    const prev = out.at(-1);
    if (
      foldable
      && prev
      && runToken === token
      && prev.sender === row.sender
      && Math.abs(row.atMs - prev.atMs) <= FOLD_GAP_MS
    ) {
      runCount++;
      out[out.length - 1] = {
        ...row,
        parts: [`${token.slice(0, -1)}×${runCount}]`],
      };
      continue;
    }

    out.push(row);
    if (foldable) {
      runToken = token;
      runCount = 1;
    } else {
      runToken = undefined;
      runCount = 0;
    }
  }
  return out;
}

export interface SceneLimits {
  maxLines?: number;
  maxTokens?: number;
  maxAgeMs?: number;
}

function collapseRepeats(rows: Line[]): Line[] {
  const visible = new Set<string>();
  const aliases = new Map<string, string>();
  const result: Line[] = [];
  for (const row of rows) {
    const r = row.repeat;
    if (r?.status === 'merged') {
      aliases.set(row.id, r.head);
      if (visible.has(r.head)) continue;
      visible.add(r.head);
      result.push({
        id: r.head, atMs: r.from, sender: '', label: '', parts: row.parts, repeat: r,
        called: false, mention: false, intact: false,
      });
    } else {
      const reply = row.reply && aliases.get(row.reply);
      result.push(reply ? { ...row, reply } : row);
    }
  }
  return result;
}

export function opaqueId(scope: string, id: string): string {
  return createHash('sha256').update(`${scope}:${id}`).digest('hex').slice(0, 32);
}

/** 历史一行最多 320 字，提及按最长短号预留，截断不产生半个提及。 */
function historical(line: Line, quoted: boolean) {
  const length = (part: Line['parts'][number]) => typeof part === 'string' ? [...part].length : 6;
  if (line.parts.reduce((n, part) => n + length(part), 0) <= HISTORY_LINE_CHARS) return line;
  const parts: Line['parts'] = [];
  const image = quoted ? line.media?.find(item => item.type === 'image') : undefined;
  let available = image ? HISTORY_LINE_CHARS - 8 : HISTORY_LINE_CHARS - 4;
  for (const part of line.parts) {
    const size = length(part);
    if (size > available) {
      if (typeof part === 'string') parts.push([...part].slice(0, available).join(''));
      parts.push('[截断]');
      const media = line.media?.filter(m => m.part < parts.length - 1 && parts[m.part] === line.parts[m.part]);
      if (image && media && !media.includes(image)) {
        media.push({ ...image, part: parts.length });
        parts.push('[图片]');
      }
      return { ...line, parts, intact: false, media };
    }
    parts.push(part);
    available -= size;
  }
  return line;
}

export interface RenderOptions {
  kind?: 'group' | 'dm';
  accountScope?: string;
  /** 仅供管理面展示分群元数据，绝不写入给模型看的现场文本。 */
  scopeLabel?: string;
  scopeExternalId?: string;
  accountLabel?: string;
  accountExternalId?: string;
  channelName?: string;
  sinceId?: string;
  skipIds?: ReadonlySet<string>;
  excludeBot?: boolean;
  maxLinesOverride?: number;
  seedPeople?: readonly string[];
  seedLabels?: ReadonlyMap<string, string>;
  botSenderId?: string;
  knownLabels?: ReadonlyMap<string, string>;
  nowMs?: number;
  showZone?: boolean;
  formatTime?: (ms: number) => { ymd: string; md: string; hm: string; zone?: string; offset?: string };
}

function makeClock(timezone: string) {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone?.trim() || undefined,
      timeZoneName: 'longOffset',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      timeZoneName: 'longOffset',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  }
  const zone = fmt.resolvedOptions().timeZone;
  return (ms: number) => {
    const parts = fmt.formatToParts(ms);
    let year = '0000';
    let month = '00';
    let day = '00';
    let hour = '00';
    let minute = '00';
    let offset = '';
    for (const part of parts) {
      if (part.type === 'year') year = part.value;
      else if (part.type === 'month') month = part.value;
      else if (part.type === 'day') day = part.value;
      else if (part.type === 'hour') hour = part.value === '24' ? '00' : part.value;
      else if (part.type === 'minute') minute = part.value;
      else if (part.type === 'timeZoneName') offset = part.value.replace(/^GMT/, 'UTC');
    }
    return { ymd: `${year}-${month}-${day}`, md: `${month}-${day}`, hm: `${hour}:${minute}`, zone, offset };
  };
}

const defaultClock = makeClock('UTC');

function render(selected: Line[], reason: Reason, wakeId: string, scope: string, opts: RenderOptions = {}) {
  const current = selected.at(-1)!;
  const kind = opts.kind ?? 'group';
  const accountScope = opts.accountScope;
  const formatTime = opts.formatTime ?? defaultClock;
  const headAt = formatTime(opts.nowMs ?? current.atMs);
  // The legacy isolated adapter parses an exact header and line grammar.
  const zone = opts.showZone && headAt.zone
    ? `（${headAt.zone}${headAt.zone === 'UTC' ? '' : ` ${headAt.offset}`}）` : '';
  const timeLabel = (at: typeof headAt, previous: typeof headAt) => {
    const date = at.ymd === previous.ymd ? '' :
      `${opts.showZone && at.ymd.slice(0, 4) !== headAt.ymd.slice(0, 4) ? at.ymd : at.md} `;
    return date + at.hm + (opts.showZone && at.offset !== headAt.offset ? ` ${at.offset}` : '');
  };
  const refs = new Map<string, string>();
  const ref = (id: string) => {
    if (!refs.has(id)) refs.set(id, `p${refs.size + 1}`);
    return refs.get(id)!;
  };
  // 温槽增量帧按上轮顺序预种人物编号，保证 p1..pN 跨轮单调一致且连续。
  if (opts.seedPeople?.length) {
    for (const pid of opts.seedPeople.slice(0, 64)) {
      if (pid) ref(pid);
    }
  }
  const actor = ref(current.sender);
  const positions = new Map<string, string>();
  const trigger = `m${selected.length}`;
  const body: string[] = [];
  const labels = new Map<string, string>();
  const lines = selected.map((line, index) => {
    const merged = line.repeat?.status === 'merged' ? line.repeat : undefined;
    const pending = line.repeat?.status === 'pending' && line.repeat.count >= 2;
    const sender = merged ? '' : ref(line.sender);
    if (!merged) labels.set(line.sender, line.label);
    const id = `m${index + 1}`;
    const replyTo = line.reply && positions.get(line.reply);
    positions.set(line.id, id);
    const mentions = new Set<string>();
    const text = line.parts.map(part => {
      if (typeof part === 'string') return part;
      const person = ref(part.at);
      mentions.add(person);
      return `@${person}`;
    }).join('');
    const quote = line.reply ? `[引用${replyTo ?? '窗口外'}]` : '';
    const lineAt = formatTime(line.atMs);
    const stamp = timeLabel(lineAt, headAt);
    const end = merged && formatTime(merged.to);
    const by = merged && end
      ? `–${timeLabel(end, lineAt)} ${repeatLabel(merged.count)}`
      : ` ${sender}`;
    body.push(`${id} ${stamp}${by}: ${quote}${JSON.stringify(text)}`);
    return {
      ref: id, sender, mentions: [...mentions], ...(replyTo ? { replyTo } : {}),
      provenance: merged ? 'repeat' : line.bot ? 'bot' : line.shared ? 'shared' : line.peerBot ? 'peer-bot' : index === selected.length - 1 ? 'direct' : 'history',
      ...(merged ? { repeatCount: merged.count } : pending ? { repeatPending: true } : {}),
      intact: line.intact,
      atMs: line.atMs,
    };
  });
  const bot = opts.botSenderId ?? selected.find(line => line.bot)?.sender;
  const sharedPeers = new Set(selected.filter(line => line.sharedPeer).map(line => line.sender));
  const people = Array.from(refs, ([id, ref]) => ({
    ref,
    ...(sharedPeers.has(id) ? { sharedPeer:true } : {}),
    id: opaqueId(scope, id),
    ...(accountScope && id !== bot && !id.startsWith('shared:') ? { accountId: opaqueId(accountScope, id) } : {}),
    ...(id !== bot && !id.startsWith('shared:') && /^[1-9]\d*$/.test(id) ? { externalId: id } : {}),
  }));
  const resolvedLabels = new Map<string, string>();
  const names = Array.from(refs, ([id, ref]) => {
    const label = labels.get(id) ?? opts.seedLabels?.get(id) ?? opts.knownLabels?.get(id) ?? (kind === 'dm' ? '好友' : '群友');
    if (id !== bot) resolvedLabels.set(id, label);
    return `${ref} ${id === bot ? '本号' : JSON.stringify(label)}`;
  });
  const safeChannel = opts.channelName?.replace(/[\]\r\n\t]+/g, ' ').trim();
  const channelLabel = safeChannel ? [...safeChannel].slice(0, 20).join('') : '';
  const headerPrefix = channelLabel
    ? (kind === 'dm' ? `[QQ私聊·${channelLabel}]` : `[QQ群·${channelLabel}]`)
    : (kind === 'dm' ? '[私聊现场]' : '[群聊现场]');
  return {
    text: [`${headerPrefix} ${headAt.ymd} ${headAt.hm}${zone} turn=${wakeId} 触发=${trigger} 原因=${reason}`, names.join('，'), ...body].join('\n'),
    scene: {
      v: 1, scope, wakeId, reason, actor, trigger, people, lines,
      ...(kind === 'dm' ? { kind: 'dm' as const } : {}),
      ...(accountScope ? { accountScope } : {}),
      ...(opts.scopeLabel ? { scopeLabel: opts.scopeLabel } : {}),
      ...(opts.scopeExternalId ? { scopeExternalId: opts.scopeExternalId } : {}),
      ...(opts.accountLabel ? { accountLabel: opts.accountLabel } : {}),
      ...(opts.accountExternalId ? { accountExternalId: opts.accountExternalId } : {}),
    },
    orderedPeople: [...refs.keys()],
    peopleLabels: resolvedLabels,
  };
}

export type Scene = ReturnType<typeof render>;

function precedes(row: Line, trigger: Line) {
  return row.id !== trigger.id && (row.atMs < trigger.atMs || row.id === trigger.reply);
}

// 旧记录按 QQ 时间插入；绝不因补史而重新排列已接收的实时消息。
function insertHistory(rows: Line[], added: Line, before?: Line, respectBotOrder = false) {
  const end = before ? rows.indexOf(before) : -1;
  let i = end < 0 ? rows.length : end;
  while (i > 0 && rows[i - 1].atMs > added.atMs && (!respectBotOrder || !rows[i - 1].bot)) i--;
  rows.splice(i, 0, added);
}

/** 同一次补史也可补齐排队时已冻结的现场。两个触发时刻分别裁剪，实时记录优先。 */
export function withHistory(
  line: Line,
  frozen: readonly Line[],
  added: readonly Line[],
  maxLines = DEFAULT_MAX_LINES,
): readonly Line[] {
  const ids = new Set(frozen.map(row => row.id));
  const earlier = added.filter(row => !ids.has(row.id) && precedes(row, line));
  const sorted = [...frozen];
  for (const row of earlier) insertHistory(sorted, row);
  const cap = rawBufferCap(maxLines);
  const recent = sorted.slice(1 - cap);
  const quote = line.reply && sorted.find(row => row.id === line.reply);
  if (quote && !recent.includes(quote)) recent[0] = quote;
  return recent;
}

export class SceneBuffer {
  private localRepeats?: Repetitions;
  readonly maxLines: number;
  readonly maxTokens: number;
  readonly maxAgeMs: number;
  private readonly rawCap: number;
  private readonly lines: Line[] = [];
  private readonly received = new WeakMap<Line, number>();
  private readonly consumed = new WeakSet<Line>();
  private readonly seen = new Set<string>();
  private readonly knownLabels = new Map<string, string>();
  private readonly formatTime: ReturnType<typeof makeClock>;

  constructor(timezone: string, limits: SceneLimits = {}, private readonly kind: 'group' | 'dm' = 'group') {
    this.formatTime = makeClock(timezone);
    this.maxLines = Math.max(10, Math.min(100, limits.maxLines ?? DEFAULT_MAX_LINES));
    this.maxTokens = Math.max(800, Math.min(12000, limits.maxTokens ?? DEFAULT_MAX_TOKENS));
    this.maxAgeMs = Math.max(3600_000, Math.min(86_400_000, limits.maxAgeMs ?? DEFAULT_MAX_AGE_MS));
    this.rawCap = rawBufferCap(this.maxLines);
  }

  /** 按滚动时间窗清理过期消息，避免 00:00 午夜切换瞬间清零整段上下文。 */
  private prune(now: number) {
    const cutoff = now - this.maxAgeMs;
    for (let i = this.lines.length - 1; i >= 0; i--) {
      if (this.lines[i].atMs < cutoff) this.lines.splice(i, 1);
    }
  }

  count(now: number): number {
    this.prune(now);
    return this.lines.length;
  }

  /** 判断某条历史消息是否属于共号号主本人发言。 */
  isSharedMessage(messageId: string): boolean {
    return this.lines.some(row => row.id === messageId && row.shared === true);
  }

  labelOf(sender: string): string | undefined {
    return this.knownLabels.get(sender);
  }

  trackWithoutArchive(line: Line, followUp = false) {
    (this.localRepeats ??= new Repetitions()).accept(line, line.sender, !followUp);
  }

  accept(line: Line, now: number, backfillBefore?: Line): boolean {
    if (!Number.isFinite(line.atMs)) return false;
    this.prune(now);
    if (line.atMs < now - this.maxAgeMs || line.atMs > now + MAX_FUTURE_SKEW_MS || this.seen.has(line.id)) return false;
    if (line.atMs > now) line.atMs = now;
    this.seen.add(line.id);
    if (this.seen.size > 4096) this.seen.delete(this.seen.values().next().value!);
    if (!line.bot && !line.shared && line.label && line.label !== '群友' && line.label !== '好友') {
      this.knownLabels.delete(line.sender);
      this.knownLabels.set(line.sender, line.label);
      if (this.knownLabels.size > 512) this.knownLabels.delete(this.knownLabels.keys().next().value!);
    }
    if (backfillBefore) insertHistory(this.lines, line, backfillBefore);
    else if (this.kind === 'dm' && !line.bot) insertHistory(this.lines, line, undefined, true);
    else {
      this.received.set(line, performance.now());
      this.lines.push(line);
    }
    if (this.lines.length > this.rawCap) this.lines.shift();
    return true;
  }

  /** 已确认的机器人自身发言入缓冲；若因回声早于发送回执到达被误记为共号发言，则原地更正为 bot 本号。 */
  acceptBotEcho(line: Line, now: number): boolean {
    this.prune(now);
    const existingIdx = this.lines.findIndex(row => row.id === line.id);
    if (existingIdx >= 0) {
      if (this.lines[existingIdx].shared) {
        this.received.set(line, this.received.get(this.lines[existingIdx]) ?? performance.now());
        this.lines[existingIdx] = line;
        return true;
      }
      return false;
    }
    if (!this.accept(line, now)) return false;
    this.localRepeats?.accept(line, line.sender);
    return true;
  }

  /** 仅保存已有对象的引用；排队期间新消息既不能进入现场，也不能挤掉原窗口。 */
  before(line: Line): readonly Line[] {
    const end = this.lines.indexOf(line);
    return end < 0 ? [] : this.lines.slice(0, end);
  }

  find(id: string) { return this.lines.find(row => row.id === id); }

  remove(id: string): Line | undefined {
    const idx = this.lines.findIndex(row => row.id === id);
    if (idx < 0) return;
    const [removed] = this.lines.splice(idx, 1);
    return removed;
  }

  /** 重启后从持久去重表识别到的重投不是新消息；可作旧上文，但不占最新三条。 */
  markReplay(line: Line) {
    this.received.delete(line);
    const i = this.lines.indexOf(line);
    if (i < 0) return;
    this.lines.splice(i, 1);
    insertHistory(this.lines, line);
  }

  recentOwnImage(line: Line, usable: (row: Line) => boolean): Line | undefined {
    const start = this.received.get(line);
    if (start === undefined || line.shared) return;
    let left = 3;
    for (let i = this.lines.indexOf(line) - 1; i >= 0 && left; i--) {
      const row = this.lines[i], at = this.received.get(row);
      if (at === undefined) continue;
      if (start - at > 30_000) break;
      left--;
      if (row.sender === line.sender && !row.reply && !row.bot && !row.shared && !row.ignored
        && !row.mention && !row.called && !this.consumed.has(row) && usable(row)) return row;
    }
  }

  consumeMedia(rows: readonly Line[], ids: ReadonlySet<string>) {
    for (const row of rows) if (ids.has(row.id)) this.consumed.add(this.find(row.id) ?? row);
  }

  mediaConsumed(row: Line) { return this.consumed.has(row); }

  /** 窗口外直引只替换本轮最早的一条，不插入聊天缓存，不沿引用链追溯。 */
  withQuote(line: Line, frozen: readonly Line[], quote: Line, now: number) {
    if (line.reply !== quote.id || !precedes(quote, line) || quote.atMs < now - this.maxAgeMs
      || quote.atMs > now + MAX_FUTURE_SKEW_MS) return frozen;
    if (frozen.some(r => r.id === quote.id)) return frozen.map(r => r.id === quote.id ? quote : r);
    const rows = frozen.slice(2 - this.rawCap);
    insertHistory(rows, quote, rows.find(row => row.reply === quote.id));
    return rows;
  }

  /** 回填只走缓冲，不经过入站唤醒。无法判断同秒顺序时仅接受触发句明确引用的原消息。 */
  backfill(line: Line, fetched: Line[], now: number): readonly Line[] {
    if (line.atMs < now - this.maxAgeMs) return [];
    return fetched.filter(row => precedes(row, line) && this.accept(row, now, this.find(line.id) ?? line));
  }

  recentWindow(now: number, windowMs: number): readonly Line[] {
    this.prune(now);
    const cutoff = now - windowMs;
    return this.lines.filter(l => l.atMs >= cutoff);
  }

  recentTail(now: number, count: number): readonly Line[] {
    this.prune(now);
    return this.lines.slice(-count);
  }

  snapshot(
    line: Line,
    reason: Reason,
    turn: string,
    scope: string,
    now: number,
    history = this.before(line),
    opts?: RenderOptions,
  ): (Scene & { rows: Line[]; incrementalUsed: boolean }) | undefined {
    this.prune(now);
    if (line.atMs < now - this.maxAgeMs) return;
    if (line.repeat?.status === 'merged') return;
    const pinned = new Set(line.groupContext?.linked);
    const quoteId = line.reply ?? line.groupContext?.quote;
    if (line.groupContext?.recent) pinned.add(line.groupContext.recent);
    if (quoteId && !history.some(r => r.id === quoteId)) {
      const quote = this.find(quoteId);
      if (quote && (!opts?.excludeBot || !quote.bot)) {
        history = this.withQuote({ ...line, reply: quoteId }, history, quote, now);
      }
    }
    let baseHistory = history;
    let incrementalUsed = false;
    let reset = false;
    if (opts?.sinceId) {
      const idx = history.findIndex(r => r.id === opts.sinceId);
      reset = idx < 0 || history.slice(0, idx + 1).some(r => pinned.has(r.id))
        || history.slice(idx + 1).some(r => r.repeat?.status === 'merged'
        || (r.repeat?.status === 'pending' && r.repeat.count >= 2));
      if (!reset) {
        incrementalUsed = true;
        const afterRaw = history.slice(idx + 1);
        const after = opts.skipIds?.size
          ? afterRaw.filter(r => !opts.skipIds!.has(r.id) || r.id === quoteId)
          : afterRaw;
        const quoted = quoteId && !after.some(r => r.id === quoteId)
          ? history.slice(0, idx + 1).find(r => r.id === quoteId)
          : undefined;
        baseHistory = quoted ? [quoted, ...after] : after;
      }
    }
    if (opts?.excludeBot) {
      baseHistory = baseHistory.filter(r => !r.bot);
    }
    if (quoteId) pinned.add(quoteId);
    const rawRows = [...baseHistory.map(row => historical(row, pinned.has(row.id))), line];
    if (line.reply && line.repeatQuote && line.repeatQuote.view.from >= now - this.maxAgeMs
      && !baseHistory.some(r => r.id === line.reply)) {
      const { view, text } = line.repeatQuote;
      rawRows.unshift({
        id: line.reply, atMs: view.from, sender: '', label: '', parts: [text], repeat: view,
        called: false, mention: false, intact: false,
      });
    }
    const source = compactSceneRows(rawRows, line);
    const hasRepeats = source.some(row => row.repeat?.status === 'merged');
    const lineLimit = !reset && opts?.maxLinesOverride
      ? Math.min(this.maxLines, Math.max(1, Math.trunc(opts.maxLinesOverride)))
      : this.maxLines;
    // 去掉最早的非引用行；计数覆盖标题、人物表、转义字符与行号。
    const renderOpts: RenderOptions = {
      ...opts,
      ...(reset ? { seedPeople: undefined, seedLabels: undefined } : {}),
      knownLabels: opts?.knownLabels ?? this.knownLabels,
      nowMs: opts?.nowMs ?? now,
      formatTime: opts?.formatTime ?? this.formatTime,
    };
    // 预裁多余非置顶旧行至 lineLimit + 4，避免大缓冲进入 while 循环执行上百次全量 render + token 估算。
    const preCap = lineLimit + 4;
    while (source.length > preCap) {
      const disposable = source.findIndex((row, i) => i < source.length - 1 && !pinned.has(row.id));
      if (disposable < 0) break;
      source.splice(disposable, 1);
    }
    while (source.length) {
      const rows = hasRepeats ? collapseRepeats(source) : source;
      const view = render(rows, reason, turn, scope, renderOpts);
      if (rows.length <= lineLimit && estimateTokens(view.text) <= this.maxTokens) return { ...view, rows, incrementalUsed };
      if (rows.length === 1) return;
      const disposable = source.findIndex((row, i) => i < source.length - 1 && !pinned.has(row.id));
      source.splice(disposable >= 0 ? disposable : source[0].id === quoteId && source.length > 2 ? 1 : 0, 1);
    }
  }

  discardHistory(): void {
    this.localRepeats = undefined;
    this.lines.length = 0;
    this.knownLabels.clear();
  }

  /** Preserve only the verified live text at a history boundary. This message
   * already passed accept(); keep its dedup key and any newer arrivals. */
  resumeAt(trigger: Line): Line | undefined {
    if (trigger.forwards?.length || trigger.repeatQuote || (trigger.repeat?.count ?? 0) >= 2 ||
        !trigger.parts.some(p => typeof p === 'string' && p.trim())) return;
    const line: Line = {
      id:trigger.id, atMs:trigger.atMs, sender:trigger.sender, label:trigger.label,
      parts:trigger.parts, called:trigger.called, mention:trigger.mention, shared:trigger.shared,
      sharedPeer:trigger.sharedPeer,
      intact:trigger.intact && !trigger.reply && !trigger.media?.length,
    };
    if (!this.find(line.id) && this.lines.length < this.rawCap) this.lines.unshift(line);
    return line;
  }

  clear(): void {
    this.discardHistory();
    this.seen.clear();
  }
}
