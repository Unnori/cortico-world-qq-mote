import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { ChatLink,discover,selectDelivery } from './chat-turn.ts';
import { join } from 'node:path';
import type { Language } from 'cortico/core/language.ts';
import type {
  CognitionRequest, EventEnvelope, RunPhase, ToolOutcome, World, WorldHost, WorldLamp, WorldWebUiDecl,
} from 'cortico/core/types.ts';
import { nowIso } from 'cortico/core/util.ts';
import type { WorldContext } from 'cortico/world.ts';
import { parseActiveHours } from './active-hours.ts';
import { AmbientGate } from './ambient.ts';
import { ArchiveStore, AUTO_DIGEST_COOLDOWN_MS } from './archive.ts';
import { BurstCoalescer, groupBurstConfig, isBareWake, resolveBurstConfig, type BurstConfig } from './burst.ts';
import { GroupTurns, type GroupRequest } from './group-turns.ts';
import { groupReason, localQuote, recoverQuote } from './quotes.ts';
import {
  accountEndpoint, AMBIENT_DEFAULTS, ambientConfigGroup, ARCHIVE_DEFAULTS, archiveConfigGroup, connection, detectLimitPreset, DIGEST_DEFAULTS,
  DM_DEFAULTS, dmConfigGroup, effectiveDmLimits, effectiveGroupLimits, groupList, limitsConfigGroup, normalizeLoopbackWsUrl, noticesConfigGroup,
  proactiveConfigGroup, tagPeerBot, parseIdList, qqmoteConfigGroup, QQMOTE_TOKEN, QQMOTE_VISION_KEY, resolveAmbientConfig,
  resolveArchiveConfig, resolveDigestConfig, resolveDmConfig, resolveSceneConfig, resolveSharedBotPeers, resolveStickerGap, safeGroupLimits,
  safeIgnoreUsers, safeLimitsConfig, safePokeConfig, safeProactiveConfig, safeSignatureConfig, safeSplitConfig, safeStickerConfig,
  safeWelcomeConfig, SCENE_DEFAULTS, signatureConfigGroup, splitConfigGroup,
  type LimitPresetId, type QQMoteConfigSection, type SharedBotPeerRule, type StickerDeliveryMode,
} from './config.ts';
import { expandSceneForwards, OneBot, type OneBotOptions } from './driver.ts';
import { EchoBook } from './echo.ts';
import { pushScene, QQMOTE_RESULT, QQMOTE_SCENE } from './events.ts';
import { Groups, inactivePanel, type GroupHost, type Lane, type SuspendOptions } from './groups.ts';
import {
  blockToRejectReason, ChatLimits, fingerprint, idleSendWindowSnapshot, PARTIAL_REASON_LABEL, SEND_BLOCK_TEXT, WakeBudget,
  type PartialSendReason, type SendWindowSnapshot,
} from './limits.ts';
import { attachments, deliveredMediaIds, MAX_ATTACHMENTS, MAX_BYTES, MediaCache, ordinaryImage, readFullImageForSlot, type RawMediaCaptureEntry } from './media.ts';
import { createI18n } from './locales/i18n-kit.ts';
import zh from './locales/zh.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };
import { Monitor, type Summary, type TurnMode } from './monitor.ts';
import { idOf, isRecord, normalize, normalizePrivate, redact, type Line, type LineImageSlot, type Reason } from './normalize.ts';
import { NoticeCooldown, parsePokeNotice, parseWelcomeNotice, pickFixedNoticeReply, type ParsedPokeNotice, type ParsedWelcomeNotice } from './notices.ts';
import { QUEUE_WAIT_MS, TURN_EXEC_MS, TurnQueue, type Slot } from './queue.ts';
import { rememberKey, seedLegacy } from './recent.ts';
import { Route } from './route.ts';
import { LIVE_STALE_MS, opaqueId, SceneBuffer, withHistory, type SceneLimits,type Scene } from './scene.ts';
import { applySignature } from './signature.ts';
import { planSplitBubbles, signPlannedChunks, takeSplitWaitMs } from './split.ts';
import { StandardHub } from './standard-hub.ts';
import { DeliveryBindingsStore } from './delivery-bindings.ts';
import { detectTransportCapabilities, sendMediaUnits, type MediaUnitInput, type UnitDeliveryResult } from './async/transport.ts';
import { StickerAutoTagger, StickerStealer } from './sticker-ai.ts';
import { pickSticker, StickerLibrary, type Mood, type PickedSticker } from './stickers.ts';
import {
  applyReplyBudget, failed, proactiveSendTool, replyBudgetFor, replyTool, searchTool, SKIP_REACT_EMOJI_ID, skipTool, summaryTool, targetsTool,
  type ProactiveTargetFilter, type ProactiveTargetKind, type SummaryRange,
} from './tools.ts';

const RECENT_SCENES = 256;
const CONFIRMED_TTL_MS = 2 * 60 * 60 * 1000;
/** 同号瞬断重连在该窗口内保留近期聊天缓冲与已发消息表（保持 wakeOnReply 与上下文连续），超窗则全清。 */
const RECONNECT_KEEP_CONTEXT_MS = 10 * 60_000;
/** 单群/私聊温槽有效静默期（与 bot-mote 温槽 TTL 对齐），超时自动冷启。 */
const WARM_IDLE_MS = 5 * 60_000;
/** 两轮直唤之间新增消息超过此上限时直接全量冷启，避免温槽膨胀或丢失远期背景。 */
const WARM_INCREMENTAL_CAP = 25;

interface ChannelWarmState {
  id: string;
  seq: number;
  lastMsgId: string;
  sentMsgId?: string;
  lastUsedAtMs: number;
  rosterOrder: string[];
  rosterLabels: Map<string, string>;
}

function planWarmIncremental(
  prevWarm: ChannelWarmState | undefined,
  history: readonly Line[],
  trigger: Line,
  nowMs: number,
): { useIncremental: boolean; skipIds?: ReadonlySet<string> } {
  if (!prevWarm || nowMs - prevWarm.lastUsedAtMs >= WARM_IDLE_MS) return { useIncremental: false };
  const idx = history.findIndex(r => r.id === prevWarm.lastMsgId);
  if (idx < 0) return { useIncremental: false };
  const after = history.slice(idx + 1);
  const skipSent = prevWarm.sentMsgId !== undefined && trigger.reply !== prevWarm.sentMsgId;
  const effectiveCount = skipSent ? after.filter(r => r.id !== prevWarm.sentMsgId).length : after.length;
  if (effectiveCount > WARM_INCREMENTAL_CAP) return { useIncremental: false };
  return {
    useIncremental: true,
    ...(skipSent ? { skipIds: new Set([prevWarm.sentMsgId!]) } : {}),
  };
}

interface Wake {
  line: Line;
  reason: Reason;
  history: readonly Line[];
  receivedAtMs: number;
  expiresAtMs: number;
  triggerKey: string;
  fingerprint?: string;
}

interface Branch {
  group: string;
  driver: OneBot;
  account: string;
  budget: WakeBudget;
  enabled: () => boolean;
}

export interface WorldOptions {
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  ambientRng?: () => number;
  burst?: Partial<BurstConfig>;
  heartbeat?: OneBotOptions;
  stickerSeparatePauseMs?: number;
  bubbleSplitPauseMs?: number;
  stickerFetcher?: typeof fetch;
  /** Optional media download fetcher injection for offline testing. */
  mediaFetcher?: typeof fetch;
}

type SendHandler = (
  turn: string,
  text: string,
  signal?: AbortSignal,
  sticker?: Mood,
  stickerFolder?: string,
  attachments?: string[],
) => Promise<ToolOutcome & {
  delivery?: 'accepted' | 'unknown' | 'partial' | 'rejected';
  messageId?: string;
  items?: UnitDeliveryResult[];
}>;
type SkipHandler = Parameters<typeof skipTool>[0];
type SummaryHandler = Parameters<typeof summaryTool>[0];
type SearchHandler = Parameters<typeof searchTool>[0];

function sceneLimitsOf(cfg: QQMoteConfigSection): SceneLimits {
  try {
    const s = resolveSceneConfig(cfg.scene);
    return { maxLines: s.maxLines, maxTokens: s.maxTokens, maxAgeMs: s.maxAgeHours * 3600_000 };
  } catch {
    return {};
  }
}

export type TurnImageSlotSourceStatus =
  | 'ready'
  | 'no_source'
  | 'mixed_reply_and_image'
  | 'multi_message'
  | 'unsupported_combo'
  | 'quote_unavailable'
  | 'indirect_or_empty_quote'
  | 'source_truncated'
  | 'too_many_images'
  | 'ambient_disallowed';

export type ResolvedTurnImageSlots =
  | {
      status: 'ready';
      sourceKind: 'current' | 'quoted';
      sourceMsgId: string;
      totalSlots: number;
      slots: readonly LineImageSlot[];
    }
  | {
      status: Exclude<TurnImageSlotSourceStatus, 'ready'>;
      totalSlots: number;
      reason: string;
    };

/**
 * Pure single-source image slot resolver for the current turn.
 * Accepts ONLY:
 *  1. The current message when it has ordinary images and no reply quote.
 *  2. A text/mention-only direct reply to a single readable message with ordinary images.
 * Rejects mixed reply+image, multi-message splits, forwards, indirect/empty/recalled/truncated quotes, >4 images, and ambient turns.
 */
export function resolveTurnImageSlotSource(params: {
  isAmbient: boolean;
  rawLine: Line;
  linkedLines: readonly Line[];
  findQuotedLine: (replyId: string) => { line?: Line; recalled?: boolean; permitted?: boolean };
}): ResolvedTurnImageSlots {
  const { isAmbient, rawLine, linkedLines, findQuotedLine } = params;
  if (isAmbient) {
    return { status: 'ambient_disallowed', totalSlots: 0, reason: '旁听回合不开放参考图读取。' };
  }

  if (linkedLines.length > 1) {
    const otherLines = linkedLines.filter(l => l.id !== rawLine.id);
    const otherHasImage = otherLines.some(l => (l.totalOrdinaryImages ?? 0) > 0);
    const anyHasReply = linkedLines.some(l => Boolean(l.reply));
    const anyHasImage = linkedLines.some(l => (l.totalOrdinaryImages ?? 0) > 0);
    if (otherHasImage || (anyHasReply && anyHasImage)) {
      return {
        status: 'multi_message',
        totalSlots: 0,
        reason: '不支持将参考图拆成多条消息发送，请把所有参考图放在同一条消息里重发，或直接回复那条带图消息。',
      };
    }
  }

  if (rawLine.forwards?.length) {
    return {
      status: 'unsupported_combo',
      totalSlots: 0,
      reason: '不支持从合并转发消息中读取参考图，请把图片放在同一条普通消息里发送。',
    };
  }

  const currentCount = rawLine.totalOrdinaryImages ?? 0;
  if (currentCount > 0 && rawLine.reply) {
    return {
      status: 'mixed_reply_and_image',
      totalSlots: 0,
      reason: '不支持在引用回复的同时附带新图片；请把所有参考图放在同一条消息里发送，或仅用文字直接回复那条带图消息。',
    };
  }

  let sourceKind: 'current' | 'quoted';
  let sourceLine: Line;
  if (currentCount > 0) {
    sourceKind = 'current';
    sourceLine = rawLine;
  } else if (rawLine.reply) {
    if ((rawLine.media?.length ?? 0) > 0 || (rawLine.forwards?.length ?? 0) > 0) {
      return {
        status: 'unsupported_combo',
        totalSlots: 0,
        reason: '直接回复有图消息时，本条消息只能包含文字和提及，请勿混入其他媒体或转发。',
      };
    }
    const quoted = findQuotedLine(rawLine.reply);
    if (
      quoted.permitted === false
      || quoted.recalled
      || !quoted.line
      || quoted.line.ignored
      || quoted.line.archivedMedia
      || quoted.line.forwards?.length
    ) {
      return {
        status: 'quote_unavailable',
        totalSlots: 0,
        reason: '引用的原消息已撤回、不可读或内容不完整，请把需要的参考图放在同一条消息里重发。',
      };
    }
    if ((quoted.line.totalOrdinaryImages ?? 0) === 0) {
      return {
        status: 'indirect_or_empty_quote',
        totalSlots: 0,
        reason: '被直接回复的那条消息里没有普通图片（不支持间接引用或追溯历史），请直接回复带图消息或同条重发。',
      };
    }
    sourceKind = 'quoted';
    sourceLine = quoted.line;
  } else {
    return {
      status: 'no_source',
      totalSlots: 0,
      reason: '当前消息没有可用的参考图；请把所有参考图放在同一条消息里配文字发送，或直接回复那条带图消息。',
    };
  }

  if (sourceLine.imageSlotsTruncated) {
    return {
      status: 'source_truncated',
      totalSlots: 0,
      reason: '原消息内容被截断，无法确认图片准确编号，请精简后把参考图放在同一条消息里重发。',
    };
  }

  const totalSlots = sourceLine.totalOrdinaryImages ?? 0;
  if (totalSlots > MAX_ATTACHMENTS) {
    return {
      status: 'too_many_images',
      totalSlots,
      reason: `单条消息最多支持 ${MAX_ATTACHMENTS} 张图片，当前有 ${totalSlots} 张，请精简到 ${MAX_ATTACHMENTS} 张以内后重发。`,
    };
  }

  return {
    status: 'ready',
    sourceKind,
    sourceMsgId: sourceLine.id,
    totalSlots,
    slots: sourceLine.imageSlots ?? [],
  };
}

interface TurnImageSlotState {
  resolved: ResolvedTurnImageSlots;
  sourceRecalled?: boolean;
  capturedRawByUrl: Map<string, RawMediaCaptureEntry>;
  budget: { left: number };
  signal: AbortSignal;
}

interface LiveTurnOrigin {
  account: string;
  conversationKind: 'group' | 'dm';
  realConversationId: string;
  opaqueConversationId: string;
  realActorId: string;
  opaqueActorId: string;
  realTriggerMsgId: string;
  opaqueTriggerId: string;
  isRoomAdmin: boolean;
  recalled?: boolean;
  limits: ChatLimits;
  /** Optional plain trigger message text of this turn only (no quoted body, no history). */
  triggerText?: string;
  /** Ephemeral turn-only image slot state; never attached to long-lived messageOrigins. */
  imageSlotState?: TurnImageSlotState;
}

const MAX_TRIGGER_PLAIN_TEXT_CHARS = 1200;

/**
 * Extract plain user-typed trigger text for the current non-ambient turn only.
 * Never includes quoted message body, prior history lines, or passerby messages.
 * Mention objects are mapped to @label or @提及 (never raw platform account IDs).
 */
export function extractTrustedTriggerPlainText(
  lines: readonly Line[],
  people?: ReadonlyArray<{ id?: string; accountId?: string; label?: string }>,
): string | undefined {
  if (!lines.length) return undefined;
  const labelById = new Map<string, string>();
  if (people) {
    for (const p of people) {
      const lbl = typeof p.label === 'string' && p.label.trim() ? p.label.trim() : '';
      if (!lbl) continue;
      if (p.id) labelById.set(p.id, lbl);
      if (p.accountId) labelById.set(p.accountId, lbl);
    }
  }
  const rows: string[] = [];
  for (const row of lines) {
    const pieces: string[] = [];
    for (const part of row.parts) {
      if (typeof part === 'string') {
        pieces.push(part);
      } else if (part && typeof part === 'object' && typeof part.at === 'string') {
        const lbl = labelById.get(part.at);
        pieces.push(lbl ? `@${lbl}` : '@提及');
      }
    }
    const joined = pieces.join('').trim();
    if (joined) rows.push(joined);
  }
  const full = rows.join('\n').trim();
  if (!full) return undefined;
  const chars = Array.from(full);
  return chars.length > MAX_TRIGGER_PLAIN_TEXT_CHARS
    ? chars.slice(0, MAX_TRIGGER_PLAIN_TEXT_CHARS).join('')
    : full;
}

interface SingleShared {
  legacySegment?:string;
  chat?:ChatLink;
  ctx: WorldContext<QQMoteConfigSection>;
  host: WorldHost;
  self: string;
  accountScope: string;
  primaryScope: string;
  sceneLimits: SceneLimits;
  driver: OneBot;
  monitor: Monitor;
  queue: TurnQueue;
  budget: WakeBudget;
  mediaCache: MediaCache;
  forwardCache: Map<string, string>;
  burst: BurstConfig;
  groupBurst: BurstConfig;
  followup: boolean;
  ambient: AmbientGate;
  archive: ArchiveStore;
  stickers: StickerLibrary;
  stealer: StickerStealer;
  stickerSeparatePauseMs: number;
  bubbleSplitPauseMs?: number;
  mediaFetcher?: typeof fetch;
  notices: NoticeCooldown;
  digestSupported: boolean;
  warmSlotSupported: boolean;
  recent: Map<string, Set<string>>;
  routes: Map<string, SendHandler>;
  skips: Map<string, SkipHandler>;
  summaries: Map<string, SummaryHandler>;
  searches: Map<string, SearchHandler>;
  turnOrigins: Map<string, LiveTurnOrigin>;
  messageOrigins: Map<string, LiveTurnOrigin>;
  lastFailure: number;
  previousCursor: number;
  drainPromise?: Promise<void>;
  groups?: Groups;
  dms: Map<string, DmChannel>;
  isOnline(): boolean;
  enabled(group: string): boolean;
  ensureDrained(): Promise<void>;
  maybeScheduleDigest(groupId: string, scope: string): void;
  scopeLabel(kind: 'group' | 'dm', id: string): string;
  deliveryBindings?: DeliveryBindingsStore;
}

function bucket(s:SingleShared,scope:string) {
  return s.chat?.bucket(scope)??(s.legacySegment?opaqueId(scope,`history:${s.legacySegment}`):scope);
}

function archiveBotReply(s: SingleShared, group: string, trace: Summary, line: Line) {
  if (!s.ctx.cfg.archive?.enabled) return;
  const partition = bucket(s, trace.scope);
  try {
    const saved = s.archive.appendMessage(partition, group, line);
    if (saved && s.chat) s.monitor.linkReply(trace, partition, line.id, line.atMs);
  } catch { s.host.log.warn('写入群聊回复失败'); }
}

function archiveTurn(s:SingleShared,view:Scene & {rows:Line[]},line:Line,event:Parameters<WorldHost['pushEvent']>[0]) {
  return s.chat?s.chat.archive(event,view,line):s.host.pushEvent(event,{deliver:false});
}
function combineSignals(a: AbortSignal, b?: AbortSignal): AbortSignal {
  return b && b !== a ? AbortSignal.any([a, b]) : a;
}

/** 归档键负责拦截平台重放；同一现场重试和温槽重置共用一个唤醒名额。 */
async function runFork(s: SingleShared, event: EventEnvelope, slot: Slot, active: () => boolean, options: {
  mode: TurnMode;
  reservation: string;
  request: CognitionRequest;
  setTrace(trace?: Summary): void;
  delivered?(at: number): void;
}) {
  const { cognition } = s.host;
  const { signal } = slot;
  let submittedAt = 0;
  const trace = await s.monitor.run(event, slot, active, options.mode, async t => {
    if (!cognition || !active()) return { error: 'Cancelled' };
    const onAbort = () => {
      void cognition.request(s.chat?.cancel(t.turn)??{ brief: JSON.stringify({ v: 2, op: 'cancel', turn: t.turn }) })
        .catch(() => s.host.log.warn('未能通知 Bot 取消临时会话'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    options.setTrace(t);
    submittedAt = Date.now();
    s.budget.submitted(options.reservation, submittedAt);
    try {
      return s.chat ? await s.chat.execute(event,options.request) : await cognition.request(options.request);
    } finally {
      options.setTrace(undefined);
      signal.removeEventListener('abort', onAbort);
    }
  });
  if (trace.calls > 0 || trace.failedAtMs !== undefined || trace.state === 'silent' || trace.state === 'confirmed'
      || trace.state === 'partial' || trace.state === 'uncertain' || trace.state === 'rejected') {
    s.budget.settle(options.reservation, submittedAt);
    options.delivered?.(submittedAt);
  }
  if (trace.failedAtMs) s.lastFailure = Math.max(s.lastFailure, trace.failedAtMs);
  return trace;
}

const RECENT_STICKER_RING = 8;

function pushRecentSticker(ring: string[], digest: string): void {
  const idx = ring.indexOf(digest);
  if (idx >= 0) ring.splice(idx, 1);
  ring.push(digest);
  if (ring.length > RECENT_STICKER_RING) ring.shift();
}

function stickerDayKey(timezone: string, nowMs = Date.now()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(nowMs);
  } catch {
    return new Date(nowMs).toISOString().slice(0, 10);
  }
}

function pauseAbortable(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve(!signal?.aborted);
  return new Promise(resolve => {
    const onAbort = () => { clearTimeout(timer); resolve(false); };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    timer.unref();
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function stickerGapOf(stickersCfg: QQMoteConfigSection['stickers']): number {
  try { return resolveStickerGap(stickersCfg); } catch { return 2; }
}

function resolveStickerSend(
  botDir: string,
  stickersCfg: QQMoteConfigSection['stickers'],
  textNeeded: number,
  allows: boolean,
  sticker: Mood | undefined,
  context: string,
  recentStickers?: readonly string[],
  dayCount = 0,
  stickerFolder?: string,
  lib?: StickerLibrary,
): { image?: PickedSticker; deliveryMode: StickerDeliveryMode; skipReason?: string } {
  const cfg = safeStickerConfig(stickersCfg);
  if (!sticker) return { deliveryMode: cfg.deliveryMode };
  if (!cfg.enabled) return { deliveryMode: cfg.deliveryMode, skipReason: '未开启贴纸' };
  if (textNeeded > 0) return { deliveryMode: cfg.deliveryMode, skipReason: `连图冷却剩 ${textNeeded} 条` };
  if (!allows) return { deliveryMode: cfg.deliveryMode, skipReason: '群内静默期' };
  if (cfg.maxPerGroupPerDay > 0 && dayCount >= cfg.maxPerGroupPerDay) {
    return { deliveryMode: cfg.deliveryMode, skipReason: '今日表情已达上限' };
  }
  const image = lib
    ? lib.pick(sticker, context, recentStickers, stickerFolder ? { folder: stickerFolder } : undefined)
    : pickSticker(botDir, sticker, context, recentStickers, stickerFolder ? { folder: stickerFolder } : undefined);
  if (!image) return { deliveryMode: cfg.deliveryMode, skipReason: `${sticker}暂无可用通用图` };
  return { image, deliveryMode: cfg.deliveryMode };
}

function sendReceiptText(
  image: unknown,
  sticker: Mood | undefined,
  skipReason?: string,
  trimmed = false,
  separate = false,
): string {
  const note = trimmed ? '（已按长度预算精简）' : '';
  if (image) return separate ? `平台已确认发送文字与独立表情气泡${note}` : `平台已确认图文消息${note}`;
  if (sticker) return `平台已确认发送，仅文字${skipReason ? `（${skipReason}）` : ''}${note}`;
  return `平台已确认发送${note}`;
}

/** 单 Core 并发模式下的轻量群通道：无独立 Core/Provider，仅维护当日现场与限流。 */
class GroupChannel implements Lane {
  readonly id = 'qqmote';
  readonly scope: string;
  private buffer?: SceneBuffer;
  private limits?: ChatLimits;
  private echoes?: EchoBook;
  private readonly sent = new Map<string, number>();
  private readonly recentStickers: string[] = [];
  private stickerDay = { key: '', count: 0 };
  private textNeeded = 0;
  private pullAt = 0;
  private readonly owner?: string;
  private readonly recent: Set<string>;
  private closed = false;
  private since = 0;
  private needsGapPull = false;
  private lastReactAtMs = 0;
  private ambientTimer?: NodeJS.Timeout;
  private ambientFirstAtMs?: number;
  private warm?: ChannelWarmState;
  private readonly burst: GroupTurns;

  constructor(private readonly s: SingleShared, readonly group: string) {
    this.scope = opaqueId(s.self, group);
    this.recent = s.recent.get(this.scope) ?? new Set();
    this.burst = new GroupTurns(s.groupBurst, () => s.followup, () => s.queue.dropFollowup(this.scope));
    const { sharedAccount } = s.ctx.cfg;
    if (sharedAccount.enabled) {
      this.owner = sharedAccount.label.trim() || '号主';
      this.echoes = new EchoBook(s.ctx.dataDir, this.scope);
    }
  }

  envPromptVars() { return null; }
  tools() { return []; }

  async start() {
    await seedLegacy(this.s.ctx.dataDir, this.scope, this.recent);
    if (this.recent.size) this.s.recent.set(this.scope, this.recent);
  }

  async stop() {
    this.closed = true;
    await this.suspend();
  }

  listening() { return !this.closed && this.s.isOnline() && this.s.enabled(this.group); }
  count() { return this.buffer?.count(Date.now()) ?? 0; }
  usage() { return this.limits?.stats; }
  private getLimits(): ChatLimits {
    return this.limits ??= new ChatLimits(
      () => effectiveGroupLimits(this.s.ctx.cfg, this.group),
      this.s.ctx.timezone,
      () => this.s.host.log.info('个人唤醒已达上限'),
    );
  }
  sendWindow(now = Date.now()): SendWindowSnapshot {
    return this.limits
      ? this.limits.sendWindowSnapshot(now)
      : idleSendWindowSnapshot(effectiveGroupLimits(this.s.ctx.cfg, this.group));
  }
  setBackoff(active: boolean) { if (this.limits) this.limits.backoff = active; }
  reset() { this.limits?.reset(); }
  clearEchoes() { this.echoes?.clear(); }
  proactiveLimits(): ChatLimits { return this.getLimits(); }
  markProactivePending(outgoing: string, raw: string, at = Date.now()): void {
    try { this.echoes?.markPair(outgoing, raw, at); } catch { /* ignore */ }
  }
  recordProactiveConfirmed(outgoing: string, raw: string, sentAt: number, msgId: string, hasImage = false, confirmedAt = Date.now()): void {
    if (!msgId) return;
    try { this.echoes?.markPair(outgoing, raw, sentAt, msgId); } catch { /* ignore */ }
    this.sent.delete(msgId);
    this.sent.set(msgId, confirmedAt);
    if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
    const botLine: Line = {
      id: msgId, sender: this.s.self, label: '你', atMs: Math.floor(confirmedAt / 1000) * 1000,
      parts: hasImage ? [raw, '[表情]'] : [raw], called: false, bot: true, mention: false, intact: !hasImage,
    };
    const buffer = this.buffer ??= new SceneBuffer(this.s.ctx.timezone, this.s.sceneLimits);
    buffer.acceptBotEcho(botLine, confirmedAt);
    this.s.chat?.observe(this.scope, msgId);
    if (this.s.ctx.cfg.archive?.enabled) {
      try { this.s.archive.appendMessage(bucket(this.s, this.scope), this.group, botLine); } catch { /* ignore */ }
    }
  }
  recordProactiveStickerConfirmed(msgId: string, confirmedAt = Date.now()): void {
    if (!msgId) return;
    this.sent.delete(msgId);
    this.sent.set(msgId, confirmedAt);
    if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
    this.buffer?.remove(msgId);
    this.s.chat?.observe(this.scope, msgId);
  }
  markDeliveryTextPending(text: string, at = Date.now()): void {
    const clean = text.trim();
    if (!clean) return;
    try { this.echoes?.markPair(clean, clean, at); } catch { /* ignore */ }
  }
  recordDeliveryTextConfirmed(text: string, sentAt: number, msgId: string, confirmedAt = Date.now()): void {
    const clean = text.trim();
    if (!msgId) return;
    if (clean) {
      try { this.echoes?.markPair(clean, clean, sentAt, msgId); } catch { /* ignore */ }
    }
    this.sent.delete(msgId);
    this.sent.set(msgId, confirmedAt);
    if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
    if (clean) {
      const botLine: Line = {
        id: msgId, sender: this.s.self, label: '你', atMs: Math.floor(confirmedAt / 1000) * 1000,
        parts: [clean], called: false, bot: true, mention: false, intact: true,
      };
      const buffer = this.buffer ??= new SceneBuffer(this.s.ctx.timezone, this.s.sceneLimits);
      buffer.acceptBotEcho(botLine, confirmedAt);
      this.s.chat?.observe(this.scope, msgId);
      if (this.s.ctx.cfg.archive?.enabled) {
        try { this.s.archive.appendMessage(bucket(this.s, this.scope), this.group, botLine); } catch { /* ignore */ }
      }
    }
  }
  recordDeliveryMediaConfirmed(msgId: string, kind: 'image' | 'audio' | 'video' | 'file', confirmedAt = Date.now()): void {
    if (!msgId) return;
    const label = kind === 'image' ? '[图片]' : kind === 'audio' ? '[语音]' : kind === 'video' ? '[视频]' : '[文件]';
    this.sent.delete(msgId);
    this.sent.set(msgId, confirmedAt);
    if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
    try { this.echoes?.mark(label, confirmedAt, msgId); } catch { /* ignore */ }
    this.s.chat?.observe(this.scope, msgId);
    const buffer = this.buffer ??= new SceneBuffer(this.s.ctx.timezone, this.s.sceneLimits);
    buffer.acceptBotEcho({
      id: msgId, sender: this.s.self, label: '你', atMs: Math.floor(confirmedAt / 1000) * 1000,
      parts: [label], called: false, bot: true, mention: false, intact: false,
    }, confirmedAt);
  }
  discardHistory() {
    this.burst.cancel();
    this.clearAmbientTimer();
    this.warm=undefined;
    this.buffer?.discardHistory();
    this.sent.clear();
  }

  private clearAmbientTimer(resetAnchor = true) {
    if (this.ambientTimer) {
      clearTimeout(this.ambientTimer);
      this.ambientTimer = undefined;
    }
    if (resetAnchor) this.ambientFirstAtMs = undefined;
  }

  async suspend(opts?: SuspendOptions) {
    this.limits?.releaseReservations();
    this.burst.cancel();
    this.clearAmbientTimer();
    this.s.queue.cancel(this.scope);
    this.warm = undefined;
    if (opts?.preserveContext) {
      // 允许瞬断恢复后的下一次唤醒立刻补拉一次群史，填补断线期间的短缺口。
      this.pullAt = 0;
      this.needsGapPull = true;
      return;
    }
    this.since = Date.now();
    this.sent.clear();
    this.buffer?.clear();
    this.s.mediaCache.clear(this.scope);
  }

  input(raw: Record<string, unknown>) {
    if (!this.listening()) return;
    const { ctx, self, host } = this.s;
    const line = normalize(raw, this.group, self, ctx.cfg.wakeWords, this.owner);
    if (!line) return;
    tagPeerBot(line, ctx.cfg);
    const now = Date.now();
    for (const [id, at] of this.sent) {
      if (now < at + CONFIRMED_TTL_MS) break;
      this.sent.delete(id);
    }
    if (this.sent.has(line.id) || this.echoes?.matches(line)) return;
    const triggerKey = opaqueId(this.scope, `message:${line.id}`);
    const buffer = this.buffer ??= new SceneBuffer(ctx.timezone, this.s.sceneLimits);
    if (this.recent.has(triggerKey) || !buffer.accept(line, now)) return;
    const followUp = line.atMs + LIVE_STALE_MS > now && this.burst.accepts(line, ctx.cfg.media.enabled);
    if (ctx.cfg.archive?.enabled) {
      let replay = false;
      try {
        this.s.archive.appendMessage(bucket(this.s,this.scope), this.group, line, {
          identityScope:this.scope,
          followUp,
          onReplay: () => { replay = true; },
          accountScope: this.s.accountScope,
          labelOf: sender => buffer.labelOf(sender),
          onDigestReady: () => this.s.maybeScheduleDigest(this.group, this.scope),
        });
      } catch {
        host.log.warn('写入群聊流水账失败');
      }
      if (replay) return buffer.markReplay(line);
    } else buffer.trackWithoutArchive(line, followUp);
    this.s.chat?.observe(this.scope,line.id);
    this.burst.observeGroupLine(line);
    this.s.stealer.observe(this.scope, line, this.group);
    this.s.ambient.observe(this.group, line, now);
    const allowOwnerWake = !!this.owner && ctx.cfg.sharedAccount?.wakeOnOwner === true;
    if ((line.shared && (!allowOwnerWake || this.echoes?.matchesRecentText(line))) || line.ignored || line.atMs + LIVE_STALE_MS <= now) return;
    const limits = this.getLimits();
    const quote = localQuote(line, buffer, ctx.cfg.archive?.enabled ? this.s.archive : undefined, bucket(this.s,this.scope), self, this.since, now);
    const reason = groupReason(line, ctx.cfg.wakeOnReply, this.sent, quote, allowOwnerWake);
    if (!reason) {
      if (!line.shared) {
        // 同一发言人在等句聚窗内发来的无 @ 补句直接并入本轮触发，避免先回「怎么啦」再漏听真正的问题。
        if (followUp) {
          this.clearAmbientTimer();
          this.burst.add(buffer, line, triggerKey);
          return;
        }
        if (ctx.cfg.ambient?.enabled) this.scheduleAmbient(line, now, buffer, limits);
      }
      return;
    }
    this.clearAmbientTimer();
    this.s.ambient.onDirectWake(this.group, now);
    const blocked = limits.check(line.sender, fingerprint(line), now) || (this.s.budget.full(now) ? 'global' : undefined);
    if (blocked) {
      limits.stats.blocked++;
      host.log.emit('info', '群聊唤醒限流', { event: 'group-limited', data: { scope: this.scope, reason: blocked } });
      return;
    }
    this.burst.start(buffer, line, reason, triggerKey, ctx.cfg.wakeWords, quote,
      req => this.enqueueGroup(req, buffer, limits));
  }

  handleRecall(rawMsgId: string): boolean {
    if (!rawMsgId) return false;
    this.burst.cancelByMessage(rawMsgId);
    const q1 = this.s.queue.cancelByTrigger(this.scope, opaqueId(this.scope, `message:${rawMsgId}`));
    const q2 = this.s.queue.cancelByTrigger(this.scope, opaqueId(this.scope, `ambient:${rawMsgId}`));
    const removed = this.buffer?.remove(rawMsgId);
    if (removed?.media?.length) {
      this.s.mediaCache.deleteUrls(this.scope, removed.media.map(m => m.url));
    }
    if (this.s.ctx.cfg.archive?.enabled) {
      try { this.s.archive.deleteMessage(bucket(this.s, this.scope), rawMsgId); } catch { /* ignore */ }
    }
    if (this.s.chat?.has('invalidate-message')) {
      void this.s.chat.invalidate('group', this.scope, rawMsgId);
    }
    this.s.deliveryBindings?.markMessageRecalled(this.group, rawMsgId, 'group');
    const opTrigger = opaqueId(this.scope, `message:${rawMsgId}`);
    const originEntry = this.s.messageOrigins.get(`${this.scope}:${opTrigger}`);
    if (originEntry) originEntry.recalled = true;
    for (const live of this.s.turnOrigins.values()) {
      if (live.opaqueConversationId !== this.scope) continue;
      if (live.opaqueTriggerId === opTrigger) live.recalled = true;
      if (live.imageSlotState?.resolved.status === 'ready' && live.imageSlotState.resolved.sourceMsgId === rawMsgId) {
        live.imageSlotState.sourceRecalled = true;
      }
    }
    if (this.s.chat?.supportsRoomPolicy) {
      const ep = this.s.deliveryBindings?.getIdentityEpoch(this.s.self, this.group) ?? 1;
      void this.s.chat.notifyMessageRevoked(opTrigger, { conversationKind: 'group', opaqueConvId: this.scope, identityEpoch: ep });
    }
    return Boolean(q1 || q2 || removed);
  }

  private async sendNoticeFixed(bodyText: string, mentionUser?: string): Promise<boolean> {
    if (!this.listening() || !bodyText.trim()) return false;
    const { ctx, driver, self, host } = this.s;
    const limits = this.getLimits();
    const outgoing = await applySignature(bodyText, safeSignatureConfig(ctx.cfg.signature), {
      isDm: false, timezone: ctx.timezone,
    });
    const at = Date.now();
    const normalReserve = this.s.chat?.supportsDeferredDelivery && this.s.deliveryBindings?.hasActiveBindingsInRoom('group', this.group, at)
      ? (ctx.cfg.policy?.deliveryReserve ?? 1)
      : 0;
    if (!this.listening() || !limits.claimSend(at, { priority: 'normal', deliveryReserve: normalReserve })) return false;
    try { this.echoes?.markPair(outgoing, bodyText, at); } catch { return false; }
    const receipt = await driver.send(this.group, undefined, outgoing, undefined, undefined, mentionUser);
    if (receipt.kind !== 'confirmed') return false;
    limits.stats.confirmed++;
    try { this.echoes?.markPair(outgoing, bodyText, at, receipt.id); } catch { host.log.warn('仅保留回复摘要'); }
    const confirmed = Date.now();
    this.sent.delete(receipt.id);
    this.sent.set(receipt.id, confirmed);
    if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
    const botLine: Line = {
      id: receipt.id, sender: self, label: '你', atMs: Math.floor(confirmed / 1000) * 1000,
      parts: [bodyText], called: false, bot: true, mention: false, intact: true,
    };
    const buffer = this.buffer ??= new SceneBuffer(ctx.timezone, this.s.sceneLimits);
    buffer.acceptBotEcho(botLine, confirmed);
    this.s.chat?.observe(this.scope, receipt.id);
    if (ctx.cfg.archive?.enabled) {
      try { this.s.archive.appendMessage(bucket(this.s, this.scope), this.group, botLine); } catch { /* ignore */ }
    }
    return true;
  }

  async handlePoke(parsed: ParsedPokeNotice): Promise<void> {
    if (!this.listening()) return;
    const { ctx, driver, host } = this.s;
    const pokeCfg = safePokeConfig(ctx.cfg.poke);
    if (pokeCfg.mode === 'off' || safeIgnoreUsers(ctx.cfg.ignoreUsers).has(parsed.sender)) return;
    if (!this.s.notices.allow(this.scope, 'poke', pokeCfg.cooldownSec)) return;
    const buffer = this.buffer ??= new SceneBuffer(ctx.timezone, this.s.sceneLimits);
    const name = buffer.labelOf(parsed.sender)
      ?? await driver.groupMemberName(this.group, parsed.sender)
      ?? '群友';
    const groupLabel = this.s.scopeLabel('group', this.group);
    if (pokeCfg.mode === 'fixed') {
      const text = pickFixedNoticeReply('poke', pokeCfg.fixedReplies, { name, action: parsed.action, group: groupLabel });
      await this.sendNoticeFixed(text);
      return;
    }
    const prompt = (pokeCfg.llmPrompt || '群友{name}刚刚{action}了你！可以简短自然地回一句（30字以内），也可以选择沉默不回~')
      .replace(/\{\{?name\}?\}/gi, name)
      .replace(/\{\{?action\}?\}/gi, parsed.action)
      .replace(/\{\{?group\}?\}/gi, groupLabel);
    const synthId = `poke:${parsed.sender}:${parsed.timeMs}:${randomUUID().slice(0, 8)}`;
    const triggerKey = opaqueId(this.scope, `message:${synthId}`);
    const eventTimeMs = Math.min(Date.now(), Math.max(Date.now() - 30_000, parsed.timeMs));
    const line: Line = {
      id: synthId, sender: parsed.sender, label: name, atMs: eventTimeMs,
      parts: [prompt], called: true, mention: false, intact: false,
      noReplyQuote: true, noContext: !pokeCfg.includeContext,
    };
    this.s.chat?.observe(this.scope, synthId);
    const limits = this.getLimits();
    this.enqueueGroup({
      line, reason: 'name', triggerKey, receivedAtMs: Date.now(),
      history: pokeCfg.includeContext ? buffer.recentTail(Date.now(), buffer.maxLines) : [],
      linked: [line],
    }, buffer, limits);
  }

  async handleWelcome(parsed: ParsedWelcomeNotice): Promise<void> {
    if (!this.listening()) return;
    const { ctx, driver, host } = this.s;
    const welcomeCfg = safeWelcomeConfig(ctx.cfg.welcome);
    if (welcomeCfg.mode === 'off') return;
    if (welcomeCfg.groups.trim()) {
      try { if (!parseIdList(welcomeCfg.groups).includes(this.group)) return; } catch { return; }
    }
    if (!this.s.notices.allow(this.scope, 'welcome', welcomeCfg.cooldownSec)) return;
    const buffer = this.buffer ??= new SceneBuffer(ctx.timezone, this.s.sceneLimits);
    const name = await driver.groupMemberName(this.group, parsed.userId) ?? '新群友';
    const groupLabel = this.s.scopeLabel('group', this.group);
    const mentionUser = welcomeCfg.mentionNewMember ? parsed.userId : undefined;
    if (welcomeCfg.mode === 'fixed') {
      const text = pickFixedNoticeReply('welcome', welcomeCfg.fixedReplies, { name, group: groupLabel });
      await this.sendNoticeFixed(text, mentionUser);
      return;
    }
    const prompt = (welcomeCfg.llmPrompt || '新群友{name}刚加入本群{group}，可以简短冒泡欢迎一句（40字以内），也可以选择沉默~')
      .replace(/\{\{?name\}?\}/gi, name)
      .replace(/\{\{?group\}?\}/gi, groupLabel);
    const synthId = `welcome:${parsed.userId}:${parsed.timeMs}:${randomUUID().slice(0, 8)}`;
    const triggerKey = opaqueId(this.scope, `message:${synthId}`);
    const eventTimeMs = Math.min(Date.now(), Math.max(Date.now() - 30_000, parsed.timeMs));
    const line: Line = {
      id: synthId, sender: parsed.userId, label: name, atMs: eventTimeMs,
      parts: [prompt], called: true, mention: false, intact: false,
      noReplyQuote: true, ...(mentionUser ? { mentionTarget: mentionUser } : {}),
      noContext: !welcomeCfg.includeContext,
    };
    this.s.chat?.observe(this.scope, synthId);
    const limits = this.getLimits();
    this.enqueueGroup({
      line, reason: 'name', triggerKey, receivedAtMs: Date.now(),
      history: welcomeCfg.includeContext ? buffer.recentTail(Date.now(), buffer.maxLines) : [],
      linked: [line],
    }, buffer, limits);
  }

  private enqueueGroup(req: GroupRequest, buffer: SceneBuffer, limits: ChatLimits) {
    const followup = req.reason === 'followup';
    const queuedAt = Date.now();
    const accepted = this.listening() && this.s.queue.add({
      scope: this.scope, sender: req.line.sender, priority: 'normal', followup, triggerKey: req.triggerKey,
      receivedAtMs: followup ? req.receivedAtMs : queuedAt,
      supplement: added => { if (!req.line.noContext) req.history = withHistory(req.line, req.history, added, buffer.maxLines); },
      run: async slot => {
        if (!req.line.noReplyQuote && !this.burst.freeze(req, buffer)) return;
        let delivered: Set<string> | undefined;
        try {
          delivered = await this.runDirect(slot, req, buffer, limits, queuedAt);
        } finally {
          if (!req.line.noReplyQuote) this.burst.finish(req, !!delivered && !slot.signal.aborted, delivered);
        }
      },
    });
    if (!accepted && !req.line.noReplyQuote) this.burst.finish(req, false);
  }

  private scheduleAmbient(line: Line, receivedAtMs: number, buffer: SceneBuffer, limits: ChatLimits) {
    this.clearAmbientTimer(false);
    let settleMs = 2500;
    try { settleMs = resolveAmbientConfig(this.s.ctx.cfg.ambient).settleMs; } catch { this.ambientFirstAtMs = undefined; return; }
    const nowAtSchedule = Date.now();
    this.ambientFirstAtMs ??= nowAtSchedule;
    // 硬上限防止热聊持续重置定时器导致旁听被饿死，最多在 max(3 * settleMs, 8s) 内完成一次评估。
    const maxSettleMs = Math.max(settleMs * 3, 8_000);
    const delayMs = Math.max(0, Math.min(settleMs, this.ambientFirstAtMs + maxSettleMs - nowAtSchedule));
    this.ambientTimer = setTimeout(() => {
      this.ambientTimer = undefined;
      this.ambientFirstAtMs = undefined;
      if (!this.listening() || this.burst.active() || this.s.queue.busy(this.scope)) return;
      const now = Date.now();
      if (receivedAtMs + QUEUE_WAIT_MS <= now) return;
      const decision = this.s.ambient.evaluate(
        this.group,
        buffer.recentWindow(now, 180_000),
        buffer.recentTail(now, 8),
        now,
      );
      if (!decision.ok) return;
      if (limits.check(line.sender, undefined, now) || this.s.budget.full(now)) return;
      const triggerKey = opaqueId(this.scope, `ambient:${line.id}`);
      if (this.recent.has(triggerKey)) return;
      const history = buffer.before(line);
      this.s.queue.add({
        scope: this.scope,
        sender: line.sender,
        receivedAtMs: now,
        priority: 'ambient',
        triggerKey,
        supplement: () => {},
        run: slot => this.runAmbient(slot, line, history, triggerKey, buffer, limits),
      });
    }, delayMs);
    this.ambientTimer.unref();
  }

  private async runDirect(
    slot: Slot,
    req: GroupRequest,
    buffer: SceneBuffer,
    limits: ChatLimits,
    queuedAt: number,
  ) {
    const { line, reason, triggerKey } = req;
    let history = req.history;
    const { signal, startedAtMs } = slot;
    const { self, host, ctx, driver, budget, routes, skips, summaries, searches } = this.s;
    const { cfg } = ctx;
    let includesMedia = false;
    const active = () => !signal.aborted && Date.now() < startedAtMs + TURN_EXEC_MS && this.listening()
      && (!includesMedia || cfg.media.enabled);
    const digest = fingerprint(line);
    const turn = randomUUID();
    const now = Date.now();
    if (!active() || this.recent.has(triggerKey)) return;
    const blocked = limits.check(line.sender, digest, now) || (!budget.reserve(turn, now) ? 'global' : undefined);
    if (blocked) {
      limits.stats.blocked++;
      host.log.emit('info', '群聊唤醒限流', { event: 'group-limited', data: { scope: this.scope, reason: blocked } });
      return;
    }
    try {
      await this.s.ensureDrained();
      if (!active()) return;
      if (limits.pauseAfterError && (now - this.s.lastFailure < 300_000 || await host.llmStalls?.(300_000))) {
        limits.stats.blocked++;
        return;
      }
      if (!active()) return;
      const cutoffMs = Math.max(this.since, this.s.chat?.fencedAtMs ?? 0);
      if (line.noContext) {
        history = [];
      } else {
        if ((!this.s.legacySegment && !this.s.chat?.fenced || this.needsGapPull) && cfg.backfill && now >= this.pullAt && (this.owner || history.length < 2 || this.needsGapPull)) {
          this.needsGapPull = false;
          this.pullAt = now + (this.owner ? 10_000 : 300_000);
          limits.stats.pulls++;
          const rows = await driver.history(this.group, self, signal, this.owner, buffer.maxLines);
          if (!active()) return;
          for (const r of rows) tagPeerBot(r, cfg);
          const added = buffer.backfill(line, rows.filter(r => cfg.backfill && r.atMs > cutoffMs
            && !this.sent.has(r.id) && !this.echoes?.matches(r)), Date.now());
          if (added.length) {
            for (const row of added) this.s.chat?.observe(this.scope, row.id);
            if (cfg.archive?.enabled) {
              try {
                for (const row of added) {
                  this.s.archive.appendMessage(bucket(this.s, this.scope), this.group, row, {
                    backfill: true,
                    accountScope: this.s.accountScope,
                    labelOf: sender => buffer.labelOf(sender),
                  });
                }
              } catch { /* ignore */ }
            }
          }
          history = withHistory(line, history, added, buffer.maxLines);
          this.s.queue.supplement(this.scope, added);
        }
        history = await recoverQuote(line, history, buffer, {
          driver, group: this.group, self, signal, owner: this.owner, cleared: cutoffMs,
          remote: !this.s.legacySegment && !this.s.chat?.fenced && cfg.backfill, media: cfg.media.enabled, sent: this.sent,
          prepare: row => {
            tagPeerBot(row, cfg);
            if (!this.s.legacySegment && !this.s.chat?.fenced && cfg.archive?.enabled) this.s.archive.restoreRepeat(bucket(this.s, this.scope), row);
          },
        });
      }
      if (!active()) return;
      if(this.s.chat?.fenced)history=history.filter(r=>this.s.chat!.permitted(this.scope,r.id));
      const expanded = await expandSceneForwards(line, history, driver, this.s.forwardCache, signal);
      if (!active()) return;
      if (!active() || !host.cognition || (!line.noReplyQuote && !buffer.count(Date.now()))) return;
      if (limits.check(line.sender, digest, Date.now()) || (limits.pauseAfterError && Date.now() - this.s.lastFailure < 300_000)) {
        limits.stats.blocked++;
        return;
      }

      const triggerPlainText = (req.linked.length ? req.linked : [line])
        .flatMap(l => l.parts.filter((p): p is string => typeof p === 'string')).join('\n');
      const replyBudget = replyBudgetFor(triggerPlainText, 'group');

      for (let attempt = 0; attempt < 2; attempt++) {
        const archiveOn = cfg.archive?.enabled === true && (!this.s.chat||this.s.chat.archives);
        const liveOnly = this.s.chat?.liveOnly(triggerKey);
        const resumed = liveOnly && attempt ? buffer.resumeAt(line) : undefined;
        if (liveOnly && attempt) {
          if (!resumed || reason==='followup') return;
          if (cfg.archive?.enabled) {
            try {
              this.s.archive.appendMessage(bucket(this.s,this.scope),this.group,resumed,{
                identityScope:this.scope,accountScope:this.s.accountScope,
                onDigestReady:()=>this.s.maybeScheduleDigest(this.group,this.scope),
              });
            } catch { host.log.warn('写入新分区失败'); }
          }
        }
        const nowAttempt = Date.now();
        const prevWarm = attempt === 0 && reason !== 'followup' && !line.noContext ? this.warm : undefined;
        const plan = planWarmIncremental(prevWarm, expanded.history, expanded.line, nowAttempt);
        const attemptTurn = attempt === 0 ? turn : randomUUID();
        const scopeMeta = {
          scopeLabel: this.s.scopeLabel('group', this.group),
          scopeExternalId: this.group,
          accountLabel: '账号跨群合并',
          accountExternalId: self,
        };
        const view = buffer.snapshot(
          resumed ?? expanded.line,
          reason,
          attemptTurn,
          this.scope,
          nowAttempt,
          liveOnly ? [] : expanded.history,
          plan.useIncremental && prevWarm
            ? {
              kind: 'group',
              accountScope: this.s.accountScope,
              ...scopeMeta,
              sinceId: prevWarm.lastMsgId,
              skipIds: plan.skipIds,
              maxLinesOverride: WARM_INCREMENTAL_CAP + 2,
              seedPeople: prevWarm.rosterOrder,
              seedLabels: prevWarm.rosterLabels,
              botSenderId: self,
            }
            : {
              kind: 'group',
              accountScope: this.s.accountScope,
              ...scopeMeta,
              botSenderId: self,
            },
        );
        if (!view || !active()) return;
        const turnImageSlots = resolveTurnImageSlotSource({
          isAmbient: false,
          rawLine: expanded.line,
          linkedLines: req.turnLines ?? req.linked,
          findQuotedLine: (replyId) => {
            if (this.s.chat?.fenced && !this.s.chat.permitted(this.scope, replyId)) {
              return { permitted: false };
            }
            const opQuote = opaqueId(this.scope, `message:${replyId}`);
            const recalled = this.s.messageOrigins.get(`${this.scope}:${opQuote}`)?.recalled === true;
            if (recalled) return { recalled: true };
            const histHit = expanded.history.find(r => r.id === replyId);
            const bufHit = buffer.find(replyId);
            const found = (histHit && !histHit.archivedMedia ? histHit : undefined)
              ?? (bufHit && !bufHit.archivedMedia ? bufHit : undefined)
              ?? histHit
              ?? bufHit;
            return { line: found, permitted: true };
          },
        });
        const capturedRawByUrl = new Map<string, RawMediaCaptureEntry>();
        const sharedByteBudget = { left: MAX_BYTES };
        const captureUrls = turnImageSlots.status === 'ready'
          ? new Set(turnImageSlots.slots.map(s => s.url).filter(Boolean))
          : undefined;
        const blobs = cfg.media.enabled && !liveOnly
          ? await attachments(view.rows, host.modelFacts, signal, {
              scope: this.scope,
              cache: this.s.mediaCache,
              ...(this.s.mediaFetcher ? { request: this.s.mediaFetcher } : {}),
              ...(captureUrls ? { captureUrls, capturedRawByUrl, sharedByteBudget } : {}),
            })
          : [];
        includesMedia = cfg.media.enabled && blobs.length > 0;
        const delivered = deliveredMediaIds(view.rows, blobs);
        if (req.imageOnly && !delivered.size) return;
        if (!active() || (!attempt && !line.noReplyQuote && !buffer.count(Date.now()))) return;
        // 总是随冷启附带 seq=1 的温槽提案：bot-mote 开启 mote.warmSlot（含热切换）时自动返回 kept=true，关闭时忽略且零开销。
        // 续接轮没有写卡工具，不能让它的工具表成为下一次普通直唤的温槽前缀。
        const warmReq = plan.useIncremental && prevWarm && view.incrementalUsed
          ? { id: prevWarm.id, seq: prevWarm.seq + 1, ...(includesMedia || line.noContext ? { sealAfter: true } : {}) }
          : { id: randomUUID(), seq: 1, ...(includesMedia || reason === 'followup' || line.noContext ? { sealAfter: true } : {}) };

        const event = await archiveTurn(this.s,view,line,{
          source: 'qqmote', type: QQMOTE_SCENE.type, senderKey: 'qqmote.group', tags: QQMOTE_SCENE.tags,
          origin: 'external', ts: nowIso(ctx.timezone), text: view.text,
          meta: {
            scene: { ...view.scene, receivedAtMs: req.receivedAtMs },
            ...(!line.noReplyQuote && reason !== 'followup' && !line.bot && !line.peerBot && !line.sharedPeer && !line.ignored && (line.repeat?.count ?? 0)<2
              && (!line.shared || (this.echoes && !this.echoes.matches(line) && !this.echoes.matchesRecentText(line))) ? {
              partnerVisit: {
                v: 1, reply: 'qqmote_reply', shared: !!line.shared,
                complete: !!(line.shared ? line.partnerComplete : line.intact)
                  && !line.reply && line.parts.every(p => typeof p === 'string')
                  && view.rows.at(-1)?.id === line.id && JSON.stringify(view.rows.at(-1)?.parts) === JSON.stringify(line.parts),
              },
            } : {}),
            triggerKey, temporary: true, primaryScope: this.s.primaryScope, accountScope: this.s.accountScope,
          },
          ...(includesMedia ? { blobs } : {}),
        });
        const scene = event.meta?.scene;
        if (!event.run || event.contextDelivery !== 'archive-only' || event.source !== 'qqmote'
            || event.origin !== 'external' || !isRecord(scene) || scene.scope !== this.scope
            || scene.wakeId !== attemptTurn || event.meta?.triggerKey !== triggerKey) {
          throw Error('Unconfirmed archive');
        }
        buffer.consumeMedia(view.rows, delivered);
        rememberKey(this.recent, triggerKey);
        this.s.recent.set(this.scope, this.recent);
        const target = Object.freeze({ group: this.group, self, message: line.id, turn: attemptTurn, cursor: event.cursor, run: event.run });
        const triggerActorObj = view.scene.people.find(p => p.ref === view.scene.actor);
        const grpTriggerText = reason === 'ambient'
          ? undefined
          : extractTrustedTriggerPlainText(req.turnLines ?? [expanded.line], view.scene.people);
        const liveOrigin: LiveTurnOrigin = {
          account: self,
          conversationKind: 'group',
          realConversationId: this.group,
          opaqueConversationId: this.scope,
          realActorId: line.sender,
          opaqueActorId: triggerActorObj?.accountId ?? triggerActorObj?.id ?? '',
          realTriggerMsgId: line.id,
          opaqueTriggerId: triggerKey,
          isRoomAdmin: line.senderRole === 'owner' || line.senderRole === 'admin',
          limits,
          ...(grpTriggerText ? { triggerText: grpTriggerText } : {}),
        };
        const msgOriginSnapshot: LiveTurnOrigin = { ...liveOrigin };
        liveOrigin.imageSlotState = {
          resolved: turnImageSlots,
          capturedRawByUrl,
          budget: sharedByteBudget,
          signal,
        };
        this.s.turnOrigins.set(attemptTurn, liveOrigin);
        this.s.messageOrigins.set(`${this.scope}:${triggerKey}`, msgOriginSnapshot);
        if (this.s.messageOrigins.size > 8192) this.s.messageOrigins.delete(this.s.messageOrigins.keys().next().value!);
        let used = false;
        let currentTrace: Summary | undefined;
        let sentMsgId: string | undefined;
        routes.set(attemptTurn, async (provided, text, cancel, sticker, stickerFolder, attachRefs) => {
          if (used || !active() || cancel?.aborted || provided !== target.turn || this.s.self !== target.self || !currentTrace) {
            return failed('现场失效或已使用');
          }
          const budgeted = applyReplyBudget(text, replyBudget);
          if (!budgeted.ok) { currentTrace.state = 'rejected'; return failed(budgeted.error); }
          const bodyText = budgeted.text;
          used = true;
          const dayKey = stickerDayKey(ctx.timezone);
          if (this.stickerDay.key !== dayKey) this.stickerDay = { key: dayKey, count: 0 };
          const wantsAttachments = Boolean(attachRefs?.length && this.s.chat?.supportsAttachments);
          const { image, deliveryMode, skipReason } = resolveStickerSend(
            ctx.botDir, cfg.stickers, this.textNeeded, limits.allowsSticker(Date.now()),
            sticker, `${triggerPlainText}\n${bodyText}`, this.recentStickers, this.stickerDay.count, stickerFolder, this.s.stickers,
          );
          const sendSignal = combineSignals(signal, cancel);
          const sigCfg = safeSignatureConfig(cfg.signature);
          const splitCfg = safeSplitConfig(cfg.split, cfg.scene);
          const rawSeparate = !!image && deliveryMode === 'separate';
          const allowSplit = splitCfg.enabled && (!this.owner || splitCfg.allowInSharedAccount);
          const canSplit = allowSplit && !rawSeparate && !line.noReplyQuote;
          const plan = canSplit
            ? planSplitBubbles(bodyText, splitCfg, this.s.bubbleSplitPauseMs)
            : { chunks: [bodyText], waitsMs: [0], cancelledByThreshold: false };
          const wantSplit = plan.chunks.length >= 2;
          const want = rawSeparate ? 2 : plan.chunks.length;
          if (sendSignal.aborted || !active()) {
            currentTrace.state = 'rejected';
            currentTrace.rejectReason = 'cancelled';
            return failed('未发送：现场已取消或失效');
          }
          const normalReserve = this.s.chat?.supportsDeferredDelivery && this.s.deliveryBindings?.hasActiveBindingsInRoom('group', this.group)
            ? (ctx.cfg.policy?.deliveryReserve ?? 1)
            : 0;
          const reservation = limits.reserveSend(want, Date.now(), { priority: 'normal', deliveryReserve: normalReserve });
          if (!reservation.ok) {
            currentTrace.state = 'rejected';
            currentTrace.rejectReason = blockToRejectReason(reservation.reason);
            host.log.emit('info', '回复发送受限', {
              event: 'send-limited',
              ev: currentTrace.cursor,
              data: { scope: this.scope, mode: 'group', reason: reservation.reason },
            });
            return failed(SEND_BLOCK_TEXT[reservation.reason]);
          }
          const { lease, granted } = reservation;
          const doSplit = wantSplit && granted >= plan.chunks.length;
          if (wantSplit && !doSplit) {
            lease.shrinkTo(1);
            host.log.emit('info', '剩余发送名额不足以拆条，自动合并为单气泡发送', {
              event: 'send-merged',
              ev: currentTrace.cursor,
              data: { scope: this.scope, mode: 'group', want: plan.chunks.length, granted },
            });
          }
          const separateMode = rawSeparate && granted >= 2;
          const effectiveImage = rawSeparate && granted < 2 ? undefined : image;
          const effectiveSkipReason = rawSeparate && granted < 2
            ? (skipReason ?? '发送额度仅剩 1 条，已优先发送正文')
            : skipReason;
          const replyToId = line.noReplyQuote ? undefined : target.message;
          const mentionId = line.mentionTarget;
          try {
            if (doSplit) {
              const rawChunks = plan.chunks;
              const outChunks = await signPlannedChunks(rawChunks, sigCfg, raw => applySignature(raw, sigCfg, {
                isDm: false, timezone: ctx.timezone, signal: sendSignal,
              }));
              if (sendSignal.aborted || !active()) {
                currentTrace.state = 'rejected';
                currentTrace.rejectReason = 'cancelled';
                return failed('未发送：现场已取消或失效');
              }
              const at1 = Date.now();
              const pre1 = lease.canAttempt(at1);
              if (!pre1.ok) {
                const r = pre1.reason === 'exhausted' ? 'send' : pre1.reason;
                currentTrace.state = 'rejected';
                currentTrace.rejectReason = blockToRejectReason(r);
                return failed(SEND_BLOCK_TEXT[r]);
              }
              try { this.echoes?.markPair(outChunks[0], rawChunks[0], at1); }
              catch { currentTrace.state = 'rejected'; currentTrace.rejectReason = 'echo_unavailable'; return failed('未发送：共号回声记录不可用'); }
              lease.beginAttempt(at1);
              currentTrace.state = 'uncertain';
              const r1 = await driver.send(target.group, replyToId, outChunks[0], sendSignal, undefined, mentionId);
              if (r1.kind === 'unknown') return { text: '发送结果未确认，勿重发', delivery: 'unknown' };
              if (r1.kind === 'rejected') { currentTrace.state = 'rejected'; currentTrace.rejectReason = 'platform_rejected'; return failed('发送失败：平台拒绝'); }
              currentTrace.state = 'confirmed';
              currentTrace.confirmedMs = Math.max(0, Date.now() - req.receivedAtMs);
              if (!this.s.chat) currentTrace.sent = outChunks.join('\n');
              limits.stats.confirmed++;
              try { this.echoes?.markPair(outChunks[0], rawChunks[0], at1, r1.id); } catch { host.log.warn('仅保留回复摘要'); }
              const c1 = Date.now();
              this.sent.delete(r1.id);
              this.sent.set(r1.id, c1);
              if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
              const b1: Line = {
                id: r1.id, sender: self, label: '你', atMs: Math.floor(c1 / 1000) * 1000,
                parts: [rawChunks[0]], called: false, bot: true, mention: false, intact: true,
              };
              buffer.acceptBotEcho(b1, c1);
              this.s.chat?.observe(this.scope, r1.id);
              req.answer = b1;
              sentMsgId = r1.id;
              archiveBotReply(this.s, this.group, currentTrace, b1);
              let confirmedCount = 1;
              let partialReason: PartialSendReason | undefined;
              let sleptMs = 0;
              let budgetCut = false;
              for (let i = 1; i < rawChunks.length; i++) {
                const isLast = i === rawChunks.length - 1;
                const w = takeSplitWaitMs(plan.waitsMs[i] ?? 0, sleptMs, splitCfg.maxTotalSec, budgetCut, this.s.bubbleSplitPauseMs !== undefined);
                sleptMs = w.nextSleptMs;
                budgetCut = w.nextBudgetCut;
                const okPause = w.waitMs > 0 ? await pauseAbortable(w.waitMs, sendSignal) : (!sendSignal.aborted && active());
                if (!okPause || sendSignal.aborted || !active()) {
                  partialReason = 'cancelled';
                  break;
                }
                const atI = Date.now();
                const stepI = lease.beginAttempt(atI);
                if (!stepI.ok) {
                  partialReason = stepI.reason === 'conflict' ? 'conflict' : stepI.reason === 'backoff' ? 'backoff' : 'send_limit';
                  break;
                }
                const rawI = rawChunks[i];
                const outI = outChunks[i];
                const attachImage = isLast ? effectiveImage : undefined;
                try { this.echoes?.markPair(outI, rawI, atI); } catch { /* ignore */ }
                const rI = await driver.send(target.group, undefined, outI, sendSignal, attachImage?.data);
                if (rI.kind === 'confirmed') {
                  confirmedCount++;
                  limits.stats.confirmed++;
                  try { this.echoes?.markPair(outI, rawI, atI, rI.id); } catch { /* ignore */ }
                  const cI = Date.now();
                  this.sent.delete(rI.id);
                  this.sent.set(rI.id, cI);
                  if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
                  const bI: Line = {
                    id: rI.id, sender: self, label: '你', atMs: Math.floor(cI / 1000) * 1000,
                    parts: attachImage ? [rawI, '[表情]'] : [rawI], called: false, bot: true, mention: false, intact: !attachImage,
                  };
                  buffer.acceptBotEcho(bI, cI);
                  this.s.chat?.observe(this.scope, rI.id);
                  req.answer = bI;
                  sentMsgId = rI.id;
                  archiveBotReply(this.s, this.group, currentTrace, bI);
                  if (attachImage) {
                    pushRecentSticker(this.recentStickers, attachImage.digest);
                    this.textNeeded = stickerGapOf(cfg.stickers);
                    this.stickerDay.count++;
                    this.s.stickers.recordUsed(attachImage.digest);
                  } else if (isLast && this.textNeeded) {
                    this.textNeeded--;
                  }
                } else if (rI.kind === 'rejected') {
                  partialReason = 'platform_rejected';
                  break;
                } else {
                  partialReason = 'unknown_receipt';
                  break;
                }
              }
              if (!line.noReplyQuote && active() && !sendSignal.aborted) {
                this.burst.onReplyDelivered(req, req.answer ?? b1, r => this.enqueueGroup(r, buffer, limits));
              }
              if (confirmedCount < rawChunks.length) {
                const reason = partialReason ?? 'second_bubble_failed';
                currentTrace.state = 'partial';
                currentTrace.partialReason = reason;
                limits.notePartial(reason, Date.now());
                host.log.emit('info', '回复仅部分送达', {
                  event: 'send-partial',
                  ev: currentTrace.cursor,
                  data: { scope: this.scope, mode: 'group', confirmedCount, totalChunks: rawChunks.length, partialReason: reason },
                });
                const msg = rawChunks.length === 2
                  ? `平台已确认发送首条，第二条未送达（${PARTIAL_REASON_LABEL[reason]}）`
                  : `平台已确认发送 ${confirmedCount}/${rawChunks.length} 条，后续气泡未送达（${PARTIAL_REASON_LABEL[reason]}）`;
                return { delivery: 'partial', text: msg };
              }
              return {
                delivery: 'accepted',
                text: sendReceiptText(effectiveImage, sticker, effectiveSkipReason, budgeted.trimmed, false),
              };
            }
            const outgoing = await applySignature(bodyText, sigCfg, {
              isDm: false, timezone: ctx.timezone, signal: sendSignal,
            });
            if (sendSignal.aborted || !active()) {
              currentTrace.state = 'rejected';
              currentTrace.rejectReason = 'cancelled';
              return failed('未发送：现场已取消或失效');
            }
            const at = Date.now();
            const pre = lease.canAttempt(at);
            if (!pre.ok) {
              const r = pre.reason === 'exhausted' ? 'send' : pre.reason;
              currentTrace.state = 'rejected';
              currentTrace.rejectReason = blockToRejectReason(r);
              return failed(SEND_BLOCK_TEXT[r]);
            }
            try { this.echoes?.markPair(outgoing, bodyText, at); }
            catch { currentTrace.state = 'rejected'; currentTrace.rejectReason = 'echo_unavailable'; return failed('未发送：共号回声记录不可用'); }
            lease.beginAttempt(at);
            if (effectiveImage && !separateMode) {
              pushRecentSticker(this.recentStickers, effectiveImage.digest);
              this.textNeeded = stickerGapOf(cfg.stickers);
            }
            currentTrace.state = 'uncertain';
            const receipt = await driver.send(target.group, replyToId, outgoing, sendSignal, separateMode ? undefined : effectiveImage?.data, mentionId);
            if (receipt.kind === 'unknown') return { text: '发送结果未确认，勿重发', delivery: 'unknown' };
            if (receipt.kind === 'rejected') { currentTrace.state = 'rejected'; currentTrace.rejectReason = 'platform_rejected'; return failed('发送失败：平台拒绝'); }
            currentTrace.state = 'confirmed';
            currentTrace.confirmedMs = Math.max(0, Date.now() - req.receivedAtMs);
            if (!this.s.chat) currentTrace.sent = outgoing;
            limits.stats.confirmed++;
            try { this.echoes?.markPair(outgoing, bodyText, at, receipt.id); } catch { host.log.warn('仅保留回复摘要'); }
            // 文字回执已足以确认本号身份，不能在独立表情的发送间隙漏掉引用。
            if (active() && !sendSignal.aborted) {
              const confirmed = Date.now();
              this.sent.delete(receipt.id);
              this.sent.set(receipt.id, confirmed);
              if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
              const attached = !!effectiveImage && !separateMode;
              const botLine: Line = {
                id: receipt.id, sender: self, label: '你', atMs: Math.floor(confirmed / 1000) * 1000,
                parts: attached ? [bodyText, '[表情]'] : [bodyText], called: false, bot: true, mention: false, intact: !attached,
              };
              buffer.acceptBotEcho(botLine, confirmed);
              this.s.chat?.observe(this.scope, receipt.id);
              req.answer = botLine;
              sentMsgId = receipt.id;
              archiveBotReply(this.s, this.group, currentTrace, botLine);
              if (!line.noReplyQuote) {
                this.burst.onReplyDelivered(req, botLine, r => this.enqueueGroup(r, buffer, limits));
              }
            }
            let separateDelivered = false;
            let partialReason: PartialSendReason | undefined;
            if (separateMode && effectiveImage) {
              if (!active() || sendSignal.aborted) {
                partialReason = 'cancelled';
              } else {
                const okDelay = await pauseAbortable(this.s.stickerSeparatePauseMs, sendSignal);
                if (!okDelay || !active() || sendSignal.aborted) {
                  partialReason = 'cancelled';
                } else {
                  const step2 = lease.beginAttempt(Date.now());
                  if (!step2.ok) {
                    partialReason = step2.reason === 'conflict' ? 'conflict' : step2.reason === 'backoff' ? 'backoff' : 'send_limit';
                  } else {
                    const stickerReceipt = await driver.sendSticker(target.group, effectiveImage.data, sendSignal);
                    if (stickerReceipt.kind === 'confirmed') {
                      separateDelivered = true;
                      pushRecentSticker(this.recentStickers, effectiveImage.digest);
                      this.textNeeded = stickerGapOf(cfg.stickers);
                      this.stickerDay.count++;
                      this.s.stickers.recordUsed(effectiveImage.digest);
                      const stickerAt = Date.now();
                      this.sent.delete(stickerReceipt.id);
                      this.sent.set(stickerReceipt.id, stickerAt);
                      if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
                    } else if (stickerReceipt.kind === 'rejected') {
                      partialReason = 'platform_rejected';
                    } else {
                      partialReason = 'unknown_receipt';
                    }
                  }
                }
              }
            } else if (effectiveImage && !separateMode) {
              this.stickerDay.count++;
              this.s.stickers.recordUsed(effectiveImage.digest);
            }
            const hasDeliveredImage = separateMode ? separateDelivered : !!effectiveImage;
            if (separateMode && !separateDelivered) {
              const reason = partialReason ?? 'sticker_failed';
              currentTrace.state = 'partial';
              currentTrace.partialReason = reason;
              limits.notePartial(reason, Date.now());
              host.log.emit('info', '回复仅部分送达', {
                event: 'send-partial',
                ev: currentTrace.cursor,
                data: { scope: this.scope, mode: 'group', partialReason: reason },
              });
            }
            if (active() && !hasDeliveredImage && this.textNeeded) this.textNeeded--;
            let attachItems: UnitDeliveryResult[] | undefined;
            let attachOverall: 'accepted' | 'partial' | 'rejected' | 'unknown' | 'skipped' | undefined;
            if (wantsAttachments && attachRefs?.length && this.s.chat) {
              const units: MediaUnitInput[] = [];
              for (let i = 0; i < attachRefs.length; i++) {
                const ref = attachRefs[i];
                const art = await this.s.chat.resolveArtifact(this.s.chat.proof().session, 'group', this.scope, ref);
                if (!art.ok) {
                  return { delivery: 'partial', messageId: sentMsgId, text: `正文已发，附件 ${ref} 授权校验失败：${art.error}` };
                }
                units.push({ unitId: `u_${i + 1}`, artifactId: art.artifactId, kind: art.mediaKind, name: art.name, mime: art.mime, bytes: art.bytes, ...(art.preserveCustomMetadata ? { preserveCustomMetadata: true } : {}) });
              }
              if (units.length) {
                const sentMedia = await sendMediaUnits({
                  driver,
                  transport: {
                    mode: ctx.cfg.mediaTransport?.mode ?? 'base64_ws',
                    sharedUploadDir: ctx.cfg.mediaTransport?.sharedUploadDir,
                    remoteUploadPrefix: ctx.cfg.mediaTransport?.remoteUploadPrefix,
                    nativeAudio: ctx.cfg.mediaTransport?.nativeAudio,
                    nativeVideo: ctx.cfg.mediaTransport?.nativeVideo,
                    allowDowngradeToFile: ctx.cfg.mediaTransport?.allowDowngradeToFile,
                    isRemoteEndpoint: ctx.cfg.mediaTransport?.isRemoteEndpoint,
                  },
                  targetKind: 'group',
                  targetId: this.group,
                  units,
                  replyTo: sentMsgId,
                  signal: sendSignal,
                  checkBeforeSend: () => active() ? { ok: true } : { ok: false, reason: '现场已失效' },
                  acquireSendSlot: () => {
                    const nowSlot = Date.now();
                    const s1 = lease.beginAttempt(nowSlot);
                    if (s1.ok) return { ok: true };
                    const extra = limits.reserveSend(1, nowSlot, { priority: 'normal', deliveryReserve: normalReserve });
                    if (!extra.ok) return { ok: false, reason: extra.reason };
                    try {
                      const s2 = extra.lease.beginAttempt(nowSlot);
                      return s2.ok ? { ok: true } : { ok: false, reason: s2.reason };
                    } finally {
                      extra.lease.release();
                    }
                  },
                });
                attachItems = sentMedia.results;
                attachOverall = sentMedia.overall;
                for (const u of sentMedia.results) {
                  if (u.status === 'accepted' && u.messageId) {
                    this.recordDeliveryMediaConfirmed(u.messageId, u.kind, Date.now());
                  }
                }
              }
            }
            const finalDelivery = (attachOverall && attachOverall !== 'accepted')
              ? (attachOverall === 'unknown' ? 'unknown' : 'partial')
              : (separateMode && !separateDelivered ? 'partial' : 'accepted');
            return {
              delivery: finalDelivery,
              ...(sentMsgId ? { messageId: sentMsgId } : {}),
              ...(attachItems ? { items: attachItems } : {}),
              text: sendReceiptText(
                hasDeliveredImage ? effectiveImage : undefined,
                sticker,
                separateMode && !separateDelivered ? `独立表情气泡未送达（${PARTIAL_REASON_LABEL[partialReason ?? 'sticker_failed']}）` : effectiveSkipReason,
                budgeted.trimmed,
                separateDelivered,
              ),
            };
          } finally {
            lease.release();
          }
        });
        skips.set(attemptTurn, (provided, skipReason, cancel, react, conflict) => {
          if (used || !active() || cancel?.aborted || provided !== target.turn || this.s.self !== target.self || !currentTrace) {
            return failed('现场失效或已使用');
          }
          used = true;
          currentTrace.state = 'silent';
          if (conflict) this.getLimits().recordConflict(Date.now());
          if (react && !line.noReplyQuote && Date.now() - this.lastReactAtMs >= 90_000) {
            this.lastReactAtMs = Date.now();
            void driver.setEmojiLike(line.id, SKIP_REACT_EMOJI_ID[react], signal).catch(() => undefined);
          }
          return { text: skipReason ? `已保持沉默：${skipReason}` : '已保持沉默' };
        });
        if (archiveOn) {
          summaries.set(attemptTurn, (provided, range, cancel) => {
            if (!active() || cancel?.aborted || provided !== target.turn || this.s.self !== target.self) {
              return failed('现场失效，无法查询本群摘要');
            }
            try { return { text: this.s.archive.getDigests(bucket(this.s,this.scope), range) }; }
            catch { return failed('读取本群摘要失败'); }
          });
          searches.set(attemptTurn, (provided, opts, cancel) => {
            if (!active() || cancel?.aborted || provided !== target.turn || this.s.self !== target.self) {
              return failed('现场失效，无法检索本群记录');
            }
            try { return { text: this.s.archive.searchMessages(bucket(this.s,this.scope), opts) }; }
            catch { return failed('检索本群记录失败'); }
          });
        }

        let trace: Summary;
        try {
          trace = await runFork(this.s, event, slot, active, {
            mode: 'group', reservation: turn,
            setTrace: t => {
              currentTrace = t;
              if (!t) return;
              t.waitMs = Math.max(0, queuedAt - req.receivedAtMs);
              t.queuedMs = Math.max(0, startedAtMs - queuedAt);
              const counts = { current: 0, quoted: 0, linked: 0, recent: 0 };
              for (const id of delivered) {
                if (id === line.id) counts.current++;
                else if (id === line.groupContext?.quote) counts.quoted++;
                else if (id === line.groupContext?.recent) counts.recent++;
                else counts.linked++;
              }
              t.mediaSources = counts;
            },
            delivered: at => limits.delivered(line.sender, digest, at),
            request: {
              brief: JSON.stringify({ v: 2, op: 'turn', turn: attemptTurn, cursor: event.cursor, run: event.run, warm: warmReq }),
              tools: archiveOn
                ? ['qqmote_reply', 'qqmote_skip', 'qqmote_summary', 'qqmote_search']
                : ['qqmote_reply', 'qqmote_skip'],
            },
          });
        } finally {
          capturedRawByUrl.clear();
          this.s.turnOrigins.delete(attemptTurn);
          routes.delete(attemptTurn);
          skips.delete(attemptTurn);
          summaries.delete(attemptTurn);
          searches.delete(attemptTurn);
        }

        if (trace.warmReset && attempt === 0 && active()) {
          this.warm = undefined;
          continue;
        }
        if (active() && reason !== 'followup' && !line.noContext && trace.warm?.kept === true && !includesMedia && (trace.state === 'confirmed' || trace.state === 'silent')) {
          this.warm = {
            id: trace.warm.id,
            seq: trace.warm.seq,
            lastMsgId: line.id,
            sentMsgId,
            lastUsedAtMs: Date.now(),
            rosterOrder: view.orderedPeople,
            rosterLabels: view.peopleLabels,
          };
        } else {
          this.warm = undefined;
        }
        if ((trace.state === 'confirmed' || trace.state === 'partial' || trace.state === 'silent') && active()
          && !trace.failedAtMs && !trace.timedOut && !trace.reason) return delivered;
        return;
      }
    } finally {
      budget.settle(turn);
    }
  }

  private async runAmbient(
    slot: Slot,
    line: Line,
    history: readonly Line[],
    triggerKey: string,
    buffer: SceneBuffer,
    limits: ChatLimits,
  ) {
    const { signal, receivedAtMs: received, startedAtMs } = slot;
    const { self, host, ctx, driver, budget, routes, skips } = this.s;
    if(this.s.chat && !this.s.chat.has('ambient')) return;
    const active = () => !signal.aborted && Date.now() < startedAtMs + TURN_EXEC_MS && this.listening()
      && ctx.cfg.ambient?.enabled === true;
    const turn = randomUUID();
    const now = Date.now();
    if (!active() || this.recent.has(triggerKey)) return;
    if (limits.check(line.sender, undefined, now) || !budget.reserve(turn, now)) return;
    try {
      await this.s.ensureDrained();
      if (!active()) return;
      if (limits.pauseAfterError && (now - this.s.lastFailure < 300_000 || await host.llmStalls?.(300_000))) return;
      const view = buffer.snapshot(line, 'ambient', turn, this.scope, Date.now(),
        history.filter(r=>this.s.chat?.permitted(this.scope,r.id)!==false), {
        kind: 'group', accountScope: this.s.accountScope, botSenderId:self,
        scopeLabel: this.s.scopeLabel('group', this.group),
        scopeExternalId: this.group,
        accountLabel: '账号跨群合并',
        accountExternalId: self,
      });
      if (!view || !active() || !host.cognition || !buffer.count(Date.now())) return;
      const event = await archiveTurn(this.s,view,line,{
        source: 'qqmote', type: QQMOTE_SCENE.type, senderKey: 'qqmote.group', tags: QQMOTE_SCENE.tags,
        origin: 'external', ts: nowIso(ctx.timezone), text: view.text,
        meta: {
          scene: { ...view.scene, receivedAtMs: received },
          triggerKey, temporary: true, primaryScope: this.s.primaryScope, accountScope: this.s.accountScope,
        },
      });
      const scene = event.meta?.scene;
      if (!event.run || event.contextDelivery !== 'archive-only' || event.source !== 'qqmote'
          || !isRecord(scene) || scene.scope !== this.scope || scene.wakeId !== turn) {
        throw Error('Unconfirmed archive');
      }
      rememberKey(this.recent, triggerKey);
      this.s.recent.set(this.scope, this.recent);
      const triggerActorObj = view.scene.people.find(p => p.ref === view.scene.actor);
      const ambientOrigin: LiveTurnOrigin = {
        account: self,
        conversationKind: 'group',
        realConversationId: this.group,
        opaqueConversationId: this.scope,
        realActorId: line.sender,
        opaqueActorId: triggerActorObj?.accountId ?? triggerActorObj?.id ?? '',
        realTriggerMsgId: line.id,
        opaqueTriggerId: triggerKey,
        isRoomAdmin: line.senderRole === 'owner' || line.senderRole === 'admin',
        limits,
      };
      this.s.turnOrigins.set(turn, ambientOrigin);
      const target = Object.freeze({ group: this.group, self, turn });
      let used = false;
      let currentTrace: Summary | undefined;
      let sentMsgId: string | undefined;
      const ambientBudget = replyBudgetFor('', 'ambient');
      routes.set(turn, async (provided, text, cancel, sticker) => {
        if (used || !active() || cancel?.aborted || provided !== target.turn || this.s.self !== target.self || !currentTrace) {
          return failed('现场失效或已使用');
        }
        const budgeted = applyReplyBudget(text, ambientBudget);
        if (!budgeted.ok) { currentTrace.state = 'rejected'; return failed(budgeted.error); }
        const bodyText = budgeted.text;
        used = true;
        const sendSignal = combineSignals(signal, cancel);
        if (sendSignal.aborted || !active()) {
          currentTrace.state = 'rejected';
          currentTrace.rejectReason = 'cancelled';
          return failed('未发送：现场已取消或失效');
        }
        const normalReserve = this.s.chat?.supportsDeferredDelivery && this.s.deliveryBindings?.hasActiveBindingsInRoom('group', this.group)
          ? (ctx.cfg.policy?.deliveryReserve ?? 1)
          : 0;
        const reservation = limits.reserveSend(1, Date.now(), { priority: 'normal', deliveryReserve: normalReserve });
        if (!reservation.ok) {
          currentTrace.state = 'rejected';
          currentTrace.rejectReason = blockToRejectReason(reservation.reason);
          host.log.emit('info', '回复发送受限', {
            event: 'send-limited',
            ev: currentTrace.cursor,
            data: { scope: this.scope, mode: 'ambient', reason: reservation.reason },
          });
          return failed(SEND_BLOCK_TEXT[reservation.reason]);
        }
        const { lease } = reservation;
        let receipt;
        try {
          const outgoing = await applySignature(bodyText, safeSignatureConfig(ctx.cfg.signature), {
            isDm: false, timezone: ctx.timezone, signal: sendSignal,
          });
          const sendAt = Date.now();
          if (sendSignal.aborted || !active()) {
            currentTrace.state = 'rejected';
            currentTrace.rejectReason = 'cancelled';
            return failed('未发送：现场已取消或失效');
          }
          const pre = lease.canAttempt(sendAt);
          if (!pre.ok) {
            const r = pre.reason === 'exhausted' ? 'send' : pre.reason;
            currentTrace.state = 'rejected';
            currentTrace.rejectReason = blockToRejectReason(r);
            return failed(SEND_BLOCK_TEXT[r]);
          }
          try { this.echoes?.markPair(outgoing, bodyText, sendAt); }
          catch { currentTrace.state = 'rejected'; currentTrace.rejectReason = 'echo_unavailable'; return failed('未发送：共号回声记录不可用'); }
          lease.beginAttempt(sendAt);
          currentTrace.state = 'uncertain';
          // 主动旁听发言不强制引用触发句、不配表情包，尽量像自然路过接一句话。
          receipt = await driver.send(target.group, undefined, outgoing, sendSignal);
          if (receipt.kind === 'unknown') return { text: '发送结果未确认，勿重发', delivery: 'unknown' };
          if (receipt.kind === 'rejected') { currentTrace.state = 'rejected'; currentTrace.rejectReason = 'platform_rejected'; return failed('发送失败：平台拒绝'); }
          currentTrace.state = 'confirmed';
          if (!this.s.chat) currentTrace.sent = outgoing;
          sentMsgId = receipt.id;
          limits.stats.confirmed++;
          try { this.echoes?.markPair(outgoing, bodyText, sendAt, receipt.id); } catch { host.log.warn('仅保留回复摘要'); }
        } finally {
          lease.release();
        }
        if (active() && !sendSignal.aborted) {
          if (this.textNeeded) this.textNeeded--;
          const confirmed = Date.now();
          this.sent.delete(receipt.id);
          this.sent.set(receipt.id, confirmed);
          if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
          const botLine: Line = {
            id: receipt.id, sender: self, label: '你', atMs: Math.floor(confirmed / 1000) * 1000,
            parts: [bodyText], called: false, bot: true, mention: false, intact: true,
          };
          buffer.acceptBotEcho(botLine, confirmed);
          this.s.chat?.observe(this.scope,receipt.id);
          archiveBotReply(this.s, this.group, currentTrace, botLine);
        }
        const trimNote = budgeted.trimmed ? '（已按长度预算精简）' : '';
        return { delivery:'accepted',text: sticker ? `平台已确认发送（旁听不配图）${trimNote}` : `平台已确认发送${trimNote}` };
      });
      skips.set(turn, (provided, skipReason, cancel, react, conflict) => {
        if (used || !active() || cancel?.aborted || provided !== target.turn || this.s.self !== target.self || !currentTrace) {
          return failed('现场失效或已使用');
        }
        used = true;
        currentTrace.state = 'silent';
        if (conflict) this.getLimits().recordConflict(Date.now());
        if (react && Date.now() - this.lastReactAtMs >= 90_000) {
          this.lastReactAtMs = Date.now();
          void driver.setEmojiLike(line.id, SKIP_REACT_EMOJI_ID[react], signal).catch(() => undefined);
        }
        return { text: skipReason ? `已保持沉默：${skipReason}` : '已保持沉默' };
      });

      const trace = await runFork(this.s, event, slot, active, {
        mode: 'ambient', reservation: turn,
        setTrace: t => { currentTrace = t; },
        request: {
          brief: JSON.stringify({ v: 2, op: 'turn', turn, cursor: event.cursor, run: event.run, ambient: true }),
          tools: ['qqmote_reply', 'qqmote_skip'],
        },
      });
      const spoke = trace.state === 'confirmed' || trace.state === 'uncertain';
      if (spoke || trace.state === 'silent' || trace.state === 'rejected' || (trace.state === 'failed' && trace.calls > 0)) {
        this.s.ambient.recordOutcome(this.group, Date.now(), spoke, sentMsgId);
      }
    } finally {
      routes.delete(turn);
      skips.delete(turn);
      this.s.turnOrigins.delete(turn);
      budget.settle(turn);
    }
  }
}

/** 单 Core 并发模式下的白名单私聊通道：与群聊完全隔离，可选跨群共享人设卡。 */
class DmChannel {
  discardHistory() {
    this.burst.cancel();
    this.warm=undefined;
    this.buffer?.discardHistory();
    this.sent.clear();
  }
  readonly scope: string;
  private buffer?: SceneBuffer;
  private limits?: ChatLimits;
  private echoes?: EchoBook;
  private readonly sent = new Map<string, number>();
  private readonly recentStickers: string[] = [];
  private stickerDay = { key: '', count: 0 };
  private textNeeded = 0;
  private readonly owner?: string;
  private readonly recent: Set<string>;
  private closed = false;
  private warm?: ChannelWarmState;
  private readonly burst: BurstCoalescer<{ line: Line; triggerKey: string; receivedAtMs: number }>;

  constructor(private readonly s: SingleShared, readonly peer: string, private readonly maxPer10Min: number) {
    this.scope = opaqueId(s.self, `dm:${peer}`);
    this.recent = s.recent.get(this.scope) ?? new Set();
    this.burst = new BurstCoalescer(s.burst);
    const { sharedAccount } = s.ctx.cfg;
    if (sharedAccount.enabled) {
      this.owner = sharedAccount.label.trim() || '号主';
      this.echoes = new EchoBook(s.ctx.dataDir, this.scope);
    }
  }

  listening() { return !this.closed && this.s.isOnline() && this.s.ctx.cfg.enabled && this.s.ctx.cfg.dm?.enabled === true; }
  count() { return this.buffer?.count(Date.now()) ?? 0; }
  usage() { return this.limits?.stats; }
  private getLimits(): ChatLimits {
    return this.limits ??= new ChatLimits(
      () => effectiveDmLimits(this.s.ctx.cfg, this.maxPer10Min),
      this.s.ctx.timezone,
      () => this.s.host.log.info('私聊个人唤醒已达上限'),
    );
  }
  sendWindow(now = Date.now()): SendWindowSnapshot {
    return this.limits
      ? this.limits.sendWindowSnapshot(now)
      : idleSendWindowSnapshot(effectiveDmLimits(this.s.ctx.cfg, this.maxPer10Min));
  }
  setBackoff(active: boolean) { if (this.limits) this.limits.backoff = active; }
  reset() { this.limits?.reset(); }
  clearEchoes() { this.echoes?.clear(); }
  proactiveLimits(): ChatLimits { return this.getLimits(); }
  markProactivePending(outgoing: string, raw: string, at = Date.now()): void {
    try { this.echoes?.markPair(outgoing, raw, at); } catch { /* ignore */ }
  }
  recordProactiveConfirmed(outgoing: string, raw: string, sentAt: number, msgId: string, hasImage = false, confirmedAt = Date.now()): void {
    if (!msgId) return;
    try { this.echoes?.markPair(outgoing, raw, sentAt, msgId); } catch { /* ignore */ }
    this.sent.delete(msgId);
    this.sent.set(msgId, confirmedAt);
    if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
    const buffer = this.buffer ??= new SceneBuffer(this.s.ctx.timezone, this.s.sceneLimits, 'dm');
    buffer.acceptBotEcho({
      id: msgId, sender: this.s.self, label: '你', atMs: Math.floor(confirmedAt / 1000) * 1000,
      parts: hasImage ? [raw, '[表情]'] : [raw], called: false, bot: true, mention: false, intact: !hasImage,
    }, confirmedAt);
    this.s.chat?.observe(this.scope, msgId);
  }
  recordProactiveStickerConfirmed(msgId: string, confirmedAt = Date.now()): void {
    if (!msgId) return;
    this.sent.delete(msgId);
    this.sent.set(msgId, confirmedAt);
    if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
    this.buffer?.remove(msgId);
    this.s.chat?.observe(this.scope, msgId);
  }
  markDeliveryTextPending(text: string, at = Date.now()): void {
    const clean = text.trim();
    if (!clean) return;
    try { this.echoes?.markPair(clean, clean, at); } catch { /* ignore */ }
  }
  recordDeliveryTextConfirmed(text: string, sentAt: number, msgId: string, confirmedAt = Date.now()): void {
    const clean = text.trim();
    if (!msgId) return;
    if (clean) {
      try { this.echoes?.markPair(clean, clean, sentAt, msgId); } catch { /* ignore */ }
    }
    this.sent.delete(msgId);
    this.sent.set(msgId, confirmedAt);
    if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
    if (clean) {
      const buffer = this.buffer ??= new SceneBuffer(this.s.ctx.timezone, this.s.sceneLimits);
      buffer.acceptBotEcho({
        id: msgId, sender: this.s.self, label: '你', atMs: Math.floor(confirmedAt / 1000) * 1000,
        parts: [clean], called: false, bot: true, mention: false, intact: true,
      }, confirmedAt);
      this.s.chat?.observe(this.scope, msgId);
    }
  }
  recordDeliveryMediaConfirmed(msgId: string, kind: 'image' | 'audio' | 'video' | 'file', confirmedAt = Date.now()): void {
    if (!msgId) return;
    const label = kind === 'image' ? '[图片]' : kind === 'audio' ? '[语音]' : kind === 'video' ? '[视频]' : '[文件]';
    this.sent.delete(msgId);
    this.sent.set(msgId, confirmedAt);
    if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
    try { this.echoes?.mark(label, confirmedAt, msgId); } catch { /* ignore */ }
    this.s.chat?.observe(this.scope, msgId);
    const buffer = this.buffer ??= new SceneBuffer(this.s.ctx.timezone, this.s.sceneLimits);
    buffer.acceptBotEcho({
      id: msgId, sender: this.s.self, label: '你', atMs: Math.floor(confirmedAt / 1000) * 1000,
      parts: [label], called: false, bot: true, mention: false, intact: false,
    }, confirmedAt);
  }

  async suspend(opts?: SuspendOptions) {
    this.limits?.releaseReservations();
    this.burst.cancel();
    this.s.queue.cancel(this.scope);
    this.warm = undefined;
    if (opts?.preserveContext) return;
    this.sent.clear();
    this.buffer?.clear();
    this.s.mediaCache.clear(this.scope);
  }

  async stop() {
    this.closed = true;
    await this.suspend();
  }

  input(raw: Record<string, unknown>) {
    if (!this.listening()) return;
    const { ctx, self, host, queue } = this.s;
    const line = normalizePrivate(raw, this.peer, self, this.owner);
    if (!line) return;
    tagPeerBot(line, ctx.cfg);
    if (line.ignored) return;
    const now = Date.now();
    for (const [id, at] of this.sent) {
      if (now < at + CONFIRMED_TTL_MS) break;
      this.sent.delete(id);
    }
    if (this.sent.has(line.id) || this.echoes?.matches(line)) return;
    const triggerKey = opaqueId(this.scope, `message:${line.id}`);
    const buffer = this.buffer ??= new SceneBuffer(ctx.timezone, this.s.sceneLimits, 'dm');
    if (this.recent.has(triggerKey) || !buffer.accept(line, now)) return;
    this.s.chat?.observe(this.scope,line.id);
    if(line.shared || line.atMs + LIVE_STALE_MS <= now) return;
    const limits = this.getLimits();
    const blocked = limits.check(line.sender, fingerprint(line, true), now) || (this.s.budget.full(now) ? 'global' : undefined);
    if (blocked) {
      limits.stats.blocked++;
      host.log.emit('info', '私聊唤醒限流', { event: 'group-limited', data: { scope: this.scope, mode: 'dm', reason: blocked } });
      return;
    }
    const bare = isBareWake(line, '', true);
    this.burst.schedule(
      line.sender,
      { line, triggerKey, receivedAtMs: now },
      { bare, now },
      merged => {
        if (!this.listening()) return;
        const history = buffer.before(merged.line);
        queue.add({
          scope: this.scope,
          sender: merged.line.sender,
          receivedAtMs: Date.now(),
          priority: 'normal',
          triggerKey: merged.triggerKey,
          supplement: () => {},
          run: slot => this.run(slot, merged.line, history, merged.triggerKey, buffer, limits),
        });
      },
      (prev, next) => ({ ...next, receivedAtMs: prev.receivedAtMs }),
    );
  }

  handleRecall(rawMsgId: string): boolean {
    if (!rawMsgId) return false;
    const q = this.s.queue.cancelByTrigger(this.scope, opaqueId(this.scope, `message:${rawMsgId}`));
    const removed = this.buffer?.remove(rawMsgId);
    if (removed?.media?.length) {
      this.s.mediaCache.deleteUrls(this.scope, removed.media.map(m => m.url));
    }
    if (this.s.chat?.has('invalidate-message')) {
      void this.s.chat.invalidate('dm', this.scope, rawMsgId);
    }
    const opTrigger = opaqueId(this.scope, `message:${rawMsgId}`);
    const originEntry = this.s.messageOrigins.get(`${this.scope}:${opTrigger}`);
    if (originEntry) originEntry.recalled = true;
    for (const live of this.s.turnOrigins.values()) {
      if (live.opaqueConversationId !== this.scope) continue;
      if (live.opaqueTriggerId === opTrigger) live.recalled = true;
      if (live.imageSlotState?.resolved.status === 'ready' && live.imageSlotState.resolved.sourceMsgId === rawMsgId) {
        live.imageSlotState.sourceRecalled = true;
      }
    }
    return Boolean(q || removed);
  }

  async handlePoke(parsed: ParsedPokeNotice): Promise<void> {
    if (!this.listening()) return;
    const { ctx, driver, host, queue } = this.s;
    const pokeCfg = safePokeConfig(ctx.cfg.poke);
    if (pokeCfg.mode === 'off' || !pokeCfg.allowDm || safeIgnoreUsers(ctx.cfg.ignoreUsers).has(parsed.sender)) return;
    if (!this.s.notices.allow(this.scope, 'poke', pokeCfg.cooldownSec)) return;
    const buffer = this.buffer ??= new SceneBuffer(ctx.timezone, this.s.sceneLimits, 'dm');
    const name = buffer.labelOf(parsed.sender) ?? this.s.scopeLabel('dm', this.peer).replace(/^私聊 · /, '') ?? '好友';
    const limits = this.getLimits();
    if (pokeCfg.mode === 'fixed') {
      const bodyText = pickFixedNoticeReply('poke', pokeCfg.fixedReplies, { name, action: parsed.action, group: '私聊' });
      const outgoing = await applySignature(bodyText, safeSignatureConfig(ctx.cfg.signature), {
        isDm: true, timezone: ctx.timezone,
      });
      const at = Date.now();
      const normalReserve = this.s.chat?.supportsDeferredDelivery && this.s.deliveryBindings?.hasActiveBindingsInRoom('dm', this.peer, at)
        ? (ctx.cfg.policy?.deliveryReserve ?? 1)
        : 0;
      if (!this.listening() || !limits.claimSend(at, { priority: 'normal', deliveryReserve: normalReserve })) return;
      try { this.echoes?.markPair(outgoing, bodyText, at); } catch { return; }
      const receipt = await driver.sendPrivate(this.peer, outgoing);
      if (receipt.kind !== 'confirmed') return;
      limits.stats.confirmed++;
      try { this.echoes?.markPair(outgoing, bodyText, at, receipt.id); } catch { host.log.warn('仅保留回复摘要'); }
      const confirmed = Date.now();
      this.sent.delete(receipt.id);
      this.sent.set(receipt.id, confirmed);
      if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
      buffer.acceptBotEcho({
        id: receipt.id, sender: this.s.self, label: '你', atMs: Math.floor(confirmed / 1000) * 1000,
        parts: [bodyText], called: false, bot: true, mention: false, intact: true,
      }, confirmed);
      this.s.chat?.observe(this.scope, receipt.id);
      return;
    }
    const prompt = (pokeCfg.llmPrompt || '好友{name}刚刚{action}了你！可以简短自然地回一句（30字以内），也可以选择沉默不回~')
      .replace(/\{\{?name\}?\}/gi, name)
      .replace(/\{\{?action\}?\}/gi, parsed.action)
      .replace(/\{\{?group\}?\}/gi, '私聊');
    const synthId = `poke:${parsed.sender}:${parsed.timeMs}:${randomUUID().slice(0, 8)}`;
    const triggerKey = opaqueId(this.scope, `message:${synthId}`);
    const eventTimeMs = Math.min(Date.now(), Math.max(Date.now() - 30_000, parsed.timeMs));
    const line: Line = {
      id: synthId, sender: parsed.sender, label: name, atMs: eventTimeMs,
      parts: [prompt], called: true, mention: false, intact: false,
      noReplyQuote: true, noContext: !pokeCfg.includeContext,
    };
    this.s.chat?.observe(this.scope, synthId);
    const history = pokeCfg.includeContext ? buffer.recentTail(Date.now(), buffer.maxLines) : [];
    queue.add({
      scope: this.scope, sender: line.sender, receivedAtMs: Date.now(), priority: 'normal', triggerKey,
      supplement: () => {},
      run: slot => this.run(slot, line, history, triggerKey, buffer, limits),
    });
  }

  private async run(
    slot: Slot,
    line: Line,
    history: readonly Line[],
    triggerKey: string,
    buffer: SceneBuffer,
    limits: ChatLimits,
  ) {
    const { signal, receivedAtMs: received, startedAtMs } = slot;
    const { self, host, ctx, driver, budget, routes, skips } = this.s;
    const { cfg } = ctx;
    let includesMedia = false;
    const active = () => !signal.aborted && Date.now() < startedAtMs + TURN_EXEC_MS && this.listening()
      && (!includesMedia || cfg.media.enabled);
    const digest = fingerprint(line, true);
    const turn = randomUUID();
    const now = Date.now();
    if (!active() || this.recent.has(triggerKey)) return;
    const blocked = limits.check(line.sender, digest, now) || (!budget.reserve(turn, now) ? 'global' : undefined);
    if (blocked) {
      limits.stats.blocked++;
      host.log.emit('info', '私聊唤醒限流', { event: 'group-limited', data: { scope: this.scope, mode: 'dm', reason: blocked } });
      return;
    }
    try {
      await this.s.ensureDrained();
      if (!active()) return;
      if (limits.pauseAfterError && (now - this.s.lastFailure < 300_000 || await host.llmStalls?.(300_000))) {
        limits.stats.blocked++;
        return;
      }
      if (line.noContext) history = [];
      else if(this.s.chat?.fenced)history=history.filter(r=>this.s.chat!.permitted(this.scope,r.id));
      const expanded = await expandSceneForwards(line, history, driver, this.s.forwardCache, signal);
      if (!active()) return;
      if (!active() || !host.cognition || (!line.noReplyQuote && !buffer.count(Date.now()))) return;
      if (limits.check(line.sender, digest, Date.now()) || (limits.pauseAfterError && Date.now() - this.s.lastFailure < 300_000)) {
        limits.stats.blocked++;
        return;
      }

      const triggerPlainText = line.parts.filter(p => typeof p === 'string').join('\n');
      const dmBudget = replyBudgetFor(triggerPlainText, 'dm');

      for (let attempt = 0; attempt < 2; attempt++) {
        const liveOnly = this.s.chat?.liveOnly(triggerKey);
        const resumed = liveOnly && attempt ? buffer.resumeAt(line) : undefined;
        if (liveOnly && attempt && !resumed) return;
        const nowAttempt = Date.now();
        const prevWarm = attempt === 0 && !line.noContext ? this.warm : undefined;
        const plan = planWarmIncremental(prevWarm, expanded.history, expanded.line, nowAttempt);
        const attemptTurn = attempt === 0 ? turn : randomUUID();
        const dmScopeMeta = {
          scopeLabel: this.s.scopeLabel('dm', this.peer),
          scopeExternalId: this.peer,
          accountLabel: '账号跨群合并',
          accountExternalId: self,
        };
        const view = buffer.snapshot(
          resumed ?? expanded.line,
          'dm',
          attemptTurn,
          this.scope,
          nowAttempt,
          liveOnly ? [] : expanded.history,
          plan.useIncremental && prevWarm
            ? {
              kind: 'dm',
              accountScope: this.s.accountScope,
              ...dmScopeMeta,
              sinceId: prevWarm.lastMsgId,
              skipIds: plan.skipIds,
              maxLinesOverride: WARM_INCREMENTAL_CAP + 2,
              seedPeople: prevWarm.rosterOrder,
              seedLabels: prevWarm.rosterLabels,
              botSenderId: self,
            }
            : {
              kind: 'dm',
              accountScope: this.s.accountScope,
              ...dmScopeMeta,
              botSenderId: self,
            },
        );
        if (!view || !active()) return;
        const dmImageSlots = resolveTurnImageSlotSource({
          isAmbient: false,
          rawLine: expanded.line,
          linkedLines: [expanded.line],
          findQuotedLine: (replyId) => {
            if (this.s.chat?.fenced && !this.s.chat.permitted(this.scope, replyId)) {
              return { permitted: false };
            }
            const opQuote = opaqueId(this.scope, `message:${replyId}`);
            const recalled = this.s.messageOrigins.get(`${this.scope}:${opQuote}`)?.recalled === true;
            if (recalled) return { recalled: true };
            const histHit = expanded.history.find(r => r.id === replyId);
            const bufHit = buffer.find(replyId);
            const found = (histHit && !histHit.archivedMedia ? histHit : undefined)
              ?? (bufHit && !bufHit.archivedMedia ? bufHit : undefined)
              ?? histHit
              ?? bufHit;
            return { line: found, permitted: true };
          },
        });
        const dmCapturedRawByUrl = new Map<string, RawMediaCaptureEntry>();
        const dmSharedByteBudget = { left: MAX_BYTES };
        const dmCaptureUrls = dmImageSlots.status === 'ready'
          ? new Set(dmImageSlots.slots.map(s => s.url).filter(Boolean))
          : undefined;
        const blobs = cfg.media.enabled && !liveOnly
          ? await attachments(view.rows, host.modelFacts, signal, {
              scope: this.scope,
              cache: this.s.mediaCache,
              ...(this.s.mediaFetcher ? { request: this.s.mediaFetcher } : {}),
              ...(dmCaptureUrls ? { captureUrls: dmCaptureUrls, capturedRawByUrl: dmCapturedRawByUrl, sharedByteBudget: dmSharedByteBudget } : {}),
            })
          : [];
        includesMedia = cfg.media.enabled && blobs.length > 0;
        if (!active() || (!attempt && !line.noReplyQuote && !buffer.count(Date.now()))) return;
        const warmReq = plan.useIncremental && prevWarm && view.incrementalUsed
          ? { id: prevWarm.id, seq: prevWarm.seq + 1, ...(includesMedia || line.noContext ? { sealAfter: true } : {}) }
          : { id: randomUUID(), seq: 1, ...(includesMedia || line.noContext ? { sealAfter: true } : {}) };

        const event = await archiveTurn(this.s,view,line,{
          source: 'qqmote', type: QQMOTE_SCENE.type, senderKey: 'qqmote.dm', tags: QQMOTE_SCENE.tags,
          origin: 'external', ts: nowIso(ctx.timezone), text: view.text,
          meta: {
            scene: { ...view.scene, receivedAtMs: received },
            ...(!line.noReplyQuote && !line.shared && !line.bot && !line.peerBot && !line.sharedPeer && !line.ignored && (line.repeat?.count ?? 0)<2 ? {
              partnerVisit: { v: 1, reply: 'qqmote_reply', shared: false, complete: line.intact && !line.reply },
            } : {}),
            triggerKey, temporary: true, primaryScope: this.s.primaryScope, accountScope: this.s.accountScope,
          },
          ...(includesMedia ? { blobs } : {}),
        });
        const scene = event.meta?.scene;
        if (!event.run || event.contextDelivery !== 'archive-only' || event.source !== 'qqmote'
            || !isRecord(scene) || scene.scope !== this.scope || scene.wakeId !== attemptTurn) {
          throw Error('Unconfirmed archive');
        }
        rememberKey(this.recent, triggerKey);
        this.s.recent.set(this.scope, this.recent);
        const target = Object.freeze({ peer: this.peer, self, turn: attemptTurn });
        const dmActorObj = view.scene.people.find(p => p.ref === view.scene.actor);
        const dmTriggerText = extractTrustedTriggerPlainText([expanded.line], view.scene.people);
        const dmOrigin: LiveTurnOrigin = {
          account: self,
          conversationKind: 'dm',
          realConversationId: this.peer,
          opaqueConversationId: this.scope,
          realActorId: line.sender,
          opaqueActorId: dmActorObj?.accountId ?? dmActorObj?.id ?? '',
          realTriggerMsgId: line.id,
          opaqueTriggerId: triggerKey,
          isRoomAdmin: false,
          limits,
          ...(dmTriggerText ? { triggerText: dmTriggerText } : {}),
        };
        const dmOriginSnapshot: LiveTurnOrigin = { ...dmOrigin };
        dmOrigin.imageSlotState = {
          resolved: dmImageSlots,
          capturedRawByUrl: dmCapturedRawByUrl,
          budget: dmSharedByteBudget,
          signal,
        };
        this.s.turnOrigins.set(attemptTurn, dmOrigin);
        this.s.messageOrigins.set(`${this.scope}:${triggerKey}`, dmOriginSnapshot);
        if (this.s.messageOrigins.size > 8192) this.s.messageOrigins.delete(this.s.messageOrigins.keys().next().value!);
        let used = false;
        let currentTrace: Summary | undefined;
        let sentMsgId: string | undefined;
        routes.set(attemptTurn, async (provided, text, cancel, sticker, stickerFolder, attachRefs) => {
          if (used || !active() || cancel?.aborted || provided !== target.turn || this.s.self !== target.self || !currentTrace) {
            return failed('现场失效或已使用');
          }
          const budgeted = applyReplyBudget(text, dmBudget);
          if (!budgeted.ok) { currentTrace.state = 'rejected'; return failed(budgeted.error); }
          const bodyText = budgeted.text;
          used = true;
          const dayKey = stickerDayKey(ctx.timezone);
          if (this.stickerDay.key !== dayKey) this.stickerDay = { key: dayKey, count: 0 };
          const { image, deliveryMode, skipReason } = resolveStickerSend(
            ctx.botDir, cfg.stickers, this.textNeeded, limits.allowsSticker(Date.now()),
            sticker, `${triggerPlainText}\n${bodyText}`, this.recentStickers, this.stickerDay.count, stickerFolder, this.s.stickers,
          );
          const sendSignal = combineSignals(signal, cancel);
          const sigCfg = safeSignatureConfig(cfg.signature);
          const splitCfg = safeSplitConfig(cfg.split, cfg.scene);
          const rawSeparate = !!image && deliveryMode === 'separate';
          const allowSplit = splitCfg.enabled && (!this.owner || splitCfg.allowInSharedAccount);
          const canSplit = allowSplit && !rawSeparate && !line.noReplyQuote;
          const plan = canSplit
            ? planSplitBubbles(bodyText, splitCfg, this.s.bubbleSplitPauseMs)
            : { chunks: [bodyText], waitsMs: [0], cancelledByThreshold: false };
          const wantSplit = plan.chunks.length >= 2;
          const want = rawSeparate ? 2 : plan.chunks.length;
          if (sendSignal.aborted || !active()) {
            currentTrace.state = 'rejected';
            currentTrace.rejectReason = 'cancelled';
            return failed('未发送：现场已取消或失效');
          }
          const normalReserve = this.s.chat?.supportsDeferredDelivery && this.s.deliveryBindings?.hasActiveBindingsInRoom('dm', this.peer)
            ? (ctx.cfg.policy?.deliveryReserve ?? 1)
            : 0;
          const reservation = limits.reserveSend(want, Date.now(), { priority: 'normal', deliveryReserve: normalReserve });
          if (!reservation.ok) {
            currentTrace.state = 'rejected';
            currentTrace.rejectReason = blockToRejectReason(reservation.reason);
            host.log.emit('info', '回复发送受限', {
              event: 'send-limited',
              ev: currentTrace.cursor,
              data: { scope: this.scope, mode: 'dm', reason: reservation.reason },
            });
            return failed(SEND_BLOCK_TEXT[reservation.reason]);
          }
          const { lease, granted } = reservation;
          const doSplit = wantSplit && granted >= plan.chunks.length;
          if (wantSplit && !doSplit) {
            lease.shrinkTo(1);
            host.log.emit('info', '剩余发送名额不足以拆条，自动合并为单气泡发送', {
              event: 'send-merged',
              ev: currentTrace.cursor,
              data: { scope: this.scope, mode: 'dm', want: plan.chunks.length, granted },
            });
          }
          const separateMode = rawSeparate && granted >= 2;
          const effectiveImage = rawSeparate && granted < 2 ? undefined : image;
          const effectiveSkipReason = rawSeparate && granted < 2
            ? (skipReason ?? '发送额度仅剩 1 条，已优先发送正文')
            : skipReason;
          try {
            if (doSplit) {
              const rawChunks = plan.chunks;
              const outChunks = await signPlannedChunks(rawChunks, sigCfg, raw => applySignature(raw, sigCfg, {
                isDm: true, timezone: ctx.timezone, signal: sendSignal,
              }));
              if (sendSignal.aborted || !active()) {
                currentTrace.state = 'rejected';
                currentTrace.rejectReason = 'cancelled';
                return failed('未发送：现场已取消或失效');
              }
              const at1 = Date.now();
              const pre1 = lease.canAttempt(at1);
              if (!pre1.ok) {
                const r = pre1.reason === 'exhausted' ? 'send' : pre1.reason;
                currentTrace.state = 'rejected';
                currentTrace.rejectReason = blockToRejectReason(r);
                return failed(SEND_BLOCK_TEXT[r]);
              }
              try { this.echoes?.markPair(outChunks[0], rawChunks[0], at1); }
              catch { currentTrace.state = 'rejected'; currentTrace.rejectReason = 'echo_unavailable'; return failed('未发送：共号回声记录不可用'); }
              lease.beginAttempt(at1);
              currentTrace.state = 'uncertain';
              const r1 = await driver.sendPrivate(target.peer, outChunks[0], sendSignal);
              if (r1.kind === 'unknown') return { text: '发送结果未确认，勿重发', delivery: 'unknown' };
              if (r1.kind === 'rejected') { currentTrace.state = 'rejected'; currentTrace.rejectReason = 'platform_rejected'; return failed('发送失败：平台拒绝'); }
              currentTrace.state = 'confirmed';
              if (!this.s.chat) currentTrace.sent = outChunks.join('\n');
              limits.stats.confirmed++;
              try { this.echoes?.markPair(outChunks[0], rawChunks[0], at1, r1.id); } catch { host.log.warn('仅保留回复摘要'); }
              const c1 = Date.now();
              this.sent.delete(r1.id);
              this.sent.set(r1.id, c1);
              if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
              buffer.acceptBotEcho({
                id: r1.id, sender: self, label: '你', atMs: Math.floor(c1 / 1000) * 1000,
                parts: [rawChunks[0]], called: false, bot: true, mention: false, intact: true,
              }, c1);
              this.s.chat?.observe(this.scope, r1.id);
              sentMsgId = r1.id;
              let confirmedCount = 1;
              let partialReason: PartialSendReason | undefined;
              let sleptMs = 0;
              let budgetCut = false;
              for (let i = 1; i < rawChunks.length; i++) {
                const isLast = i === rawChunks.length - 1;
                const w = takeSplitWaitMs(plan.waitsMs[i] ?? 0, sleptMs, splitCfg.maxTotalSec, budgetCut, this.s.bubbleSplitPauseMs !== undefined);
                sleptMs = w.nextSleptMs;
                budgetCut = w.nextBudgetCut;
                const okPause = w.waitMs > 0 ? await pauseAbortable(w.waitMs, sendSignal) : (!sendSignal.aborted && active());
                if (!okPause || sendSignal.aborted || !active()) {
                  partialReason = 'cancelled';
                  break;
                }
                const atI = Date.now();
                const stepI = lease.beginAttempt(atI);
                if (!stepI.ok) {
                  partialReason = stepI.reason === 'conflict' ? 'conflict' : stepI.reason === 'backoff' ? 'backoff' : 'send_limit';
                  break;
                }
                const rawI = rawChunks[i];
                const outI = outChunks[i];
                const attachImage = isLast ? effectiveImage : undefined;
                try { this.echoes?.markPair(outI, rawI, atI); } catch { /* ignore */ }
                const rI = await driver.sendPrivate(target.peer, outI, sendSignal, attachImage?.data);
                if (rI.kind === 'confirmed') {
                  confirmedCount++;
                  limits.stats.confirmed++;
                  try { this.echoes?.markPair(outI, rawI, atI, rI.id); } catch { /* ignore */ }
                  const cI = Date.now();
                  this.sent.delete(rI.id);
                  this.sent.set(rI.id, cI);
                  if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
                  buffer.acceptBotEcho({
                    id: rI.id, sender: self, label: '你', atMs: Math.floor(cI / 1000) * 1000,
                    parts: attachImage ? [rawI, '[表情]'] : [rawI], called: false, bot: true, mention: false, intact: !attachImage,
                  }, cI);
                  this.s.chat?.observe(this.scope, rI.id);
                  sentMsgId = rI.id;
                  if (attachImage) {
                    pushRecentSticker(this.recentStickers, attachImage.digest);
                    this.textNeeded = stickerGapOf(cfg.stickers);
                    this.stickerDay.count++;
                    this.s.stickers.recordUsed(attachImage.digest);
                  } else if (isLast && this.textNeeded) {
                    this.textNeeded--;
                  }
                } else if (rI.kind === 'rejected') {
                  partialReason = 'platform_rejected';
                  break;
                } else {
                  partialReason = 'unknown_receipt';
                  break;
                }
              }
              if (confirmedCount < rawChunks.length) {
                const reason = partialReason ?? 'second_bubble_failed';
                currentTrace.state = 'partial';
                currentTrace.partialReason = reason;
                limits.notePartial(reason, Date.now());
                host.log.emit('info', '回复仅部分送达', {
                  event: 'send-partial',
                  ev: currentTrace.cursor,
                  data: { scope: this.scope, mode: 'dm', confirmedCount, totalChunks: rawChunks.length, partialReason: reason },
                });
                const msg = rawChunks.length === 2
                  ? `平台已确认发送首条，第二条未送达（${PARTIAL_REASON_LABEL[reason]}）`
                  : `平台已确认发送 ${confirmedCount}/${rawChunks.length} 条，后续气泡未送达（${PARTIAL_REASON_LABEL[reason]}）`;
                return { delivery: 'partial', text: msg };
              }
              return {
                delivery: 'accepted',
                text: sendReceiptText(effectiveImage, sticker, effectiveSkipReason, budgeted.trimmed, false),
              };
            }
            const outgoing = await applySignature(bodyText, sigCfg, {
              isDm: true, timezone: ctx.timezone, signal: sendSignal,
            });
            if (sendSignal.aborted || !active()) {
              currentTrace.state = 'rejected';
              currentTrace.rejectReason = 'cancelled';
              return failed('未发送：现场已取消或失效');
            }
            const at = Date.now();
            const pre = lease.canAttempt(at);
            if (!pre.ok) {
              const r = pre.reason === 'exhausted' ? 'send' : pre.reason;
              currentTrace.state = 'rejected';
              currentTrace.rejectReason = blockToRejectReason(r);
              return failed(SEND_BLOCK_TEXT[r]);
            }
            try { this.echoes?.markPair(outgoing, bodyText, at); }
            catch { currentTrace.state = 'rejected'; currentTrace.rejectReason = 'echo_unavailable'; return failed('未发送：共号回声记录不可用'); }
            lease.beginAttempt(at);
            if (effectiveImage && !separateMode) {
              pushRecentSticker(this.recentStickers, effectiveImage.digest);
              this.textNeeded = stickerGapOf(cfg.stickers);
            }
            currentTrace.state = 'uncertain';
            const receipt = await driver.sendPrivate(target.peer, outgoing, sendSignal, separateMode ? undefined : effectiveImage?.data);
            if (receipt.kind === 'unknown') return { text: '发送结果未确认，勿重发', delivery: 'unknown' };
            if (receipt.kind === 'rejected') { currentTrace.state = 'rejected'; currentTrace.rejectReason = 'platform_rejected'; return failed('发送失败：平台拒绝'); }
            currentTrace.state = 'confirmed';
            if (!this.s.chat) currentTrace.sent = outgoing;
            limits.stats.confirmed++;
            try { this.echoes?.markPair(outgoing, bodyText, at, receipt.id); } catch { host.log.warn('仅保留回复摘要'); }
            let separateDelivered = false;
            let partialReason: PartialSendReason | undefined;
            if (separateMode && effectiveImage) {
              if (!active() || sendSignal.aborted) {
                partialReason = 'cancelled';
              } else {
                const okDelay = await pauseAbortable(this.s.stickerSeparatePauseMs, sendSignal);
                if (!okDelay || !active() || sendSignal.aborted) {
                  partialReason = 'cancelled';
                } else {
                  const step2 = lease.beginAttempt(Date.now());
                  if (!step2.ok) {
                    partialReason = step2.reason === 'conflict' ? 'conflict' : step2.reason === 'backoff' ? 'backoff' : 'send_limit';
                  } else {
                    const stickerReceipt = await driver.sendPrivateSticker(target.peer, effectiveImage.data, sendSignal);
                    if (stickerReceipt.kind === 'confirmed') {
                      separateDelivered = true;
                      pushRecentSticker(this.recentStickers, effectiveImage.digest);
                      this.textNeeded = stickerGapOf(cfg.stickers);
                      this.stickerDay.count++;
                      this.s.stickers.recordUsed(effectiveImage.digest);
                      const stickerAt = Date.now();
                      this.sent.delete(stickerReceipt.id);
                      this.sent.set(stickerReceipt.id, stickerAt);
                      if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
                    } else if (stickerReceipt.kind === 'rejected') {
                      partialReason = 'platform_rejected';
                    } else {
                      partialReason = 'unknown_receipt';
                    }
                  }
                }
              }
            } else if (effectiveImage && !separateMode) {
              this.stickerDay.count++;
              this.s.stickers.recordUsed(effectiveImage.digest);
            }
            const hasDeliveredImage = separateMode ? separateDelivered : !!effectiveImage;
            if (separateMode && !separateDelivered) {
              const reason = partialReason ?? 'sticker_failed';
              currentTrace.state = 'partial';
              currentTrace.partialReason = reason;
              limits.notePartial(reason, Date.now());
              host.log.emit('info', '回复仅部分送达', {
                event: 'send-partial',
                ev: currentTrace.cursor,
                data: { scope: this.scope, mode: 'dm', partialReason: reason },
              });
            }
            if (active() && !sendSignal.aborted) {
              if (!hasDeliveredImage && this.textNeeded) this.textNeeded--;
              const confirmed = Date.now();
              this.sent.delete(receipt.id);
              this.sent.set(receipt.id, confirmed);
              if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
              buffer.acceptBotEcho({
                id: receipt.id, sender: self, label: '你', atMs: Math.floor(confirmed / 1000) * 1000,
                parts: hasDeliveredImage ? [bodyText, '[表情]'] : [bodyText], called: false, bot: true, mention: false, intact: !hasDeliveredImage,
              }, confirmed);
              this.s.chat?.observe(this.scope, receipt.id);
              sentMsgId = receipt.id;
            }
            // R10: 私聊普通回复消费第 6 参数 attachRefs（公共目录 P* 与成果短引用 A*）
            let dmAttachItems: UnitDeliveryResult[] | undefined;
            let dmAttachOverall: 'accepted' | 'partial' | 'rejected' | 'unknown' | 'skipped' | undefined;
            if (attachRefs?.length && this.s.chat?.supportsAttachments) {
              const units: MediaUnitInput[] = [];
              for (let i = 0; i < attachRefs.length; i++) {
                const ref = attachRefs[i];
                const art = await this.s.chat.resolveArtifact(this.s.chat.proof().session, 'dm', this.scope, ref);
                if (!art.ok) return { delivery: 'partial', messageId: sentMsgId, text: `正文已发，附件 ${ref} 授权校验失败：${art.error}` };
                units.push({ unitId: `dm_u_${i + 1}`, artifactId: art.artifactId, kind: art.mediaKind, name: art.name, mime: art.mime, bytes: art.bytes, ...(art.preserveCustomMetadata ? { preserveCustomMetadata: true } : {}) });
              }
              if (units.length) {
                const sentMedia = await sendMediaUnits({
                  driver,
                  transport: {
                    mode: ctx.cfg.mediaTransport?.mode ?? 'base64_ws',
                    sharedUploadDir: ctx.cfg.mediaTransport?.sharedUploadDir,
                    remoteUploadPrefix: ctx.cfg.mediaTransport?.remoteUploadPrefix,
                    nativeAudio: ctx.cfg.mediaTransport?.nativeAudio,
                    nativeVideo: ctx.cfg.mediaTransport?.nativeVideo,
                    allowDowngradeToFile: ctx.cfg.mediaTransport?.allowDowngradeToFile,
                    isRemoteEndpoint: ctx.cfg.mediaTransport?.isRemoteEndpoint,
                  },
                  targetKind: 'dm',
                  targetId: this.peer,
                  units,
                  replyTo: sentMsgId,
                  signal: sendSignal,
                  checkBeforeSend: () => active() ? { ok: true } : { ok: false, reason: '现场已失效' },
                  acquireSendSlot: () => {
                    const nowSlot = Date.now();
                    const s1 = lease.beginAttempt(nowSlot);
                    if (s1.ok) return { ok: true };
                    const extra = limits.reserveSend(1, nowSlot, { priority: 'normal', deliveryReserve: normalReserve });
                    if (!extra.ok) return { ok: false, reason: extra.reason };
                    try {
                      const s2 = extra.lease.beginAttempt(nowSlot);
                      return s2.ok ? { ok: true } : { ok: false, reason: s2.reason };
                    } finally {
                      extra.lease.release();
                    }
                  },
                });
                dmAttachItems = sentMedia.results;
                dmAttachOverall = sentMedia.overall;
                for (const u of sentMedia.results) {
                  if (u.status === 'accepted' && u.messageId) {
                    this.recordDeliveryMediaConfirmed(u.messageId, u.kind, Date.now());
                  }
                }
              }
            }
            const dmFinalDelivery = (dmAttachOverall && dmAttachOverall !== 'accepted')
              ? (dmAttachOverall === 'unknown' ? 'unknown' : 'partial')
              : (separateMode && !separateDelivered ? 'partial' : 'accepted');
            return {
              delivery: dmFinalDelivery,
              ...(sentMsgId ? { messageId: sentMsgId } : {}),
              ...(dmAttachItems ? { items: dmAttachItems } : {}),
              text: sendReceiptText(
                hasDeliveredImage ? effectiveImage : undefined,
                sticker,
                separateMode && !separateDelivered ? `独立表情气泡未送达（${PARTIAL_REASON_LABEL[partialReason ?? 'sticker_failed']}）` : effectiveSkipReason,
                budgeted.trimmed,
                separateDelivered,
              ),
            };
          } finally {
            lease.release();
          }
        });
        skips.set(attemptTurn, (provided, skipReason, cancel, _react, conflict) => {
          if (used || !active() || cancel?.aborted || provided !== target.turn || this.s.self !== target.self || !currentTrace) {
            return failed('现场失效或已使用');
          }
          used = true;
          currentTrace.state = 'silent';
          if (conflict) this.getLimits().recordConflict(Date.now());
          return { text: skipReason ? `已保持沉默：${skipReason}` : '已保持沉默' };
        });

        let trace: Summary;
        try {
          trace = await runFork(this.s, event, slot, active, {
            mode: 'dm', reservation: turn,
            setTrace: t => { currentTrace = t; },
            delivered: at => limits.delivered(line.sender, digest, at),
            request: {
              brief: JSON.stringify({ v: 2, op: 'turn', turn: attemptTurn, cursor: event.cursor, run: event.run, warm: warmReq }),
              tools: ['qqmote_reply', 'qqmote_skip'],
            },
          });
        } finally {
          dmCapturedRawByUrl.clear();
          this.s.turnOrigins.delete(attemptTurn);
          routes.delete(attemptTurn);
          skips.delete(attemptTurn);
        }

        if (trace.warmReset && attempt === 0 && active()) {
          this.warm = undefined;
          continue;
        }
        if (active() && !line.noContext && trace.warm?.kept === true && !includesMedia && (trace.state === 'confirmed' || trace.state === 'silent')) {
          this.warm = {
            id: trace.warm.id,
            seq: trace.warm.seq,
            lastMsgId: line.id,
            sentMsgId,
            lastUsedAtMs: Date.now(),
            rosterOrder: view.orderedPeople,
            rosterLabels: view.peopleLabels,
          };
        } else {
          this.warm = undefined;
        }
        break;
      }
    } finally {
      budget.settle(turn);
    }
  }
}

export class QQMoteWorld implements World {
  readonly id = 'qqmote';
  private readonly i18n;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly ambientRng: () => number;
  private readonly burstCfg: BurstConfig;
  private readonly groupBurstCfg: BurstConfig;
  private readonly heartbeatOpts?: OneBotOptions;

  // 双模共有状态
  private host?: WorldHost;
  private driver?: OneBot;
  private account = '';
  private chat?:ChatLink;
  private state: WorldLamp['state'] = 'offline';
  private readonly groupNames = new Map<string, string>();
  private readonly friendNames = new Map<string, string>();
  private readonly friendMeta = new Map<string, { name: string; nickname: string; remark: string }>();
  private lastGroupsRefreshAtMs = 0;
  private lastFriendsRefreshAtMs = 0;
  private cachedFriends?: { at: number; list: Array<{ id: string; name: string; nickname: string; remark: string }> | null };
  private readonly proactiveLimits = new Map<string, ChatLimits>();
  private readonly proactiveRecentStickers: string[] = [];
  private proactiveStickerDay = { key: '', count: 0 };
  private proactiveTextNeeded = 0;
  private stopping = false;
  private disconnected = false;
  private disconnectedAtMs = 0;
  private reconnecting = false;
  private authMismatch = false;
  private reconnectAttempt = 0;
  private disconnectEpoch = 0;
  private reconnectTimer?: NodeJS.Timeout;
  private standbyTimer?: NodeJS.Timeout;
  private tokenOverride?: string;
  private visionKeyOverride?: string;

  // 模式 A：单 Core 并发临时会话（检测到支持 mote-fork 的 Bot 时自动启用）
  private single?: SingleShared;

  // 模式 B：通用标准模式（无 mote-fork 的任意标准 Bot，如 cormini：多群 + 私聊 + 增量推流）
  private standardHub?: StandardHub;

  // 模式 C：旧多 Core branch / groupHost 兼容回退
  private standardMode = false;
  private readonly buffer: SceneBuffer;
  private readonly stickers: StickerLibrary;
  private readonly stickerTagger: StickerAutoTagger;
  private readonly stickerStealer: StickerStealer;
  private readonly stickerSeparatePauseMs: number;
  private readonly bubbleSplitPauseMs?: number;
  private readonly mediaFetcher?: typeof fetch;
  private readonly notices = new NoticeCooldown();
  private lastErrorHint = '';
  private readonly archive: ArchiveStore;
  private deliveryBindings?: DeliveryBindingsStore;
  private beforePlatformSendHook?: (unit: MediaUnitInput) => Promise<void> | void;
  private deliveryUnitProgressListener?: (ev: { grantId: string; phase: 'attempting' | 'settled'; unit: { unitId: string; artifactId?: string; kind: 'text' | 'image' | 'audio' | 'video' | 'file' | 'sticker'; status: 'accepted' | 'queued' | 'sending' | 'rejected' | 'unknown' | 'skipped' | 'partial'; attempts: number; messageId?: string; error?: string } }) => void;
  setDeliveryUnitProgressListener(cb?: typeof this.deliveryUnitProgressListener): void { this.deliveryUnitProgressListener = cb; }
  private archivePruneTimer?: NodeJS.Timeout;
  private digestJob?: { groupId: string; turn: string };
  private get digestInFlightGroup() { return this.digestJob?.groupId ?? ''; }
  private readonly digestTimers = new Map<string, NodeJS.Timeout>();
  private readonly mediaCache = new MediaCache();
  private readonly sent = new Map<string, number>();
  private readonly recent = new Set<string>();
  private readonly recentStickers: string[] = [];
  private stickerDay = { key: '', count: 0 };
  private textNeeded = 0;
  private limits: ChatLimits;
  private preparing?: AbortController;
  private nextPullAtMs = 0;
  private clearedAtMs = 0;
  private previousCursor = 0;
  private group = '';
  private scope = '';
  private paused = false;
  private active?: Route;
  private waiting?: Wake;
  private deadline?: NodeJS.Timeout;
  private groupHost?: GroupHost;
  private groups?: Groups;
  private budget?: WakeBudget;
  private echoes?: EchoBook;
  private owner?: string;
  private suspended?: Route;

  constructor(
    private readonly ctx: WorldContext<QQMoteConfigSection>,
    private readonly branch?: Branch,
    opts: WorldOptions = {},
  ) {
    this.reconnectBaseMs = Math.max(50, opts.reconnectBaseMs ?? 2_000);
    this.reconnectMaxMs = Math.max(this.reconnectBaseMs, opts.reconnectMaxMs ?? 30_000);
    this.ambientRng = opts.ambientRng ?? Math.random;
    this.burstCfg = resolveBurstConfig(opts.burst);
    this.groupBurstCfg = groupBurstConfig(opts.burst);
    this.heartbeatOpts = opts.heartbeat;
    this.stickerSeparatePauseMs = Math.max(0, opts.stickerSeparatePauseMs ?? 220);
    this.bubbleSplitPauseMs = opts.bubbleSplitPauseMs;
    this.mediaFetcher = opts.mediaFetcher;
    this.buffer = new SceneBuffer(ctx.timezone, sceneLimitsOf(ctx.cfg));
    this.stickers = new StickerLibrary(ctx.botDir);
    this.stickerTagger = new StickerAutoTagger({
      botDir: ctx.botDir,
      stickers: this.stickers,
      getAutoTagConfig: () => safeStickerConfig(this.ctx.cfg.stickers).autoTag,
      getVisionKey: () => this.readVisionKey(),
      getHost: () => this.host,
      hasForkCognition: () => Boolean(this.single?.digestSupported),
      ...(opts.stickerFetcher ? { fetcher: opts.stickerFetcher } : {}),
    });
    this.stickerStealer = new StickerStealer(
      this.stickers,
      this.stickerTagger,
      () => safeStickerConfig(this.ctx.cfg.stickers).steal,
      opts.stickerFetcher,
    );
    this.archive = new ArchiveStore(ctx.dataDir, ctx.timezone, pending => {
      this.host?.log.warn('流水账写入失败，已保留待写记录并安排重试', { pending });
    });
    this.limits = this.createLimits();
    this.i18n = createI18n({
      extensionId: this.id, zh, en, overrideDir: () => join(ctx.dataDir, this.id, 'locales'),
    });
  }

  attachGroupHost(host: GroupHost) { this.groupHost = host; }
  listening() {
    if (this.single) return this.single.isOnline();
    if (this.standardHub) return !this.stopping && this.state === 'online' && !this.disconnected && this.ctx.cfg.enabled;
    return !this.paused && this.state === 'online' && !this.disconnected;
  }

  private enabled() {
    return this.ctx.cfg.enabled && (this.branch?.enabled() ?? this.groups?.enabled(this.group) ?? true);
  }

  private createLimits() {
    return new ChatLimits(
      () => this.group ? effectiveGroupLimits(this.ctx.cfg, this.group) : safeLimitsConfig(this.ctx.cfg.limits),
      this.ctx.timezone,
      () => {
        this.host?.log.info('个人每日唤醒已达上限，等待下个使用日');
      },
    );
  }

  envPromptVars() { return {}; }
  tools() {
    const stickerFolders = safeStickerConfig(this.ctx.cfg.stickers).enabled
      ? this.stickers.listActiveFolderHints()
      : [];
    const allowAttachments = Boolean(this.single?.chat?.supportsAttachments);
    return [replyTool((turn, text, signal, sticker, stickerFolder, attachRefs) => {
      if (this.single) {
        if(this.single.chat) {
          const session=this.single;
          const ticket=session.chat!.consume(turn);
          const route=ticket && session.routes.get(ticket.turn);
          if(!route || !ticket || !session.chat!.has('stickers') && (sticker || stickerFolder)) return Promise.resolve(failed('现场失效'));
          return route(ticket.turn,text,combineSignals(ticket.signal,signal),sticker,stickerFolder,attachRefs).then(r=>({
            failed:r.failed,
            text:JSON.stringify({
              protocol:'chat-turn',
              v:1,
              delivery:r.failed?'rejected':r.delivery??'unknown',
              ...(session.chat!.supportsAttachments && r.messageId ? { messageId: r.messageId } : {}),
              ...(session.chat!.supportsAttachments && r.items?.length ? { items: r.items.map(u => ({ unitId: u.unitId, ...(u.artifactId ? { artifactId: u.artifactId } : {}), kind: u.kind, status: u.status, attempts: u.attempts, ...(u.messageId ? { messageId: u.messageId } : {}), ...(u.error ? { error: u.error } : {}) })) } : {}),
            }),
          }));
        }
        const send = this.single.routes.get(turn);
        return send ? send(turn, text, signal, sticker, stickerFolder, attachRefs) : Promise.resolve(failed('未发送：没有可用现场'));
      }
      if (this.standardHub) return this.standardHub.reply(turn, text, signal, sticker, stickerFolder);
      return this.reply(turn, text, signal, sticker, stickerFolder);
    }, stickerFolders, allowAttachments), skipTool((turn, reason, signal, react, conflict) => {
      if (this.single) {
        if(this.single.chat) turn=this.single.chat.has('skip')?this.single.chat.consume(turn)?.turn??'':'';
        const handler = this.single.skips.get(turn);
        return handler ? handler(turn, reason, signal, react, conflict) : failed('未跳过：没有可用现场');
      }
      if (this.standardHub) return this.standardHub.skip(turn, reason, signal, react, conflict);
      return this.skip(turn, reason, signal, conflict);
    }), summaryTool((turn, range, signal) => {
      if (this.single) {
        if(this.single.chat) turn=this.single.chat.archives?this.single.chat.resolve(turn)??'':'';
        const handler = this.single.summaries.get(turn);
        return handler ? handler(turn, range, signal) : failed('未查询：本轮未开启群聊摘要或现场已失效');
      }
      if (this.standardHub) return this.standardHub.summary(turn, range, signal);
      return this.readStandardSummary(turn, range, signal);
    }), searchTool((turn, opts, signal) => {
      if (this.single) {
        if(this.single.chat) turn=this.single.chat.archives?this.single.chat.resolve(turn)??'':'';
        const handler = this.single.searches.get(turn);
        return handler ? handler(turn, opts, signal) : failed('未检索：本轮未开启群聊流水账或现场已失效');
      }
      if (this.standardHub) return this.standardHub.search(turn, opts, signal);
      return this.searchStandardArchive(turn, opts, signal);
    }), targetsTool((opts, signal) => this.proactiveTargets(opts, signal)), proactiveSendTool((opts, signal) => this.proactiveSend(opts, signal), stickerFolders)];
  }

  private async probeFork(host: WorldHost): Promise<{ maxSlots: number; digest: boolean; warmSlot: boolean; followup: boolean } | 'untrusted' | undefined> {
    if (this.branch || this.groupHost || !host.cognition || this.ctx.cfg.chatMode!=='legacy') return;
    try {
      const result = await host.cognition.request({ brief: JSON.stringify({ v: 2, op: 'probe' }) });
      if ('error' in result) return result.error === 'mote-fork: source not in mote.sceneSources' ? 'untrusted' : undefined;
      const parsed: unknown = JSON.parse(result.text);
      if (isRecord(parsed) && parsed.v === 2 && parsed.protocol === 'mote-fork'
          && typeof parsed.maxSlots === 'number' && Number.isSafeInteger(parsed.maxSlots)
          && parsed.maxSlots >= 1 && parsed.maxSlots <= 8) {
        return { maxSlots: parsed.maxSlots, digest: parsed.digest === true, warmSlot: parsed.warmSlot === true, followup: parsed.followup === true };
      }
    } catch {
      return;
    }
  }

  private startArchiveMaintenance() {
    if (this.archivePruneTimer) clearInterval(this.archivePruneTimer);
    const prune = () => {
      try {
        const days = this.safeArchiveCfg().retentionDays;
        this.archive.pruneExpired(days);
      } catch { /* ignore */ }
    };
    prune();
    this.archivePruneTimer = setInterval(prune, 60 * 60_000);
    this.archivePruneTimer.unref();
  }

  private maybeScheduleDigest(groupId: string, scope: string, delayMs = 5_000) {
    const s = this.single;
    if (!s || !s.digestSupported || !s.isOnline()) return;
    const archiveCfg = this.safeArchiveCfg();
    const digestCfg = this.safeDigestCfg();
    if (!archiveCfg.enabled || !digestCfg.enabled) return;
    const allowed = new Set(this.safeIds(digestCfg.groups));
    if (!allowed.has(groupId)) return;
    if (this.digestTimers.has(scope)) return;
    const timer = setTimeout(() => {
      this.digestTimers.delete(scope);
      void this.runDigestForGroup(groupId, scope, false).catch(() => s.host.log.warn('群聊消化未能读取流水账'));
    }, delayMs);
    timer.unref();
    this.digestTimers.set(scope, timer);
  }

  private cancelDigest() {
    const job = this.digestJob;
    this.digestJob = undefined;
    if (!job) return;
    void this.single?.host.cognition?.request({
      brief: JSON.stringify({ v: 2, op: 'cancel', turn: job.turn }),
    }).catch(() => this.host?.log.warn('未能通知 Bot 取消消化'));
  }

  private async runDigestForGroup(
    groupId: string,
    scope: string,
    force: boolean,
  ): Promise<{ ok: boolean; reason?: string; summary?: string; addedMembers?: number; addedGlossary?: number; addedPartner?: number; model?: string }> {
    const s = this.single;
    if (!s || !s.isOnline() || !s.host.cognition) return { ok: false, reason: 'offline' };
    if(s.chat && s.digestSupported) {
      try { await this.refreshChatAccess(); }
      catch { return {ok:false,reason:'access-sync'}; }
      if(s!==this.single || !s.isOnline()) return {ok:false,reason:'offline'};
    }
    if (!s.digestSupported || s.chat && !s.chat.archives) return { ok: false, reason: 'unsupported' };
    if (this.digestInFlightGroup) {
      if (!force) this.maybeScheduleDigest(groupId, scope, 30_000);
      return { ok: false, reason: 'busy' };
    }
    const archiveCfg = this.safeArchiveCfg();
    const digestCfg = this.safeDigestCfg();
    if (!force) {
      if (!archiveCfg.enabled || !digestCfg.enabled) return { ok: false, reason: 'disabled' };
      const allowed = new Set(this.safeIds(digestCfg.groups));
      if (!allowed.has(groupId)) return { ok: false, reason: 'not-allowed' };
      if (this.archive.globalDigestsToday() >= digestCfg.maxGlobalPerDay) {
        return { ok: false, reason: 'global-cap' };
      }
      // 低优先级让路实时群聊唤醒，避免与活跃对话抢并发。
      if (s.queue.stats().running > 0) {
        this.maybeScheduleDigest(groupId, scope, 30_000);
        return { ok: false, reason: 'deferred' };
      }
    }
    const segment=bucket(s,scope);
    const batch = this.archive.pendingBatch(segment, {
      batchMessages: digestCfg.batchMessages,
      intervalMin: digestCfg.intervalMin,
      maxPerDay: digestCfg.maxPerDay,
      force,
    });
    if (!batch) return { ok: false, reason: 'not-ready' };
    const job = this.digestJob = { groupId, turn: randomUUID() };
    try {
      const ownerLabel = this.ctx.cfg.sharedAccount?.enabled
        ? (this.ctx.cfg.sharedAccount.label.trim() || '号主')
        : undefined;
      const res = await s.host.cognition.request({
        brief: JSON.stringify({
          v: 2,
          op: 'digest',
          ...s.chat?.proof(),
          turn: job.turn,
          scope,
          accountScope: s.accountScope,
          scopeLabel: this.groupNames.get(groupId) ?? groupId,
          scopeExternalId: groupId,
          accountLabel: '账号跨群合并',
          accountExternalId: s.self,
          timezone: this.ctx.timezone,
          ...(ownerLabel ? { ownerLabel } : {}),
          fromMs: batch.fromMs,
          toMs: batch.toMs,
          people: batch.people,
          text: batch.text,
          repeatLines: batch.repeatLines,
        }),
      });
      if (this.single !== s || this.digestJob !== job || !s.isOnline() || bucket(s,scope)!==segment) return { ok: false, reason: 'cancelled' };
      if ('error' in res) {
        s.host.log.warn('群聊后台消化未完成，保留待消化记录');
        return { ok: false, reason: res.error === 'Digest cancelled' ? 'cancelled' : 'error' };
      }
      const parsed: unknown = JSON.parse(res.text);
      if (!isRecord(parsed) || parsed.v !== 2 || parsed.ok !== true || typeof parsed.summary !== 'string') {
        return { ok: false, reason: 'invalid-response' };
      }
      const summary = parsed.summary;
      const addedMembers = typeof parsed.addedMembers === 'number' ? parsed.addedMembers : 0;
      const addedGlossary = typeof parsed.addedGlossary === 'number' ? parsed.addedGlossary : 0;
      const addedPartner = typeof parsed.addedPartner === 'number' ? parsed.addedPartner : 0;
      const model = typeof parsed.model === 'string' ? parsed.model : undefined;
      this.archive.recordDigest(
        segment, groupId, batch.lastRowId, batch.fromMs, batch.toMs, batch.msgCount, summary, Date.now(), !force,
      );
      s.host.log.info('群聊后台消化完成', {
        group: groupId, msgs: batch.msgCount, addedMembers, addedGlossary,
        ...(addedPartner ? { addedPartner } : {}),
        ...(model ? { model } : {}),
      });
      // 若自动消化后仍有大批积压且未达全局上限，在 20 分钟冷却结束后平稳续排下一批（防午夜连射又避免半夜停滞）。
      if (!force && this.archive.undigestedCount(segment) >= digestCfg.batchMessages
          && this.archive.globalDigestsToday() < digestCfg.maxGlobalPerDay) {
        this.maybeScheduleDigest(groupId, scope, AUTO_DIGEST_COOLDOWN_MS + 5_000);
      }
      return { ok: true, summary, addedMembers, addedGlossary, addedPartner, ...(model ? { model } : {}) };
    } catch {
      s.host.log.warn('群聊后台消化异常');
      return { ok: false, reason: 'error' };
    } finally {
      if (this.digestJob === job) this.digestJob = undefined;
    }
  }

  async start(host: WorldHost): Promise<void> {
    if (!this.ctx.cfg.enabled) return;
    const cfgInfo = connection(this.ctx.cfg);
    this.stopping = false;
    this.disconnected = false;
    this.authMismatch = false;
    this.reconnectAttempt = 0;
    this.lastErrorHint = '';
    this.host = host;
    if (!this.deliveryBindings) {
      try { this.deliveryBindings = new DeliveryBindingsStore(this.ctx.dataDir); } catch { this.deliveryBindings = undefined; }
    }

    this.chat=undefined;
    if(!this.branch&&!this.groupHost) {
      const mode=this.ctx.cfg.chatMode;
      if(mode && !['auto','standard','isolated','legacy'].includes(mode)) throw Error('聊天交付方式无效');
      this.chat=await discover(host,this.ctx.cfg);
      if(this.chat) {
        const chat=this.chat;
        await this.startSingleCore(host,cfgInfo,chat.maxSlots,chat.has('legacy-tasks'),chat.has('warm'),chat.has('followup'));
        this.startArchiveMaintenance();
        return;
      }
      if(mode==='isolated') throw Error('未取得本次增强公告，已停止投递');
    }
    if (this.ctx.cfg.chatMode === 'isolated') {
      throw Error('强制隔离模式下未完成 chat-turn/1 协商，已拒绝回退标准模式');
    }
    const fork = await this.probeFork(host);
    if (fork === 'untrusted') {
      this.state = 'error';
      this.host = undefined;
      throw Error('QQ 临时会话未授权。请将 qqmote 加入 Bot 的 mote.sceneSources 并重启 Bot。');
    }
    if (fork !== undefined) {
      await this.startSingleCore(host, cfgInfo, fork.maxSlots, fork.digest, fork.warmSlot, fork.followup);
      this.startArchiveMaintenance();
      return;
    }
    if (!this.branch && !this.groupHost) {
      if(this.ctx.cfg.chatMode==='legacy') throw Error('旧版增强未协商成功');
      await this.startStandardHub(host, cfgInfo);
      this.startArchiveMaintenance();
      return;
    }
    await this.startStandard(host, cfgInfo);
    this.startArchiveMaintenance();
  }

  private async startStandardHub(host: WorldHost, cfgInfo: ReturnType<typeof connection>): Promise<void> {
    const { group, groups, url, self, dm, dmUsers } = cfgInfo;
    this.standardMode = true;
    this.state = 'loading';
    const driver = new OneBot(raw => {
      const gid = idOf(raw.group_id);
      if (gid && (raw.post_type === 'notice' || raw.message_type === 'group')) this.observeGroupEvent(gid, raw);
      this.standardHub?.dispatchRaw(raw);
    }, () => {
      if (this.driver !== driver) return;
      this.onDriverClose();
    }, this.heartbeatOpts);
    this.driver = driver;
    let failure = '本机 OneBot 连接或登录失败';
    try {
      let account: string;
      try {
        account = await driver.start(url, this.readOneBotToken());
      } catch (err) {
        if ((err as { onebotConnect?: boolean })?.onebotConnect) {
          this.enterStandby(host, driver, err instanceof Error ? err.message : failure);
          return;
        }
        throw err;
      }
      if (this.driver !== driver) return;
      if (self && account !== self) {
        failure = '登录 QQ 与指定账号不符，已断开';
        throw new Error(failure);
      }
      if (!self && account) {
        try { this.ctx.persist({ expectedSelfId: account }); } catch { /* ignore */ }
      }
      failure = '无法确认聊天交付方式';
      const {next}=selectDelivery(this.ctx.dataDir,account,host,this.ctx.cfg.chatMode,false);
      this.account = account;
      const hub = this.standardHub = new StandardHub({
        fenced:next.fenced,
        fencedAtMs:next.fencedAtMs,
        segment:next.segment,
        ctx: this.ctx,
        host,
        self: account,
        driver,
        archive: this.archive,
        stickers: this.stickers,
        stealer: this.stickerStealer,
        stickerSeparatePauseMs: this.stickerSeparatePauseMs,
        bubbleSplitPauseMs: this.bubbleSplitPauseMs,
        notices: this.notices,
        burst: this.burstCfg,
        groupBurst: this.groupBurstCfg,
        sceneLimits: {
          maxLines: cfgInfo.scene.maxLines,
          maxTokens: cfgInfo.scene.maxTokens,
          maxAgeMs: cfgInfo.scene.maxAgeHours * 3600_000,
        },
        isOnline: () => this.state === 'online' && !this.disconnected && !this.stopping && this.ctx.cfg.enabled,
        channelName: (kind, id) => (kind === 'group' ? this.groupNames.get(id) : this.friendNames.get(id)) ?? id,
      });
      failure = '无法初始化标准兼容通道';
      await hub.init(group, groups, dm.enabled, dmUsers, dm.maxPer10Minutes);
      if (this.driver !== driver || this.disconnected || this.state !== 'loading') {
        failure = '连接在启动过程中已中断';
        throw new Error(failure);
      }
      this.state = 'online';
      void driver.groups().then(list => this.rememberGroupNames(list)).catch(() => undefined);
      if (dm.enabled || this.safeIds(dm.allowUsers).length > 0) {
        void driver.friends().then(list => this.rememberFriendNames(list)).catch(() => undefined);
      }
      host.log.info('QQ Mote 通用兼容模式已就绪', {
        groups: groups.length,
        dms: hub.dms.size,
        delivery: cfgInfo.scene.standardMode ?? 'incremental',
      });
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : failure;
      driver.stop();
      await this.stop();
      this.state = 'error';
      this.lastErrorHint = msg;
      throw new Error(msg);
    }
  }

  private async startSingleCore(
    host: WorldHost,
    cfgInfo: ReturnType<typeof connection>,
    maxSlots: number,
    digestSupported: boolean,
    warmSlotSupported: boolean,
    followup: boolean,
  ): Promise<void> {
    const { group, groups, url, self, dm, dmUsers } = cfgInfo;
    this.standardMode = false;
    this.state = 'loading';
    const driver = new OneBot(raw => {
      const s = this.single;
      if (!s || !s.isOnline()) return;
      if (raw.post_type === 'notice') {
        if (raw.notice_type === 'group_recall') {
          const gid = idOf(raw.group_id);
          const mid = idOf(raw.message_id, true);
          if (gid) this.observeGroupEvent(gid, raw);
          if (gid && mid) {
            const lane = (s.groups?.lanes() as GroupChannel[] | undefined)?.find(l => l.group === gid);
            lane?.handleRecall(mid);
          }
          return;
        }
        if (raw.notice_type === 'friend_recall') {
          const uid = idOf(raw.user_id);
          const mid = idOf(raw.message_id, true);
          if (uid && mid) {
            const dmLane = s.dms.get(uid);
            dmLane?.handleRecall(mid);
            this.deliveryBindings?.markMessageRecalled(uid, mid, 'dm');
            if (dmLane) {
              const opTrigger = opaqueId(dmLane.scope, `message:${mid}`);
              const orig = s.messageOrigins.get(`${dmLane.scope}:${opTrigger}`);
              if (orig) orig.recalled = true;
              if (s.chat?.supportsRoomPolicy) {
                const ep = this.deliveryBindings?.getIdentityEpoch(this.account) ?? 1;
                void s.chat.notifyMessageRevoked(opTrigger, { conversationKind: 'dm', opaqueConvId: dmLane.scope, identityEpoch: ep });
              }
            }
          }
          return;
        }
        if (raw.notice_type === 'group_decrease') {
          const gid = idOf(raw.group_id);
          const uid = idOf(raw.user_id);
          if (gid && uid) {
            // R08: 账号自身退群/被踢推进持久房级身份代次；普通成员退群仅冻结该成员绑定
            if (uid === s.self) {
              this.deliveryBindings?.revokeAccountOrGroup(this.account, gid, 'bot_left_group');
            } else {
              this.deliveryBindings?.freezeMemberBindingsInGroup(gid, uid);
            }
            this.observeGroupEvent(gid, raw);
          }
          return;
        }
        const poke = parsePokeNotice(raw, s.self);
        if (poke) {
          if (poke.scopeKind === 'group') {
            this.observeGroupEvent(poke.targetId, raw);
            const lane = (s.groups?.lanes() as GroupChannel[] | undefined)?.find(l => l.group === poke.targetId);
            void lane?.handlePoke(poke);
          } else {
            void s.dms.get(poke.targetId)?.handlePoke(poke);
          }
          return;
        }
        const welcome = parseWelcomeNotice(raw, s.self);
        if (welcome) {
          this.observeGroupEvent(welcome.group, raw);
          const lane = (s.groups?.lanes() as GroupChannel[] | undefined)?.find(l => l.group === welcome.group);
          void lane?.handleWelcome(welcome);
          return;
        }
        const noticeGid = idOf(raw.group_id);
        if (noticeGid) this.observeGroupEvent(noticeGid, raw);
        return;
      }
      if (raw.message_type === 'private') {
        const sender = idOf(raw.user_id);
        const target = sender === s.self ? idOf(raw.target_id) : sender;
        if (target) s.dms.get(target)?.input(raw);
        return;
      }
      if (raw.message_type === 'group') {
        const gid = idOf(raw.group_id);
        if (gid) {
          this.observeGroupEvent(gid, raw);
          s.groups?.dispatch(gid, raw);
        }
      }
    }, () => {
      if (this.driver !== driver) return;
      this.onDriverClose();
    }, this.heartbeatOpts);
    this.driver = driver;
    let failure = '本机 OneBot 连接或登录失败';
    try {
      let account: string;
      try {
        account = await driver.start(url, this.readOneBotToken());
      } catch (err) {
        if ((err as { onebotConnect?: boolean })?.onebotConnect) {
          this.enterStandby(host, driver, err instanceof Error ? err.message : failure);
          return;
        }
        throw err;
      }
      if (this.driver !== driver) return;
      if (self && account !== self) {
        failure = '登录 QQ 与指定账号不符，已断开';
        throw new Error(failure);
      }
      if (!self && account) {
        try { this.ctx.persist({ expectedSelfId: account }); } catch { /* ignore */ }
      }
      this.account = account;
      const accountScope = opaqueId(account, 'account');
      const primaryScope = group ? opaqueId(account, group) : accountScope;
      failure='无法确认本次增强与历史代号';
      const storage=selectDelivery(this.ctx.dataDir,account,host,this.ctx.cfg.chatMode,true,{deferSave:true});
      if(this.chat) await this.chat.begin(storage,this.ctx.cfg,primaryScope);
      else storage.save(storage.next);
      const monitor = new Monitor(host, this.ctx.timezone);
      const recent = new Map<string, Set<string>>();
      failure = '无法核对近期现场记录';
      const lastFailure = await monitor.recover(primaryScope, accountScope, (scope, key) => {
        const keys = recent.get(scope) ?? new Set<string>();
        rememberKey(keys, key);
        recent.set(scope, keys);
      });
      const shared: SingleShared = this.single = {
        legacySegment:this.chat?undefined:storage.next.segment,
        chat:this.chat,
        ctx: this.ctx,
        host,
        self: account,
        accountScope,
        primaryScope,
        sceneLimits: { maxLines: cfgInfo.scene.maxLines, maxTokens: cfgInfo.scene.maxTokens, maxAgeMs: cfgInfo.scene.maxAgeHours * 3600_000 },
        driver,
        monitor,
        queue: new TurnQueue(() => host.log.warn('本次群聊任务失败'), () => monitor.notify(), maxSlots, async () => {
          if(this.chat) return this.chat.maxSlots;
          const probe = await this.probeFork(host);
          return probe && probe !== 'untrusted' ? probe.maxSlots : undefined;
        }),
        budget: new WakeBudget(() => safeLimitsConfig(this.ctx.cfg.limits)),
        mediaCache: new MediaCache(),
        forwardCache: new Map(),
        burst: this.burstCfg,
        groupBurst: this.groupBurstCfg,
        followup,
        ambient: new AmbientGate(() => this.ctx.cfg.ambient, this.ctx.timezone, this.ambientRng),
        archive: this.archive,
        stickers: this.stickers,
        stealer: this.stickerStealer,
        stickerSeparatePauseMs: this.stickerSeparatePauseMs,
        bubbleSplitPauseMs: this.bubbleSplitPauseMs,
        ...(this.mediaFetcher ? { mediaFetcher: this.mediaFetcher } : {}),
        notices: this.notices,
        digestSupported,
        warmSlotSupported,
        recent,
        routes: new Map(),
        skips: new Map(),
        summaries: new Map(),
        searches: new Map(),
        turnOrigins: new Map(),
        messageOrigins: new Map(),
        lastFailure,
        previousCursor: host.store.latestCursor(),
        dms: new Map(),
        isOnline: () => this.state === 'online' && !this.disconnected && !this.stopping && this.ctx.cfg.enabled,
        enabled: id => !!shared.groups?.enabled(id),
        ensureDrained: () => {
          if (!shared.previousCursor) return Promise.resolve();
          return shared.drainPromise ??= (async () => {
            const through = shared.previousCursor;
            await host.drainPendingEvents(e =>
              e.source === this.id && e.cursor <= through
              && (e.type === QQMOTE_SCENE.type || e.type === QQMOTE_RESULT.type));
            shared.previousCursor = 0;
          })();
        },
        maybeScheduleDigest: (groupId, scope) => this.maybeScheduleDigest(groupId, scope),
        scopeLabel: (kind, id) => kind === 'group'
          ? (this.groupNames.get(id) ?? id)
          : (this.friendNames.get(id) ? `私聊 · ${this.friendNames.get(id)}` : `私聊 · ${id}`),
        deliveryBindings: this.deliveryBindings,
      };
      if(shared.chat) shared.chat.onRotate=scope=>{
        shared.queue.revoke(scope);
        for(const lane of (shared.groups?.lanes()??[]) as GroupChannel[]) lane.discardHistory();
        for(const lane of shared.dms.values()) lane.discardHistory();
        // An old download can finish after cancellation. Drop its cache object as well.
        shared.mediaCache=new MediaCache();
        shared.forwardCache=new Map();
        this.cancelDigest();
      };
      if (group) {
        failure = '无法初始化群监听通道';
        const make = (id: string) => new GroupChannel(shared, id);
        const main = make(group);
        await main.start();
        shared.groups = new Groups(this.ctx, {
          available: () => shared.isOnline(),
          open: async (_scope, lane) => { await lane.start(host); return () => lane.stop(); },
        }, main, group, account, driver, make);
        await shared.groups.update(groups, false);
      }
      if (dm.enabled) {
        for (const peer of dmUsers) {
          shared.dms.set(peer, new DmChannel(shared, peer, dm.maxPer10Minutes));
        }
      }
      if (this.driver !== driver || this.disconnected || this.state !== 'loading') {
        failure = '连接在启动过程中已中断';
        throw new Error(failure);
      }
      this.state = 'online';
      void driver.groups().then(list => {
        this.rememberGroupNames(list);
        this.syncScopesToBot();
      }).catch(() => { this.syncScopesToBot(); });
      if (dm.enabled || this.safeIds(dm.allowUsers).length > 0) {
        void driver.friends().then(list => {
          this.rememberFriendNames(list);
          this.syncScopesToBot();
        }).catch(() => undefined);
      }
      host.log.info('QQ Mote 单 Core 并发模式已就绪', {
        slots: maxSlots, groups: groups.length, dms: shared.dms.size,
        ...(warmSlotSupported ? { warmSlot: true } : {}),
      });
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : failure;
      driver.stop();
      await this.stop();
      this.state = 'error';
      this.lastErrorHint = msg;
      throw new Error(msg);
    }
  }

  private async startStandard(host: WorldHost, cfgInfo: ReturnType<typeof connection>): Promise<void> {
    const { group: primary, groups, url, self, dm } = cfgInfo;
    const group = this.branch?.group ?? primary;
    if (dm.enabled && !this.branch) {
      throw Error('私聊监听需要搭配支持单 Core 临时会话的 Bot（如 cortico-bot-mote@0.5.0）');
    }
    if (!this.groupHost && !this.branch && (groups.length !== 1 || groups[0] !== group || !group)) {
      throw Error('多群监听需要搭配 cortico-bot-mote@0.5.0 或独立会话宿主');
    }
    this.standardMode = true;
    this.group = group;
    this.state = 'loading';
    this.previousCursor = host.store.latestCursor();
    const driver = this.branch?.driver ?? new OneBot(event => {
      const gid = idOf(event.group_id) ?? '';
      if (gid && (event.post_type === 'notice' || event.message_type === 'group')) this.observeGroupEvent(gid, event);
      if (this.groups) this.groups.dispatch(gid, event);
      else if (!this.groupHost) this.input(event);
    }, () => {
      if (this.driver !== driver) return;
      this.onDriverClose();
    }, this.heartbeatOpts);
    this.driver = driver;
    let failure = '本机 OneBot 连接或登录失败';
    try {
      const account = this.branch?.account ?? await driver.start(url, this.readOneBotToken());
      if (this.driver !== driver) return;
      if (self && account !== self) {
        failure = '登录 QQ 与指定账号不符，已断开';
        throw new Error(failure);
      }
      this.account = account;
      this.scope = opaqueId(account, group);
      this.owner = this.ctx.cfg.sharedAccount.enabled ? this.ctx.cfg.sharedAccount.label.trim() || '号主' : undefined;
      if (this.owner) {
        failure = '无法核对共号回声记录';
        this.echoes = new EchoBook(this.ctx.dataDir, this.scope);
      }
      // 归档先于发送。重启只恢复去重依据，不恢复正文、回复权或最后一次发送状态。
      failure = '无法核对近期现场记录';
      this.recent.clear();
      for (const event of host.store.range({ source: this.id, limit: RECENT_SCENES })) {
        if (event.type !== QQMOTE_SCENE.type) continue;
        const scene = event.meta?.scene;
        if (!isRecord(scene) || scene.scope !== this.scope) {
          failure = '原有现场与当前账号或群不匹配，请使用独立部署';
          throw new Error(failure);
        }
        if (typeof event.meta?.triggerKey === 'string') this.recent.add(event.meta.triggerKey);
      }
      this.budget = this.branch?.budget;
      if (this.groupHost) {
        failure = '无法开启独立群会话，请检查群管理与运行记录';
        const budget = this.budget = new WakeBudget(() => safeLimitsConfig(this.ctx.cfg.limits));
        const rack: Groups = this.groups = new Groups(this.ctx, this.groupHost, this, group, account, driver,
          id => new QQMoteWorld(this.ctx, { group: id, account, driver, budget, enabled: () => rack.enabled(id) }));
        await rack.update(groups, false);
        if (this.driver !== driver || this.state !== 'loading') return;
      }
      this.state = 'online';
    } catch {
      if (!this.branch) driver.stop();
      await this.groups?.stop();
      this.groups = undefined;
      if (this.driver !== driver) return;
      this.state = 'error';
      throw new Error(failure);
    }
  }

  private onDriverClose() {
    this.cancelDigest();
    this.disconnectEpoch++;
    this.disconnected = true;
    if (!this.disconnectedAtMs) this.disconnectedAtMs = Date.now();
    const wasOnline = this.state === 'online';
    this.state = 'error';
    if (this.single) {
      this.single.queue.revoke();
      for (const lane of this.single.groups?.lanes() ?? []) void lane.suspend({ preserveContext: true });
      for (const dm of this.single.dms.values()) void dm.suspend({ preserveContext: true });
    } else if (this.standardHub) {
      void this.standardHub.suspendAll({ preserveContext: true });
    } else {
      void this.clear(false, true);
    }
    if (!this.stopping && !this.reconnecting && wasOnline && !this.branch) {
      this.host?.log.warn('OneBot 连接中断，准备自动重连');
      this.single?.monitor.notify();
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.stopping || this.reconnectTimer || this.state === 'online' || !this.driver || this.branch) return;
    const delayMs = Math.min(this.reconnectMaxMs, this.reconnectBaseMs * (2 ** Math.min(this.reconnectAttempt, 6)));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.tryReconnect();
    }, delayMs);
    this.reconnectTimer.unref();
  }

  private async tryReconnect() {
    const driver = this.driver;
    const host = this.host;
    if (this.stopping || this.reconnecting || this.state === 'online' || !driver || !host || this.branch) return;
    this.reconnecting = true;
    try {
      const { url } = connection(this.ctx.cfg);
      const logged = await driver.start(url, this.readOneBotToken());
      const connectedEpoch = this.disconnectEpoch;
      if (this.stopping || this.driver !== driver) {
        driver.stop();
        return;
      }
      if (this.account && logged !== this.account) {
        driver.stop();
        this.authMismatch = true;
        this.reconnectAttempt++;
        host.log.error('OneBot 重连账号与已绑定 QQ 不符，已拒绝上线');
        this.single?.monitor.notify();
        return;
      }
      const withinWindow = this.disconnectedAtMs > 0
        && Date.now() - this.disconnectedAtMs <= RECONNECT_KEEP_CONTEXT_MS;
      let preserveContext = !this.chat && withinWindow;
      if(this.chat && this.single) {
        const prevHistory = this.chat.proof().historyToken;
        const link=await discover(host,this.ctx.cfg);
        if(!link) throw Error('Enhanced delivery required');
        const storage=selectDelivery(this.ctx.dataDir,logged,host,this.ctx.cfg.chatMode,true,{deferSave:true});
        await link.begin(storage,this.ctx.cfg,this.single.primaryScope);
        if(this.stopping || !this.single || this.driver!==driver || this.disconnectEpoch!==connectedEpoch) return;
        preserveContext = withinWindow && !!prevHistory && link.proof().historyToken === prevHistory;
        link.onRotate=this.chat.onRotate;
        this.single.digestSupported=link.has('legacy-tasks');
        this.single.warmSlotSupported=link.has('warm');
        this.single.followup=link.has('followup');
        if (!preserveContext) {
          this.single.mediaCache=new MediaCache();
          this.single.forwardCache=new Map();
        }
        this.single.chat=this.chat=link;
      }
      const suspendOpts: SuspendOptions = preserveContext ? { preserveContext: true } : {};
      if (this.single) {
        await Promise.all([
          ...(this.single.groups?.lanes().map(l => l.suspend(suspendOpts)) ?? []),
          ...Array.from(this.single.dms.values(), d => d.suspend(suspendOpts)),
        ]);
      } else if (this.standardHub) {
        await this.standardHub.suspendAll(suspendOpts);
      } else if (this.groups) {
        await Promise.all(this.groups.lanes().map(l => l.suspend(suspendOpts)));
      } else {
        await this.suspend(suspendOpts);
      }
      if (this.stopping || this.driver !== driver || this.disconnectEpoch !== connectedEpoch) return;
      this.authMismatch = false;
      this.disconnected = false;
      this.disconnectedAtMs = 0;
      this.state = 'online';
      this.reconnectAttempt = 0;
      this.lastGroupsRefreshAtMs = Date.now();
      void driver.groups().then(list => {
        this.rememberGroupNames(list);
        if (this.single) this.syncScopesToBot();
      }).catch(() => undefined);
      if ((this.single || this.standardHub) && (this.safeDmCfg().enabled || this.safeIds(this.safeDmCfg().allowUsers).length > 0)) {
        void driver.friends().then(list => {
          this.rememberFriendNames(list);
          if (this.single) this.syncScopesToBot();
        }).catch(() => undefined);
      }
      host.log.info(preserveContext ? 'OneBot 已自动重连（保留近期上下文）' : 'OneBot 已自动重连');
      this.single?.monitor.notify();
    } catch {
      driver.stop();
      this.reconnectAttempt++;
      if (this.reconnectAttempt === 1 || this.reconnectAttempt % 5 === 0) {
        host.log.warn('OneBot 自动重连失败，继续退避重试', { attempt: this.reconnectAttempt });
      }
    } finally {
      this.reconnecting = false;
      if (!this.stopping && this.state !== 'online' && this.driver === driver) this.scheduleReconnect();
    }
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.cancelDigest();
    this.state = 'offline';
    this.stickerTagger.stop();
    this.stickerStealer.stop();
    if (this.standbyTimer) {
      clearTimeout(this.standbyTimer);
      this.standbyTimer = undefined;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    if (this.archivePruneTimer) {
      clearInterval(this.archivePruneTimer);
      this.archivePruneTimer = undefined;
    }
    for (const timer of this.digestTimers.values()) clearTimeout(timer);
    this.digestTimers.clear();
    this.reconnectAttempt = 0;
    this.authMismatch = false;
    this.disconnected = false;
    this.disconnectedAtMs = 0;
    this.lastGroupsRefreshAtMs = 0;
    this.lastFriendsRefreshAtMs = 0;
    this.proactiveLimits.clear();
    this.proactiveRecentStickers.length = 0;
    this.proactiveTextNeeded = 0;

    const single = this.single;
    this.single = undefined;
    if (single) {
      single.queue.revoke();
      single.driver.stop();
      await single.groups?.stop();
      await Promise.all(Array.from(single.dms.values(), d => d.stop()));
      await single.queue.stop();
      single.mediaCache.clear();
      single.ambient.reset();
      single.monitor.close();
      this.stickers.close();
      this.driver = undefined;
      this.host = undefined;
      this.archive.close();
      this.deliveryBindings?.close();
      this.deliveryBindings = undefined;
      return;
    }

    const hub = this.standardHub;
    this.standardHub = undefined;
    if (hub) {
      this.driver?.stop();
      await hub.stop();
      this.stickers.close();
      this.driver = undefined;
      this.host = undefined;
      this.standardMode = false;
      this.archive.close();
      this.deliveryBindings?.close();
      this.deliveryBindings = undefined;
      return;
    }

    const clearing = this.clear();
    const closing = this.groups?.stop();
    if (!this.branch) this.driver?.stop();
    this.driver = undefined;
    await Promise.all([clearing, closing]);
    this.stickers.close();
    this.groups = undefined;
    this.suspended = undefined;
    this.budget = undefined;
    this.active = undefined;
    this.host = undefined;
    this.mediaCache.clear();
    this.recent.clear();
    this.recentStickers.length = 0;
    this.textNeeded = 0;
    this.paused = false;
    this.standardMode = false;
    this.limits = this.createLimits();
    this.nextPullAtMs = 0;
    this.clearedAtMs = 0;
    this.archive.close();
    this.deliveryBindings?.close();
    this.deliveryBindings = undefined;
  }

  async suspend(opts?: SuspendOptions) {
    if (opts?.preserveContext) {
      this.nextPullAtMs = 0;
      await this.clear(true, true);
      return;
    }
    this.clearedAtMs = Date.now();
    this.mediaCache.clear(this.scope);
    await this.clear(true, false);
  }

  private async clear(suspending = false, preserveContext = false): Promise<void> {
    this.limits?.releaseReservations();
    this.preparing?.abort();
    this.preparing = undefined;
    const route = this.active;
    if (route) this.budget?.settle(route.target.turn);
    if (suspending) this.suspended = route;
    route?.revoke();
    clearTimeout(this.deadline);
    this.waiting = undefined;
    if (!preserveContext) {
      this.buffer.clear();
      this.sent.clear();
    }
    if (!route) return;
    const cursor = route.pendingCursor();
    if (cursor !== undefined && await this.withdraw(cursor)) {
      if (this.active === route) this.active = undefined;
    } else if (this.active === route && this.state === 'online' && !suspending) this.pause();
  }

  private async withdraw(cursor: number, host = this.host): Promise<boolean> {
    try {
      return await host?.withdrawPending?.(cursor) ?? false;
    } catch {
      host?.log.warn('无法确认待投递现场已撤回');
      return false;
    }
  }

  private pause(): void {
    if (this.paused) return;
    clearTimeout(this.deadline);
    this.active?.revoke();
    if (this.active) this.budget?.settle(this.active.target.turn);
    this.paused = true;
    this.waiting = undefined;
    this.host?.log.warn('当前现场未结清，暂停推送');
  }

  input(event: Record<string, unknown>): void {
    if (this.single || !this.listening() || !this.enabled()) return;
    const line = normalize(event, this.group, this.account, this.ctx.cfg.wakeWords, this.owner);
    const now = Date.now();
    if (!line) return;
    tagPeerBot(line, this.ctx.cfg);
    for (const [id, at] of this.sent) {
      if (at + CONFIRMED_TTL_MS > now) break;
      this.sent.delete(id);
    }
    if (this.sent.has(line.id) || this.echoes?.matches(line)) return;
    const triggerKey = opaqueId(this.scope, `message:${line.id}`);
    if (this.recent.has(triggerKey) || !this.buffer.accept(line, now)) return;
    if (this.ctx.cfg.archive?.enabled) {
      let replay = false;
      try { this.archive.appendMessage(this.scope, this.group, line, {
        labelOf: s => this.buffer.labelOf(s), onReplay: () => { replay = true; },
      }); }
      catch { this.host?.log.warn('写入群聊流水账失败'); }
      if (replay) return this.buffer.markReplay(line);
    } else this.buffer.trackWithoutArchive(line);
    const allowOwnerWake = !!this.owner && this.ctx.cfg.sharedAccount?.wakeOnOwner === true;
    if ((line.shared && (!allowOwnerWake || this.echoes?.matchesRecentText(line))) || line.ignored || line.atMs + LIVE_STALE_MS <= now) return;
    const quote = localQuote(line, this.buffer, this.ctx.cfg.archive?.enabled ? this.archive : undefined,
      this.scope, this.account, this.clearedAtMs, now);
    const reason = groupReason(line, this.ctx.cfg.wakeOnReply, this.sent, quote, allowOwnerWake);
    if (!reason) return;
    const recent = this.buffer.recentOwnImage(line, ordinaryImage);
    const history = this.buffer.before(line);
    const wake = {
      line: { ...line, groupContext: { linked: new Set([line.id]), recent: recent?.id } },
      reason, triggerKey, receivedAtMs: now, expiresAtMs: now + TURN_EXEC_MS,
      history: quote ? this.buffer.withQuote(line, history, quote, now) : history, fingerprint: fingerprint(line),
    };
    if (this.active || this.preparing) {
      if (this.waiting && this.waiting.expiresAtMs > now && this.waiting.line.sender !== line.sender) return;
      if (this.allowed(wake, now)) this.waiting = wake;
      return;
    }
    void this.dispatch(wake);
  }

  private allowed(wake: Wake, now: number) {
    if (!this.listening() || wake.expiresAtMs <= now || !this.enabled()) return false;
    const reason = this.limits.check(wake.line.sender, wake.fingerprint, now) || (this.budget?.full(now) ? 'global' : undefined);
    if (!reason) return true;
    this.limits.stats.blocked++;
    this.host?.log.emit('info', '群聊唤醒限流', { event: 'group-limited', data: { scope: this.scope, reason } });
    return false;
  }

  private next() {
    if (this.active || this.preparing) return;
    const wake = this.waiting;
    this.waiting = undefined;
    if (wake) void this.dispatch(wake);
  }

  private async dispatch(wake: Wake): Promise<void> {
    const host = this.host;
    const driver = this.driver;
    if (!host || !driver || !this.allowed(wake, Date.now())) return;
    const task = this.preparing = new AbortController();
    try {
      if (this.limits.pauseAfterError && host.llmStalls) {
        const stalls = await host.llmStalls(300_000);
        if (task.signal.aborted) return;
        if (stalls > 0) { this.limits.stats.blocked++; return; }
      }
      if (this.previousCursor > 0) {
        const through = this.previousCursor;
        await host.drainPendingEvents(e =>
          e.source === this.id && e.type === QQMOTE_SCENE.type && e.cursor <= through);
        if (task.signal.aborted) return;
        this.previousCursor = 0;
      }
      let records: Line[] | undefined;
      if (this.ctx.cfg.backfill && (this.owner || wake.history.length < 2) && Date.now() >= this.nextPullAtMs) {
        this.nextPullAtMs = Date.now() + (this.owner ? 10_000 : 300_000);
        this.limits.stats.pulls++;
        records = await driver.history(this.group, this.account, task.signal, this.owner, this.buffer.maxLines);
      }
      const now = Date.now();
      if (task.signal.aborted || !this.allowed(wake, now)) return;
      if (records?.length && this.ctx.cfg.backfill) {
        for (const row of records) tagPeerBot(row, this.ctx.cfg);
        const added = this.buffer.backfill(wake.line, records.filter(row => row.atMs > this.clearedAtMs
          && !this.sent.has(row.id) && !this.echoes?.matches(row)), now);
        if (this.ctx.cfg.archive?.enabled) for (const row of added) this.archive.restoreRepeat(this.scope, row);
        wake.history = withHistory(wake.line, wake.history, added, this.buffer.maxLines);
        const waiting = this.waiting;
        if (waiting) waiting.history = withHistory(waiting.line, waiting.history, added, this.buffer.maxLines);
      }
      wake.history = await recoverQuote(wake.line, wake.history, this.buffer, {
        driver, group: this.group, self: this.account, signal: task.signal, owner: this.owner, cleared: this.clearedAtMs,
        remote: this.ctx.cfg.backfill, media: this.ctx.cfg.media.enabled, sent: this.sent,
        prepare: row => {
          tagPeerBot(row, this.ctx.cfg);
          if (this.ctx.cfg.archive?.enabled) this.archive.restoreRepeat(this.scope, row);
        },
      });
      if (task.signal.aborted || !this.allowed(wake, Date.now())) return;
      await this.publish(host, wake, task.signal);
    } catch {
      if (!task.signal.aborted) this.pause();
    } finally {
      if (this.preparing === task) {
        this.preparing = undefined;
        this.next();
      }
    }
  }

  private async publish(host: WorldHost, wake: Wake, signal: AbortSignal) {
    const turn = randomUUID();
    const view = this.buffer.snapshot(wake.line, wake.reason, turn, this.scope, Date.now(), wake.history, {
      kind: 'group', accountScope: opaqueId(this.account, 'account'),
      scopeLabel: this.groupNames.get(this.group) ?? this.group,
      scopeExternalId: this.group,
      accountLabel: '账号跨群合并',
      accountExternalId: this.account,
    });
    if (!view) return;
    const media = this.ctx.cfg.media;
    const blobs = media.enabled
      ? await attachments(view.rows, host.modelFacts, signal, { scope: this.scope, cache: this.mediaCache })
      : undefined;
    const now = Date.now();
    if (signal.aborted || !this.allowed(wake, now) || !this.buffer.count(now)) return;
    if (this.budget && !this.budget.reserve(turn, now)) { this.limits.stats.blocked++; return; }
    if (blobs?.length) this.buffer.consumeMedia(view.rows, deliveredMediaIds(view.rows, blobs));
    const route = this.active = new Route({
      account: this.account, group: this.group, sender: wake.line.sender, message: wake.line.id,
      turn, expiresAtMs: wake.expiresAtMs, fingerprint: wake.fingerprint,
    }, wake.line.parts.filter(p => typeof p === 'string').join('\n'));
    this.deadline = setTimeout(() => {
      if (this.active !== route) return;
      this.pause();
      const cursor = route.pendingCursor();
      if (cursor !== undefined) void this.withdraw(cursor);
    }, wake.expiresAtMs - now);
    this.deadline.unref();
    try {
      this.recent.add(wake.triggerKey);
      if (this.recent.size > RECENT_SCENES) this.recent.delete(this.recent.values().next().value!);
      const event = await pushScene(host, this.ctx.timezone, view, wake.receivedAtMs, wake.triggerKey,
        this.ctx.cfg.media.enabled ? blobs : undefined);
      if (this.active !== route || route.isRevoked()) {
        if (event.contextDelivery === 'deliver' && event.meta?.triggerKey === wake.triggerKey) {
          await this.withdraw(event.cursor, host);
        }
        return;
      }
      if (!route.observe(event, 'archived')) this.pause();
    } catch {
      if (this.active === route) this.pause();
    }
  }

  onEventsSettled(events: readonly EventEnvelope[], outcome: 'delivered' | 'discarded'): void {
    if (this.standardHub) { this.standardHub.onEventsSettled(events, outcome); return; }
    if (this.single || !this.active) return;
    if (this.suspended === this.active) {
      if (outcome === 'discarded') this.active = undefined;
      return;
    }
    if (outcome !== 'delivered' || events.length !== 1 || !this.active.observe(events[0], 'delivered')) this.pause();
    else {
      const { sender, fingerprint, turn } = this.active.target;
      this.budget?.settle(turn, Date.now());
      this.limits.delivered(sender, fingerprint, Date.now());
    }
  }

  onTurnEnded(): void {
    if (this.standardHub) { this.standardHub.onTurnEnded(); return; }
    if (!this.single) this.active?.end();
  }

  onRunPhase({ state }: RunPhase): void {
    if (this.single) {
      const backoff = state === 'backoff';
      for (const lane of (this.single.groups?.lanes() ?? []) as GroupChannel[]) lane.setBackoff(backoff);
      for (const dm of this.single.dms.values()) dm.setBackoff(backoff);
      return;
    }
    if (this.standardHub) {
      this.standardHub.setBackoff(state === 'backoff');
      return;
    }
    this.limits.backoff = state === 'backoff';
    if (state === 'handoff') this.active?.beginHandoff();
  }

  onHandoffEnded(): void {
    if (this.standardHub) { this.standardHub.onHandoffEnded(); return; }
    if (this.single || !this.active || this.paused || this.state !== 'online') return;
    if (this.suspended !== this.active && !this.active.canRelease()) { this.pause(); return; }
    this.suspended = undefined;
    clearTimeout(this.deadline);
    this.active = undefined;
    this.next();
  }

  private skip(turn: string, reason?: string, signal?: AbortSignal, conflict?: boolean): ToolOutcome {
    const route = this.active;
    if (!route || !this.listening() || !this.enabled() || signal?.aborted) {
      return failed('未跳过：没有可用现场');
    }
    const target = route.claim(turn, Date.now());
    if (!target || target.account !== this.account || target.group !== this.group) {
      return failed('未跳过：轮次无效或已使用');
    }
    if (conflict) this.limits.recordConflict(Date.now());
    return { text: reason ? `已保持沉默：${reason}` : '已保持沉默' };
  }

  private readStandardSummary(turn: string, range: SummaryRange, signal?: AbortSignal): ToolOutcome {
    const route = this.active;
    if (!route || !this.listening() || !this.enabled() || signal?.aborted
        || route.target.turn !== turn || !this.ctx.cfg.archive?.enabled) {
      return failed('未查询：本轮未开启群聊摘要或现场已失效');
    }
    try { return { text: this.archive.getDigests(this.scope, range) }; }
    catch { return failed('读取本群摘要失败'); }
  }

  private searchStandardArchive(
    turn: string,
    opts: { query?: string; speaker?: string; days?: number; limit?: number },
    signal?: AbortSignal,
  ): ToolOutcome {
    const route = this.active;
    if (!route || !this.listening() || !this.enabled() || signal?.aborted
        || route.target.turn !== turn || !this.ctx.cfg.archive?.enabled) {
      return failed('未检索：本轮未开启群聊流水账或现场已失效');
    }
    try { return { text: this.archive.searchMessages(this.scope, opts) }; }
    catch { return failed('检索本群记录失败'); }
  }

  private async reply(turn: string, text: string, signal?: AbortSignal, sticker?: Mood, stickerFolder?: string): Promise<ToolOutcome> {
    const route = this.active;
    const driver = this.driver;
    if (!driver || !route || !this.listening() || !this.enabled() || signal?.aborted) {
      return failed('未发送：没有可用现场');
    }
    const now = Date.now();
    const target = route.claim(turn, now);
    if (!target || target.account !== this.account || target.group !== this.group) return failed('未发送：轮次无效或已使用');
    const limits = this.limits;
    const dayKey = stickerDayKey(this.ctx.timezone);
    if (this.stickerDay.key !== dayKey) this.stickerDay = { key: dayKey, count: 0 };
    const { image, deliveryMode, skipReason } = resolveStickerSend(
      this.ctx.botDir, this.ctx.cfg.stickers, this.textNeeded, limits.allowsSticker(now),
      sticker, `${route.triggerText}\n${text}`, this.recentStickers, this.stickerDay.count, stickerFolder,
    );
    const rawSeparate = !!image && deliveryMode === 'separate';
    if (signal?.aborted) return failed('未发送：已取消');
    const reservation = limits.reserveSend(rawSeparate ? 2 : 1, Date.now(), { priority: 'normal', deliveryReserve: 0 });
    if (!reservation.ok) return failed(SEND_BLOCK_TEXT[reservation.reason]);
    const { lease, granted } = reservation;
    const separateMode = rawSeparate && granted === 2;
    const effectiveImage = rawSeparate && granted === 1 ? undefined : image;
    const effectiveSkipReason = rawSeparate && granted === 1
      ? (skipReason ?? '发送额度仅剩 1 条，已优先发送正文')
      : skipReason;
    try {
      const outgoing = await applySignature(text, safeSignatureConfig(this.ctx.cfg.signature), {
        isDm: false, timezone: this.ctx.timezone, signal,
      });
      const sendAt = Date.now();
      if (signal?.aborted) return failed('未发送：已取消');
      if (sendAt >= target.expiresAtMs) return failed('未发送：轮次已过期');
      const pre = lease.canAttempt(sendAt);
      if (!pre.ok) return failed(SEND_BLOCK_TEXT[pre.reason === 'exhausted' ? 'send' : pre.reason]);
      const echoes = this.echoes;
      try { echoes?.markPair(outgoing, text, sendAt); } catch { return failed('未发送：共号回声记录不可用'); }
      lease.beginAttempt(sendAt);
      if (effectiveImage && !separateMode) {
        pushRecentSticker(this.recentStickers, effectiveImage.digest);
        this.textNeeded = stickerGapOf(this.ctx.cfg.stickers);
      }
      const result = await driver.send(target.group, target.message, outgoing, signal, separateMode ? undefined : effectiveImage?.data);
      if (result.kind === 'rejected') return failed('发送失败：平台拒绝');
      if (result.kind === 'unknown') return { text: '发送结果未确认，勿重发' };
      limits.stats.confirmed++;
      try { echoes?.markPair(outgoing, text, sendAt, result.id); } catch { this.host?.log.warn('本次回复仅保留回声摘要'); }
      let separateDelivered = false;
      let partialReason: PartialSendReason | undefined;
      if (separateMode && effectiveImage) {
        if (this.active !== route || route.isRevoked() || this.state !== 'online' || signal?.aborted) {
          partialReason = 'cancelled';
        } else {
          const okDelay = await pauseAbortable(this.stickerSeparatePauseMs, signal);
          if (!okDelay || this.active !== route || route.isRevoked() || this.state !== 'online' || signal?.aborted) {
            partialReason = 'cancelled';
          } else {
            const step2 = lease.beginAttempt(Date.now());
            if (!step2.ok) {
              partialReason = step2.reason === 'conflict' ? 'conflict' : step2.reason === 'backoff' ? 'backoff' : 'send_limit';
            } else {
              const stickerReceipt = await driver.sendSticker(target.group, effectiveImage.data, signal);
              if (stickerReceipt.kind === 'confirmed') {
                separateDelivered = true;
                pushRecentSticker(this.recentStickers, effectiveImage.digest);
                this.textNeeded = stickerGapOf(this.ctx.cfg.stickers);
                this.stickerDay.count++;
                this.stickers.recordUsed(effectiveImage.digest);
                const stickerAt = Date.now();
                this.sent.delete(stickerReceipt.id);
                this.sent.set(stickerReceipt.id, stickerAt);
                if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
              } else if (stickerReceipt.kind === 'rejected') {
                partialReason = 'platform_rejected';
              } else {
                partialReason = 'unknown_receipt';
              }
            }
          }
        }
      } else if (effectiveImage && !separateMode) {
        this.stickerDay.count++;
        this.stickers.recordUsed(effectiveImage.digest);
      }
      const hasDeliveredImage = separateMode ? separateDelivered : !!effectiveImage;
      if (this.active === route && !route.isRevoked() && this.state === 'online') {
        if (!hasDeliveredImage && this.textNeeded) this.textNeeded--;
        const confirmedAtMs = Date.now();
        this.sent.delete(result.id);
        this.sent.set(result.id, confirmedAtMs);
        if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
        const botLine: Line = {
          id: result.id, sender: target.account, atMs: Math.floor(confirmedAtMs / 1000) * 1000, label: '你',
          parts: hasDeliveredImage ? [text, '[表情]'] : [text], called: false, bot: true, mention: false, intact: !hasDeliveredImage,
        };
        this.buffer.acceptBotEcho(botLine, confirmedAtMs);
        if (this.ctx.cfg.archive?.enabled) {
          try { this.archive.appendMessage(this.scope, this.group, botLine); } catch { /* ignore */ }
        }
      }
      if (separateMode && !separateDelivered) {
        limits.notePartial(partialReason ?? 'sticker_failed', Date.now());
      }
      return {
        text: sendReceiptText(
          hasDeliveredImage ? effectiveImage : undefined,
          sticker,
          separateMode && !separateDelivered ? `独立表情气泡未送达（${PARTIAL_REASON_LABEL[partialReason ?? 'sticker_failed']}）` : effectiveSkipReason,
          false,
          separateDelivered,
        ),
      };
    } finally {
      lease.release();
    }
  }

  private singleStats() {
    const s = this.single;
    if (!s) return { running: 0, waiting: 0, peak: 0, rejected: 0, expired: 0, errors: 0, buffered: 0, listening: 0, routes: 0 };
    const groupLanes = (s.groups?.lanes() ?? []) as GroupChannel[];
    const dmLanes = Array.from(s.dms.values());
    return {
      ...s.queue.stats(),
      buffered: groupLanes.reduce((n, l) => n + l.count(), 0) + dmLanes.reduce((n, d) => n + d.count(), 0),
      listening: groupLanes.filter(l => l.listening()).length + dmLanes.filter(d => d.listening()).length,
      routes: s.routes.size,
    };
  }

  private safeIds(raw?: unknown): string[] {
    try { return parseIdList(raw ?? ''); } catch { return []; }
  }

  private safeSceneCfg() {
    try { return resolveSceneConfig(this.ctx.cfg.scene); } catch { return { ...SCENE_DEFAULTS }; }
  }

  private safeDmCfg() {
    try { return resolveDmConfig(this.ctx.cfg.dm); } catch { return { ...DM_DEFAULTS }; }
  }

  private safeAmbientCfg(editing = false) {
    const raw = this.ctx.cfg.ambient;
    try {
      // 旧配置时段无效时保留名单和原文供纠正，监控不能把它显示为已生效。
      if (typeof raw?.hours === 'string' && parseActiveHours(raw.hours) === undefined) {
        const rest = resolveAmbientConfig({ ...raw, hours: AMBIENT_DEFAULTS.hours });
        return { ...rest, enabled: editing && rest.enabled, hours: raw.hours };
      }
      return resolveAmbientConfig(raw);
    } catch { return { ...AMBIENT_DEFAULTS }; }
  }

  private safeProactiveCfg() {
    return safeProactiveConfig(this.ctx.cfg.proactive);
  }

  private safeArchiveCfg() {
    try { return resolveArchiveConfig(this.ctx.cfg.archive); } catch { return { ...ARCHIVE_DEFAULTS }; }
  }

  private safeDigestCfg() {
    try { return resolveDigestConfig(this.ctx.cfg.digest); } catch { return { ...DIGEST_DEFAULTS }; }
  }

  private observeGroupEvent(gid: string, raw: Record<string, unknown>) {
    if (!gid) return;
    const nested = isRecord(raw.group_info) && typeof raw.group_info.group_name === 'string' ? raw.group_info.group_name : '';
    const candidate = typeof raw.group_name === 'string' && raw.group_name.trim()
      ? raw.group_name
      : (nested.trim() ? nested : (raw.post_type === 'notice' && typeof raw.name_new === 'string' ? raw.name_new : ''));
    if (candidate.trim()) {
      const cleaned = redact(candidate).trim().slice(0, 128);
      if (cleaned && this.groupNames.get(gid) !== cleaned) {
        this.rememberGroupNames([{ id: gid, name: cleaned }]);
      }
      return;
    }
    const driver = this.driver;
    if (!driver || this.state !== 'online' || this.disconnected || this.stopping) return;
    const now = Date.now();
    const unknownGroup = !this.groupNames.has(gid);
    const intervalMs = unknownGroup ? 30_000 : 5 * 60_000;
    if (now - this.lastGroupsRefreshAtMs < intervalMs) return;
    this.lastGroupsRefreshAtMs = now;
    void driver.groups().then(list => this.rememberGroupNames(list)).catch(() => undefined);
  }

  private rememberGroupNames(groups: unknown) {
    if (!Array.isArray(groups)) return;
    let changed = false;
    for (const item of groups) {
      if (isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string' && item.name.trim()) {
        if (this.groupNames.get(item.id) !== item.name) changed = true;
        this.groupNames.set(item.id, item.name);
      }
    }
    if (changed) this.syncScopesToBot();
  }

  private rememberFriendNames(friends: ReadonlyArray<{ id: string; name: string; nickname?: string; remark?: string }>) {
    let changed = false;
    for (const item of friends) {
      if (!item.id) continue;
      const remark = typeof item.remark === 'string' ? item.remark.trim() : '';
      const nickname = typeof item.nickname === 'string' ? item.nickname.trim() : '';
      const name = item.name.trim() || remark || nickname || item.id;
      this.friendMeta.set(item.id, { name, nickname, remark });
      if (name && this.friendNames.get(item.id) !== name) {
        changed = true;
        this.friendNames.set(item.id, name);
      }
    }
    this.lastFriendsRefreshAtMs = Date.now();
    if (changed) this.syncScopesToBot();
  }

  private isOnlineForProactive(): boolean {
    return Boolean(this.driver && this.ctx.cfg.enabled && !this.stopping && !this.disconnected && this.state === 'online');
  }

  private hasActiveStandardGroupTurn(): boolean {
    return Boolean(this.standardHub?.hasActiveGroupRoute() || (this.active && !this.active.isRevoked()));
  }

  private authorizedProactiveIds() {
    const cfg = this.ctx.cfg;
    const dm = this.safeDmCfg();
    const proactive = this.safeProactiveCfg();
    const configuredGroups = Array.isArray(cfg.listenGroups)
      ? cfg.listenGroups
      : (cfg.groupIds && cfg.groupIds.trim() ? this.safeIds(cfg.groupIds) : []);
    const whitelistGroupIds = [...new Set([...configuredGroups, ...(this.group ? [this.group] : [])].filter(Boolean))];
    const whitelistUserIds = this.safeIds(dm.allowUsers);
    let groupIds: string[];
    let userIds: string[];
    if (proactive.filterMode === 'custom') {
      const pickedGroups = new Set(this.safeIds(proactive.allowGroups));
      const pickedUsers = new Set(this.safeIds(proactive.allowUsers));
      groupIds = whitelistGroupIds.filter(id => pickedGroups.has(id));
      userIds = whitelistUserIds.filter(id => pickedUsers.has(id));
    } else {
      groupIds = whitelistGroupIds;
      userIds = whitelistUserIds;
    }
    return {
      proactive,
      dm,
      whitelistGroupIds,
      whitelistUserIds,
      groupIds,
      userIds,
    };
  }

  private async ensureProactiveCatalog(
    needGroups: boolean,
    needFriends: boolean,
    groupIds: readonly string[],
    userIds: readonly string[],
  ): Promise<void> {
    const driver = this.driver;
    if (!driver || !this.isOnlineForProactive()) return;
    const now = Date.now();
    const tasks: Promise<unknown>[] = [];
    const missingGroupName = groupIds.some(id => !this.groupNames.has(id));
    if (needGroups && groupIds.length > 0 && (missingGroupName || now - this.lastGroupsRefreshAtMs > 60_000)) {
      this.lastGroupsRefreshAtMs = now;
      tasks.push(driver.groups().then(list => this.rememberGroupNames(list)).catch(() => undefined));
    }
    const missingFriendMeta = userIds.some(id => !this.friendMeta.has(id));
    if (needFriends && userIds.length > 0 && (missingFriendMeta || now - this.lastFriendsRefreshAtMs > 60_000)) {
      this.lastFriendsRefreshAtMs = now;
      tasks.push(driver.friends().then(list => {
        this.rememberFriendNames(list);
        this.cachedFriends = { at: Date.now(), list };
      }).catch(() => undefined));
    }
    if (tasks.length) await Promise.all(tasks);
  }

  private formatAuthorizedFriendDisplay(id: string): { display: string; aliases: string[] } {
    const meta = this.friendMeta.get(id);
    const remark = meta?.remark ?? '';
    const nickname = meta?.nickname ?? '';
    const fallbackName = this.friendNames.get(id) ?? '';
    const aliases = [...new Set([remark, nickname, fallbackName].map(s => s.trim()).filter(s => s && s !== id))];
    const display = remark && nickname && remark !== nickname
      ? `${remark}（昵称：${nickname}）`
      : (aliases[0] ?? id);
    return { display, aliases };
  }

  private async proactiveTargets(
    opts: { kind: ProactiveTargetFilter; query?: string },
    signal?: AbortSignal,
  ): Promise<ToolOutcome> {
    const auth = this.authorizedProactiveIds();
    if (!auth.proactive.enabled) {
      return failed('未查询：微尘 QQ 已关闭主动发消息功能，可在插件「策略与偏好 → 主动发消息」中开启');
    }
    if (!this.isOnlineForProactive()) {
      return failed('未查询：微尘 QQ 当前未在线，请确认 OneBot 已连接并启用');
    }
    if (this.hasActiveStandardGroupTurn()) {
      return failed('未查询：群聊现场回合不允许枚举或跨通道操作其他目标');
    }
    if (signal?.aborted) return failed('未查询：已取消');
    await this.ensureProactiveCatalog(opts.kind !== 'dm', opts.kind !== 'group', auth.groupIds, auth.userIds);
    if (signal?.aborted) return failed('未查询：已取消');

    const q = opts.query?.trim().toLowerCase() ?? '';
    const groupLines: string[] = [];
    if (opts.kind !== 'dm') {
      for (const id of auth.groupIds) {
        const name = this.groupNames.get(id) ?? '';
        const match = !q || id.includes(q) || name.toLowerCase().includes(q);
        if (!match) continue;
        groupLines.push(name && name !== id ? `- ${name}（群号 ${id}）` : `- 群号 ${id}`);
      }
    }
    const dmLines: string[] = [];
    if (opts.kind !== 'group') {
      for (const id of auth.userIds) {
        const { display, aliases } = this.formatAuthorizedFriendDisplay(id);
        const match = !q || id.includes(q) || aliases.some(a => a.toLowerCase().includes(q));
        if (!match) continue;
        dmLines.push(display !== id ? `- ${display}（QQ ${id}）` : `- QQ ${id}`);
      }
    }

    const parts: string[] = ['已授权主动发消息目标（默认仅展示白名单授权群聊与好友）：'];
    if (opts.kind !== 'dm') {
      parts.push('[群聊]', ...(groupLines.length ? groupLines : ['- （无匹配授权群聊）']));
    }
    if (opts.kind !== 'group') {
      parts.push('[好友私聊]', ...(dmLines.length ? dmLines : ['- （无匹配授权好友）']));
    }
    if (!auth.groupIds.length && !auth.userIds.length) {
      parts.push('提示：当前没有已开启主动发送的白名单目标。请先在微尘 QQ「通道与动态」配置监听群或私聊白名单好友，再在「策略与偏好 → 主动发消息」确认开启。');
    }
    if (auth.proactive.allowUnlisted) {
      parts.push('说明：已开启允许未加白名单号码；也可直接传任意数字 QQ 号或群号给 qqmote_send，并显式指定 targetType（group 或 dm）。');
    }
    return { text: parts.join('\n') };
  }

  private getProactiveLimits(kind: ProactiveTargetKind, targetId: string): ChatLimits {
    const key = `${kind}:${targetId}`;
    let limits = this.proactiveLimits.get(key);
    if (!limits) {
      limits = new ChatLimits(
        () => kind === 'dm'
          ? effectiveDmLimits(this.ctx.cfg, this.safeDmCfg().maxPer10Minutes)
          : effectiveGroupLimits(this.ctx.cfg, targetId),
        this.ctx.timezone,
        () => { this.host?.log.info('主动发送频控达到上限'); },
      );
      this.proactiveLimits.set(key, limits);
      if (this.proactiveLimits.size > 128) {
        this.proactiveLimits.delete(this.proactiveLimits.keys().next().value!);
      }
    }
    return limits;
  }

  private findProactiveLaneSink(kind: ProactiveTargetKind, targetId: string): {
    limits: ChatLimits;
    sharedOwner: boolean;
    markPending: (outgoing: string, raw: string, at: number) => void;
    recordConfirmed: (outgoing: string, raw: string, sentAt: number, msgId: string, hasImage: boolean, confirmedAt: number) => void;
    recordStickerConfirmed: (msgId: string, confirmedAt: number) => void;
  } {
    if (this.single) {
      if (kind === 'group') {
        const lane = (this.single.groups?.lanes() as GroupChannel[] | undefined)?.find(l => l.group === targetId);
        if (lane) {
          return {
            limits: lane.proactiveLimits(),
            sharedOwner: this.ctx.cfg.sharedAccount?.enabled === true,
            markPending: (out, raw, at) => lane.markProactivePending(out, raw, at),
            recordConfirmed: (out, raw, sentAt, msgId, hasImg, cAt) => lane.recordProactiveConfirmed(out, raw, sentAt, msgId, hasImg, cAt),
            recordStickerConfirmed: (msgId, cAt) => lane.recordProactiveStickerConfirmed(msgId, cAt),
          };
        }
      } else {
        const lane = this.single.dms.get(targetId);
        if (lane) {
          return {
            limits: lane.proactiveLimits(),
            sharedOwner: this.ctx.cfg.sharedAccount?.enabled === true,
            markPending: (out, raw, at) => lane.markProactivePending(out, raw, at),
            recordConfirmed: (out, raw, sentAt, msgId, hasImg, cAt) => lane.recordProactiveConfirmed(out, raw, sentAt, msgId, hasImg, cAt),
            recordStickerConfirmed: (msgId, cAt) => lane.recordProactiveStickerConfirmed(msgId, cAt),
          };
        }
      }
    } else if (this.standardHub) {
      const lane = this.standardHub.findLane(kind, targetId);
      if (lane) {
        return {
          limits: lane.limits,
          sharedOwner: Boolean(lane.owner),
          markPending: (out, raw, at) => lane.markProactivePending(out, raw, at),
          recordConfirmed: (out, raw, sentAt, msgId, hasImg, cAt) => lane.recordProactiveConfirmed(out, raw, sentAt, msgId, kind, targetId, hasImg, cAt),
          recordStickerConfirmed: (msgId, cAt) => lane.recordProactiveStickerConfirmed(msgId, cAt),
        };
      }
    } else if (kind === 'group') {
      const legacyLane = ((this.groups?.lanes() ?? (this.group ? [this] : [])) as QQMoteWorld[]).find(w => w.group === targetId);
      if (legacyLane) {
        return {
          limits: legacyLane.limits,
          sharedOwner: Boolean(legacyLane.owner),
          markPending: (out, raw, at) => { try { legacyLane.echoes?.markPair(out, raw, at); } catch { /* ignore */ } },
          recordConfirmed: (out, raw, sentAt, msgId, hasImg, cAt) => {
            try { legacyLane.echoes?.markPair(out, raw, sentAt, msgId); } catch { /* ignore */ }
            legacyLane.sent.delete(msgId);
            legacyLane.sent.set(msgId, cAt);
            if (legacyLane.sent.size > 500) legacyLane.sent.delete(legacyLane.sent.keys().next().value!);
            const botLine: Line = {
              id: msgId, sender: this.account, atMs: Math.floor(cAt / 1000) * 1000, label: '你',
              parts: hasImg ? [raw, '[表情]'] : [raw], called: false, bot: true, mention: false, intact: !hasImg,
            };
            legacyLane.buffer.acceptBotEcho(botLine, cAt);
            if (this.ctx.cfg.archive?.enabled) {
              try { legacyLane.archive.appendMessage(legacyLane.scope, targetId, botLine); } catch { /* ignore */ }
            }
          },
          recordStickerConfirmed: (msgId, cAt) => {
            legacyLane.sent.delete(msgId);
            legacyLane.sent.set(msgId, cAt);
            if (legacyLane.sent.size > 500) legacyLane.sent.delete(legacyLane.sent.keys().next().value!);
          },
        };
      }
    }
    return {
      limits: this.getProactiveLimits(kind, targetId),
      sharedOwner: this.ctx.cfg.sharedAccount?.enabled === true,
      markPending: () => {},
      recordConfirmed: () => {},
      recordStickerConfirmed: () => {},
    };
  }

  private async proactiveSend(
    opts: {
      target: string;
      targetType?: ProactiveTargetKind;
      text: string;
      sticker?: Mood;
      stickerFolder?: string;
    },
    signal?: AbortSignal,
  ): Promise<ToolOutcome> {
    const auth = this.authorizedProactiveIds();
    if (!auth.proactive.enabled) {
      return failed('未发送：微尘 QQ 已关闭主动发消息功能，可在插件「策略与偏好 → 主动发消息」中开启');
    }
    const driver = this.driver;
    if (!driver || !this.isOnlineForProactive()) {
      return failed('未发送：微尘 QQ 当前未在线，请确认 OneBot 已连接并启用');
    }
    if (this.hasActiveStandardGroupTurn()) {
      return failed('未发送：当前处于群聊现场回合，请用 qqmote_reply 回复本群，不允许跨目标主动发送');
    }
    if (signal?.aborted) return failed('未发送：已取消');

    const rawTarget = opts.target.trim();
    const isNumericId = /^[1-9]\d*$/.test(rawTarget) && Number.isSafeInteger(Number(rawTarget));
    await this.ensureProactiveCatalog(
      opts.targetType !== 'dm',
      opts.targetType !== 'group',
      auth.groupIds,
      auth.userIds,
    );
    if (signal?.aborted || !this.isOnlineForProactive()) return failed('未发送：已取消或连接已断开');

    let resolved: { kind: ProactiveTargetKind; id: string; display: string } | undefined;
    const authGroupSet = new Set(auth.groupIds);
    const authUserSet = new Set(auth.userIds);

    if (isNumericId) {
      const hits: Array<{ kind: ProactiveTargetKind; id: string; display: string }> = [];
      if (opts.targetType !== 'dm' && authGroupSet.has(rawTarget)) {
        hits.push({ kind: 'group', id: rawTarget, display: this.groupNames.get(rawTarget) ?? rawTarget });
      }
      if (opts.targetType !== 'group' && authUserSet.has(rawTarget)) {
        hits.push({ kind: 'dm', id: rawTarget, display: this.formatAuthorizedFriendDisplay(rawTarget).display });
      }
      if (hits.length === 1) {
        resolved = hits[0];
      } else if (hits.length > 1) {
        return failed(`未发送：号码 ${rawTarget} 同时命中已授权的群聊与好友，请补充 targetType（group 或 dm）以明确目标`);
      } else if (auth.proactive.allowUnlisted) {
        if (!opts.targetType) {
          return failed(`未发送：号码 ${rawTarget} 不在白名单中；向未加白名单号码发送时请显式指定 targetType（group 或 dm）`);
        }
        const display = opts.targetType === 'group'
          ? (this.groupNames.get(rawTarget) ?? rawTarget)
          : this.formatAuthorizedFriendDisplay(rawTarget).display;
        resolved = { kind: opts.targetType, id: rawTarget, display };
      } else {
        return failed(`未发送：目标 ${rawTarget} 不在已授权白名单中。请先用 qqmote_targets 查看已授权群聊与好友，或在微尘 QQ「策略与偏好 → 主动发消息」中授权该目标。`);
      }
    } else {
      const q = rawTarget.toLowerCase();
      type Candidate = { kind: ProactiveTargetKind; id: string; display: string; names: string[] };
      const candidates: Candidate[] = [];
      if (opts.targetType !== 'dm') {
        for (const id of auth.groupIds) {
          const name = (this.groupNames.get(id) ?? '').trim();
          if (name) candidates.push({ kind: 'group', id, display: name, names: [name] });
        }
      }
      if (opts.targetType !== 'group') {
        for (const id of auth.userIds) {
          const { display, aliases } = this.formatAuthorizedFriendDisplay(id);
          if (aliases.length) candidates.push({ kind: 'dm', id, display, names: aliases });
        }
      }
      const exact = candidates.filter(c => c.names.some(n => n.toLowerCase() === q));
      const matched = exact.length ? exact : candidates.filter(c => c.names.some(n => n.toLowerCase().includes(q)));
      if (matched.length === 1) {
        resolved = { kind: matched[0].kind, id: matched[0].id, display: matched[0].display };
      } else if (matched.length > 1) {
        const list = matched.slice(0, 6).map(c => `${c.kind === 'group' ? '群聊' : '好友'}「${c.display}」(${c.id})`).join('、');
        return failed(`未发送：名称「${rawTarget}」同时匹配多个已授权目标：${list}。请改用具体号码或指定 targetType。`);
      } else {
        const hint = auth.proactive.allowUnlisted
          ? '；若要发给未加白名单目标，请直接填数字 QQ 号或群号并指定 targetType'
          : '';
        return failed(`未发送：未在已授权白名单中找到名为「${rawTarget}」的目标。请先调用 qqmote_targets 查看可用名单${hint}。`);
      }
    }

    const budgeted = applyReplyBudget(opts.text, replyBudgetFor('', resolved.kind));
    if (!budgeted.ok) return failed(budgeted.error);
    const bodyText = budgeted.text;

    const sink = this.findProactiveLaneSink(resolved.kind, resolved.id);
    const now = Date.now();
    const dayKey = stickerDayKey(this.ctx.timezone, now);
    if (this.proactiveStickerDay.key !== dayKey) this.proactiveStickerDay = { key: dayKey, count: 0 };
    const { image, deliveryMode, skipReason } = resolveStickerSend(
      this.ctx.botDir, this.ctx.cfg.stickers, this.proactiveTextNeeded, sink.limits.allowsSticker(now),
      opts.sticker, bodyText, this.proactiveRecentStickers, this.proactiveStickerDay.count, opts.stickerFolder, this.stickers,
    );
    const sigCfg = safeSignatureConfig(this.ctx.cfg.signature);
    const splitCfg = safeSplitConfig(this.ctx.cfg.split, this.ctx.cfg.scene);
    const rawSeparate = !!image && deliveryMode === 'separate';
    const allowSplit = splitCfg.enabled && (!sink.sharedOwner || splitCfg.allowInSharedAccount);
    const plan = allowSplit && !rawSeparate
      ? planSplitBubbles(bodyText, splitCfg, this.bubbleSplitPauseMs)
      : { chunks: [bodyText], waitsMs: [0], cancelledByThreshold: false };
    const wantSplit = plan.chunks.length >= 2;
    const want = rawSeparate ? 2 : plan.chunks.length;
    const canSend = () => !signal?.aborted && this.isOnlineForProactive() && !this.hasActiveStandardGroupTurn();
    if (!canSend()) return failed('未发送：连接已断开或已取消');

    const reservation = sink.limits.reserveSend(want, Date.now(), { priority: 'normal', deliveryReserve: 0 });
    if (!reservation.ok) return failed(SEND_BLOCK_TEXT[reservation.reason]);
    const { lease, granted } = reservation;
    const doSplit = wantSplit && granted >= plan.chunks.length;
    if (wantSplit && !doSplit) lease.shrinkTo(1);
    const separateMode = rawSeparate && granted >= 2;
    const effectiveImage = rawSeparate && granted < 2 ? undefined : image;
    const effectiveSkipReason = rawSeparate && granted < 2
      ? (skipReason ?? '发送额度仅剩 1 条，已优先发送正文')
      : skipReason;
    const kindLabel = resolved.kind === 'group' ? '群聊' : '好友';
    const targetLabel = resolved.display !== resolved.id ? `${kindLabel}「${resolved.display}」(${resolved.id})` : `${kindLabel} ${resolved.id}`;

    try {
      if (doSplit) {
        const rawChunks = plan.chunks;
        const outChunks = await signPlannedChunks(rawChunks, sigCfg, raw => applySignature(raw, sigCfg, {
          isDm: resolved.kind === 'dm', timezone: this.ctx.timezone, signal,
        }));
        const at1 = Date.now();
        if (!canSend()) return failed('未发送：连接已断开或已取消');
        const pre1 = lease.canAttempt(at1);
        if (!pre1.ok) return failed(SEND_BLOCK_TEXT[pre1.reason === 'exhausted' ? 'send' : pre1.reason]);
        sink.markPending(outChunks[0], rawChunks[0], at1);
        lease.beginAttempt(at1);
        const r1 = resolved.kind === 'dm'
          ? await driver.sendPrivate(resolved.id, outChunks[0], signal)
          : await driver.send(resolved.id, undefined, outChunks[0], signal);
        if (r1.kind === 'rejected') return failed(`发送失败：平台拒绝向${targetLabel}发送`);
        if (r1.kind === 'unknown') return { text: `向${targetLabel}发送结果未确认，勿重发` };
        sink.limits.stats.confirmed++;
        sink.recordConfirmed(outChunks[0], rawChunks[0], at1, r1.id, false, Date.now());
        let confirmedCount = 1;
        let partialReason: PartialSendReason | undefined;
        let sleptMs = 0;
        let budgetCut = false;
        for (let i = 1; i < rawChunks.length; i++) {
          const isLast = i === rawChunks.length - 1;
          const w = takeSplitWaitMs(plan.waitsMs[i] ?? 0, sleptMs, splitCfg.maxTotalSec, budgetCut, this.bubbleSplitPauseMs !== undefined);
          sleptMs = w.nextSleptMs;
          budgetCut = w.nextBudgetCut;
          const okPause = w.waitMs > 0 ? await pauseAbortable(w.waitMs, signal) : canSend();
          if (!okPause || !canSend()) { partialReason = 'cancelled'; break; }
          const atI = Date.now();
          const stepI = lease.beginAttempt(atI);
          if (!stepI.ok) {
            partialReason = stepI.reason === 'conflict' ? 'conflict' : stepI.reason === 'backoff' ? 'backoff' : 'send_limit';
            break;
          }
          const attachImage = isLast ? effectiveImage : undefined;
          sink.markPending(outChunks[i], rawChunks[i], atI);
          const rI = resolved.kind === 'dm'
            ? await driver.sendPrivate(resolved.id, outChunks[i], signal, attachImage?.data)
            : await driver.send(resolved.id, undefined, outChunks[i], signal, attachImage?.data);
          if (rI.kind === 'confirmed') {
            confirmedCount++;
            sink.limits.stats.confirmed++;
            sink.recordConfirmed(outChunks[i], rawChunks[i], atI, rI.id, Boolean(attachImage), Date.now());
            if (attachImage) {
              pushRecentSticker(this.proactiveRecentStickers, attachImage.digest);
              this.proactiveTextNeeded = stickerGapOf(this.ctx.cfg.stickers);
              this.proactiveStickerDay.count++;
              this.stickers.recordUsed(attachImage.digest);
            } else if (isLast && this.proactiveTextNeeded) {
              this.proactiveTextNeeded--;
            }
          } else if (rI.kind === 'rejected') {
            partialReason = 'platform_rejected';
            break;
          } else {
            partialReason = 'unknown_receipt';
            break;
          }
        }
        this.host?.log.info('已主动发送 QQ 消息', { targetKind: resolved.kind, targetId: resolved.id, confirmedCount, totalChunks: rawChunks.length });
        if (confirmedCount < rawChunks.length) {
          const reason = partialReason ?? 'second_bubble_failed';
          sink.limits.notePartial(reason, Date.now());
          return { text: `已向${targetLabel}发送 ${confirmedCount}/${rawChunks.length} 条，后续气泡未送达（${PARTIAL_REASON_LABEL[reason]}）` };
        }
        return { text: `已向${targetLabel}发送消息。${sendReceiptText(effectiveImage, opts.sticker, effectiveSkipReason, budgeted.trimmed, false)}` };
      }

      const outgoing = await applySignature(bodyText, sigCfg, {
        isDm: resolved.kind === 'dm', timezone: this.ctx.timezone, signal,
      });
      const sendAt = Date.now();
      if (!canSend()) return failed('未发送：连接已断开或已取消');
      const pre = lease.canAttempt(sendAt);
      if (!pre.ok) return failed(SEND_BLOCK_TEXT[pre.reason === 'exhausted' ? 'send' : pre.reason]);
      sink.markPending(outgoing, bodyText, sendAt);
      lease.beginAttempt(sendAt);
      const sendReceipt = resolved.kind === 'dm'
        ? await driver.sendPrivate(resolved.id, outgoing, signal, separateMode ? undefined : effectiveImage?.data)
        : await driver.send(resolved.id, undefined, outgoing, signal, separateMode ? undefined : effectiveImage?.data);
      if (sendReceipt.kind === 'rejected') return failed(`发送失败：平台拒绝向${targetLabel}发送`);
      if (sendReceipt.kind === 'unknown') return { text: `向${targetLabel}发送结果未确认，勿重发` };
      sink.limits.stats.confirmed++;

      let separateDelivered = false;
      let partialReason: PartialSendReason | undefined;
      if (separateMode && effectiveImage) {
        if (!canSend()) {
          partialReason = 'cancelled';
        } else {
          const okDelay = await pauseAbortable(this.stickerSeparatePauseMs, signal);
          if (!okDelay || !canSend()) {
            partialReason = 'cancelled';
          } else {
            const step2 = lease.beginAttempt(Date.now());
            if (!step2.ok) {
              partialReason = step2.reason === 'conflict' ? 'conflict' : step2.reason === 'backoff' ? 'backoff' : 'send_limit';
            } else {
              const stickerReceipt = resolved.kind === 'dm'
                ? await driver.sendPrivateSticker(resolved.id, effectiveImage.data, signal)
                : await driver.sendSticker(resolved.id, effectiveImage.data, signal);
              if (stickerReceipt.kind === 'confirmed') {
                separateDelivered = true;
                pushRecentSticker(this.proactiveRecentStickers, effectiveImage.digest);
                this.proactiveTextNeeded = stickerGapOf(this.ctx.cfg.stickers);
                this.proactiveStickerDay.count++;
                this.stickers.recordUsed(effectiveImage.digest);
                sink.recordStickerConfirmed(stickerReceipt.id, Date.now());
              } else if (stickerReceipt.kind === 'rejected') {
                partialReason = 'platform_rejected';
              } else {
                partialReason = 'unknown_receipt';
              }
            }
          }
        }
      } else if (effectiveImage && !separateMode) {
        pushRecentSticker(this.proactiveRecentStickers, effectiveImage.digest);
        this.proactiveTextNeeded = stickerGapOf(this.ctx.cfg.stickers);
        this.proactiveStickerDay.count++;
        this.stickers.recordUsed(effectiveImage.digest);
      }

      const hasDeliveredImage = separateMode ? separateDelivered : !!effectiveImage;
      if (!hasDeliveredImage && this.proactiveTextNeeded) this.proactiveTextNeeded--;
      sink.recordConfirmed(outgoing, bodyText, sendAt, sendReceipt.id, hasDeliveredImage, Date.now());
      if (separateMode && !separateDelivered) {
        sink.limits.notePartial(partialReason ?? 'sticker_failed', Date.now());
      }
      this.host?.log.info('已主动发送 QQ 消息', { targetKind: resolved.kind, targetId: resolved.id, messageId: sendReceipt.id });
      const receiptNote = sendReceiptText(
        hasDeliveredImage ? effectiveImage : undefined,
        opts.sticker,
        separateMode && !separateDelivered ? `独立表情气泡未送达（${PARTIAL_REASON_LABEL[partialReason ?? 'sticker_failed']}）` : effectiveSkipReason,
        budgeted.trimmed,
        separateDelivered,
      );
      return { text: `已向${targetLabel}发送消息（消息 ID：${sendReceipt.id}）。${receiptNote}` };
    } finally {
      lease.release();
    }
  }

  /** 将已发现的群名/群号、私聊白名单与账号标识零 Token 同步给 bot-mote 管理面（优先已监听群与白名单私聊，上限 512）。 */
  private syncScopesToBot() {
    if(this.chat && !this.chat.has('legacy-tasks') && !this.chat.archives) return;
    const s = this.single;
    if (!s || !s.host.cognition || !this.account || !s.isOnline()) return;
    const scopes: Array<{ scope: string; label: string; externalId?: string; kind: 'group' | 'dm' | 'account' }> = [];
    const seen = new Set<string>();
    const push = (scope: string, label: string, externalId: string, kind: 'group' | 'dm' | 'account') => {
      if (seen.has(scope) || scopes.length >= 512) return;
      seen.add(scope);
      scopes.push({ scope, label, externalId, kind });
    };
    const cfgGroups = Array.isArray(this.ctx.cfg.listenGroups)
      ? this.ctx.cfg.listenGroups
      : this.safeIds(this.ctx.cfg.groupIds);
    // 优先级 1：当前配置的监听群、私聊白名单/活跃私聊与跨群账号总槽，大群号下绝不截断
    for (const gid of cfgGroups) {
      if (!gid) continue;
      push(opaqueId(this.account, gid), this.groupNames.get(gid) ?? gid, gid, 'group');
    }
    const dmCfg = this.safeDmCfg();
    const priorityDmIds = new Set([...this.safeIds(dmCfg.allowUsers), ...s.dms.keys()]);
    for (const pid of priorityDmIds) {
      if (!pid) continue;
      const name = this.friendNames.get(pid);
      push(opaqueId(this.account, `dm:${pid}`), name ? `私聊 · ${name}` : `私聊 · ${pid}`, pid, 'dm');
    }
    push(s.accountScope, '账号跨群合并', this.account, 'account');
    // 优先级 2：账号已发现的其余群名补齐至 512 上限（不再批量倾倒未加白名单的普通好友）
    for (const [gid, gname] of this.groupNames) {
      if (!gid) continue;
      push(opaqueId(this.account, gid), gname || gid, gid, 'group');
    }
    if (!scopes.length) return;
    void s.host.cognition.request({
      brief: JSON.stringify({ v: 2, op: 'sync-scopes', scopes,...s.chat?.proof(),accountScope:s.accountScope }),
    }).catch(() => undefined);
    this.syncDigestsToBot();
  }

  /** 将本地近 14 天阶段摘要零 Token 同步给 bot-mote，供群友卡与伙伴档案的「AI 添加 / AI 核查」检索引用。 */
  private syncDigestsToBot() {
    if(this.single?.legacySegment || (this.chat && !this.chat.archives)) return;
    const s = this.single;
    if (!s || !s.host.cognition || !s.isOnline()) return;
    const digests = this.archive.recentDigestsForSync(20, 120);
    if (!digests.length) return;
    void s.host.cognition.request({
      brief: JSON.stringify({ v: 2, op: 'sync-digests', digests, ...s.chat?.proof(), accountScope: s.accountScope }),
    }).catch(() => undefined);
  }

  private readOneBotToken(): string {
    return this.tokenOverride !== undefined ? this.tokenOverride : this.ctx.secret(QQMOTE_TOKEN);
  }

  private writeOneBotToken(raw: string): void {
    const trimmed = raw.trim();
    if (!trimmed) throw new Error('鉴权密钥不能为空');
    if (/\s/.test(trimmed)) throw new Error('鉴权密钥不能包含空格或换行');
    this.ctx.storeSecret(QQMOTE_TOKEN, trimmed);
    this.tokenOverride = trimmed;
  }

  private clearOneBotToken(): void {
    delete process.env[QQMOTE_TOKEN];
    this.tokenOverride = '';
    if (!this.ctx.botDir) return;
    const envPath = join(this.ctx.botDir, '.env');
    if (!existsSync(envPath)) return;
    const prev = readFileSync(envPath, 'utf8');
    const next = prev.replace(/^[ \t]*CORTICO_QQMOTE_TOKEN\s*=.*(?:\r?\n|$)/gm, '');
    const tmp = `${envPath}.tmp-${process.pid}-${randomUUID()}`;
    try {
      writeFileSync(tmp, next, { mode: 0o600, encoding: 'utf8' });
      renameSync(tmp, envPath);
    } catch (err) {
      rmSync(tmp, { force: true });
      throw err;
    }
  }

  private readVisionKey(): string {
    return this.visionKeyOverride !== undefined ? this.visionKeyOverride : this.ctx.secret(QQMOTE_VISION_KEY);
  }

  private writeVisionKey(raw: string): void {
    const trimmed = raw.trim();
    if (!trimmed) throw new Error('视觉接口密钥不能为空');
    if (/\s/.test(trimmed)) throw new Error('视觉接口密钥不能包含空格或换行');
    this.ctx.storeSecret(QQMOTE_VISION_KEY, trimmed);
    this.visionKeyOverride = trimmed;
  }

  private clearVisionKey(): void {
    delete process.env[QQMOTE_VISION_KEY];
    this.visionKeyOverride = '';
    if (!this.ctx.botDir) return;
    const envPath = join(this.ctx.botDir, '.env');
    if (!existsSync(envPath)) return;
    const prev = readFileSync(envPath, 'utf8');
    const next = prev.replace(/^[ \t]*CORTICO_QQMOTE_VISION_KEY\s*=.*(?:\r?\n|$)/gm, '');
    const tmp = `${envPath}.tmp-${process.pid}-${randomUUID()}`;
    try {
      writeFileSync(tmp, next, { mode: 0o600, encoding: 'utf8' });
      renameSync(tmp, envPath);
    } catch (err) {
      rmSync(tmp, { force: true });
      throw err;
    }
  }

  private enterStandby(host: WorldHost, driver: OneBot, reason: string): void {
    driver.stop();
    if (this.driver === driver) this.driver = undefined;
    this.host = host;
    this.state = 'error';
    this.disconnected = true;
    this.lastErrorHint = reason;
    host.log.warn('QQ Mote 已启用，等待本机 OneBot 就绪', { error: reason });
    this.scheduleStandbyConnect();
  }

  private scheduleStandbyConnect(): void {
    if (this.stopping || this.standbyTimer || !this.ctx.cfg.enabled) return;
    const delayMs = Math.min(this.reconnectMaxMs, Math.max(5_000, this.reconnectBaseMs * (2 ** Math.min(this.reconnectAttempt, 4))));
    this.standbyTimer = setTimeout(() => {
      this.standbyTimer = undefined;
      if (this.stopping || this.state === 'online' || !this.ctx.cfg.enabled) return;
      this.reconnectAttempt++;
      void this.ctx.restart().catch(() => {
        if (!this.stopping && this.state !== 'online') this.scheduleStandbyConnect();
      });
    }, delayMs);
    this.standbyTimer.unref();
  }

  private async discoverFriends(force = false): Promise<Array<{ id: string; name: string; nickname: string; remark: string }> | null> {
    const now = Date.now();
    if (!force && this.cachedFriends && now - this.cachedFriends.at < 60_000) {
      return this.cachedFriends.list;
    }
    try {
      const { url, self } = accountEndpoint(this.ctx.cfg);
      if (this.driver && this.state === 'online') {
        if (self && this.account && self !== this.account) return null;
        const list = await this.driver.friends();
        this.rememberFriendNames(list);
        this.cachedFriends = { at: Date.now(), list };
        return list;
      }
      if (!force || !url) return this.cachedFriends?.list ?? null;
      const probe = new OneBot(() => {}, () => {});
      try {
        const logged = await probe.start(url, this.readOneBotToken());
        if (self && logged !== self) return null;
        const list = await probe.friends();
        this.rememberFriendNames(list);
        this.cachedFriends = { at: Date.now(), list };
        return list;
      } finally {
        probe.stop();
      }
    } catch {
      this.cachedFriends = { at: Date.now(), list: null };
      return null;
    }
  }

  private buildConnectionInfo() {
    const cfg = this.ctx.cfg;
    const online = this.single ? this.single.isOnline() : this.state === 'online';
    const listeningGroups = this.single
      ? ((this.single.groups?.lanes() ?? []) as GroupChannel[]).filter(l => l.listening()).length
      : this.standardHub
        ? this.standardHub.groupLanes().filter(l => l.listening()).length
        : (online ? (this.groups ? this.groups.lanes().filter(l => l.listening()).length : (this.group ? 1 : 0)) : 0);
    return {
      state: this.state,
      enabled: cfg.enabled === true,
      online,
      disconnected: this.disconnected,
      reconnecting: this.reconnecting,
      authMismatch: this.authMismatch,
      reconnectAttempt: this.reconnectAttempt,
      wsUrl: cfg.wsUrl ?? '',
      expectedSelfId: cfg.expectedSelfId ?? '',
      account: this.account,
      hasToken: Boolean(this.readOneBotToken()),
      lastError: this.lastErrorHint || '',
      requested:cfg.chatMode||'',
      delivery:this.single?this.single.chat?'isolated':'legacy':this.standardHub||this.standardMode?'standard':'',
      enhancements:this.single?.chat?['history','receipt','ambient','followup','warm','stickers','archive']
        .filter(k=>k==='archive'?this.single?.chat?.archives:this.single?.chat?.has(k)):[],
      mode: this.single ? 'single-core' as const : (this.standardHub || this.standardMode) ? 'standard' as const : 'offline' as const,
      maxSlots: this.single?.queue.capacity ?? (online ? 1 : 0),
      digestSupported: !this.digestBlocker(),
      listeningGroups,
      dmCount: this.single?.dms.size ?? this.standardHub?.dms.size ?? 0,
    };
  }

  private async testConnection(rawWsUrl: unknown, rawSelfId: unknown, rawToken?: unknown) {
    const rawWs = typeof rawWsUrl === 'string' ? rawWsUrl.trim() : this.ctx.cfg.wsUrl;
    const wsUrl = normalizeLoopbackWsUrl(rawWs);
    const expectedSelfId = typeof rawSelfId === 'string' ? rawSelfId.trim() : this.ctx.cfg.expectedSelfId;
    const { url, self } = accountEndpoint({ ...this.ctx.cfg, wsUrl, expectedSelfId });
    const draftToken = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (draftToken && /\s/.test(draftToken)) {
      return { ok: false, latencyMs: 0, normalizedWsUrl: url, error: '鉴权密钥不能包含空格或换行' };
    }
    const token = draftToken || this.readOneBotToken();
    const startMs = Date.now();
    const probe = new OneBot(() => {}, () => {});
    try {
      const account = await probe.start(url, token);
      if (self && account !== self) {
        return { ok: false, account, normalizedWsUrl: url, latencyMs: Date.now() - startMs, error: `登录账号（${account}）与核对 QQ（${self}）不符` };
      }
      let groupCount: number | null = null;
      let friendCount: number | null = null;
      try {
        const groups = await probe.groups();
        this.rememberGroupNames(groups);
        groupCount = groups.length;
      } catch { /* ignore */ }
      try {
        const friends = await probe.friends();
        this.rememberFriendNames(friends);
        friendCount = friends.length;
      } catch { /* ignore */ }
      return { ok: true, account, normalizedWsUrl: url, groupCount, friendCount, latencyMs: Date.now() - startMs };
    } catch (err) {
      return { ok: false, normalizedWsUrl: url, latencyMs: Date.now() - startMs, error: err instanceof Error ? err.message : '连接失败' };
    } finally {
      probe.stop();
    }
  }

  private async saveConnection(raw: unknown) {
    if (!isRecord(raw)) throw Error('无效的连接配置');
    const wsRaw = typeof raw.wsUrl === 'string' ? raw.wsUrl : this.ctx.cfg.wsUrl;
    const wsUrl = normalizeLoopbackWsUrl(wsRaw);
    const expectedSelfId = typeof raw.expectedSelfId === 'string' ? raw.expectedSelfId.trim() : this.ctx.cfg.expectedSelfId;
    const chatMode = raw.chatMode === undefined ? (this.ctx.cfg.chatMode ?? 'auto') : String(raw.chatMode);
    if (!['', 'auto', 'standard', 'isolated', 'legacy'].includes(chatMode)) {
      throw Error('聊天交付方式无效');
    }
    const { url, self } = accountEndpoint({ ...this.ctx.cfg, wsUrl, expectedSelfId });
    if (raw.clearToken === true) {
      this.clearOneBotToken();
    } else if (typeof raw.token === 'string' && raw.token.trim()) {
      this.writeOneBotToken(raw.token);
    }
    const patch: Partial<QQMoteConfigSection> = {};
    if (url !== this.ctx.cfg.wsUrl) patch.wsUrl = url;
    if (self !== this.ctx.cfg.expectedSelfId) patch.expectedSelfId = self;
    if (chatMode !== (this.ctx.cfg.chatMode ?? '')) patch.chatMode = chatMode as QQMoteConfigSection['chatMode'];
    if (raw.enable === true && !this.ctx.cfg.enabled) patch.enabled = true;
    if (Object.keys(patch).length) this.ctx.persist(patch);
    const willRestart = this.ctx.cfg.enabled === true;
    if (willRestart) {
      if (this.standbyTimer) {
        clearTimeout(this.standbyTimer);
        this.standbyTimer = undefined;
      }
      await this.ctx.restart();
    }
    return {
      ok: true,
      restarted: willRestart,
      normalizedWsUrl: url,
      online: this.single ? this.single.isOnline() : this.state === 'online',
      lastError: this.lastErrorHint || '',
    };
  }

  private buildMonitorChannels(t: typeof zh) {
    if (this.standardHub) return this.standardHub.channels(t);
    const s = this.single;
    if (!s) return [];
    const ambient = this.safeAmbientCfg();
    const ambientSet = new Set(this.safeIds(ambient.groups));
    return [
      ...((s.groups?.lanes() ?? []) as GroupChannel[]).map(l => ({
        id: l.group,
        name: this.groupNames.get(l.group) ?? l.group,
        group: l.group,
        scope: l.scope,
        listening: l.listening(),
        lastWake: s.monitor.latestWake(l.scope),
        ambientOn: ambient.enabled && ambientSet.has(l.group),
        kind: 'group' as const,
      })),
      ...Array.from(s.dms.values(), d => {
        const fname = this.friendNames.get(d.peer);
        return {
          id: d.peer,
          name: fname ? `${fname}` : `${t.dmPrefix} ${d.peer}`,
          group: fname ? `${t.dmPrefix} · ${fname}` : `${t.dmPrefix} ${d.peer}`,
          scope: d.scope,
          listening: d.listening(),
          ambientOn: false,
          kind: 'dm' as const,
        };
      }),
    ];
  }

  private async invokeGroupsRaw(method: string, args: unknown[], t: typeof zh) {
    if (this.state === 'loading') throw Error(t.busy);
    if (this.single?.groups) {
      const data = await this.single.groups.panel(method, args, t);
      if ('groups' in data) this.rememberGroupNames(data.groups);
      if (method === 'save') this.single.monitor.notify();
      return data;
    }
    if (this.standardHub?.groups) {
      const data = await this.standardHub.groups.panel(method, args, t);
      if ('groups' in data) this.rememberGroupNames(data.groups);
      return data;
    }
    if (this.groups) {
      const data = await this.groups.panel(method, args, t);
      if ('groups' in data) this.rememberGroupNames(data.groups);
      return data;
    }
    const data = await inactivePanel(this.ctx, method, args, t, () => this.readOneBotToken());
    if ('groups' in data) this.rememberGroupNames(data.groups);
    if ('discoveredAccount' in data && typeof data.discoveredAccount === 'string' && !this.ctx.cfg.expectedSelfId) {
      try { this.ctx.persist({ expectedSelfId: data.discoveredAccount }); } catch { /* ignore */ }
    }
    return data;
  }

  private safeSharedBotPeersList(): SharedBotPeerRule[] {
    try { return resolveSharedBotPeers(this.ctx.cfg.sharedBotPeers); } catch { return []; }
  }

  private currentArchiveStats() {
    const s = this.single, hub = this.standardHub, account = this.account;
    try {
      return this.archive.stats(Date.now(), id =>
        s && account ? bucket(s, opaqueId(account, id))
        : hub && account ? hub.bucket(opaqueId(account, id))
        : undefined);
    } catch (err) {
      this.host?.log.warn('读取流水账统计失败', { error: err instanceof Error ? err.message : String(err) });
      return { totalMessages: 0, totalDigests: 0, groups: {} };
    }
  }

  private listeningIds() {
    const groups=this.single?.groups??this.standardHub?.groups??this.groups;
    return new Set(groups?.listeningIds()??(this.group&&this.listening()?[this.group]:[]));
  }

  // Local invalidation only. Permissions always come from the negotiated history request.
  async refreshChatAccess() {
    const s=this.single, link=s?.chat, epoch=this.disconnectEpoch;
    if(!s || !link || !s.isOnline() || this.stopping) return;
    await link.refreshAccess(s.primaryScope,()=>this.single===s && s.chat===link &&
      !this.stopping && s.isOnline() && this.disconnectEpoch===epoch);
  }
  private digestBlocker() {
    const s=this.single;
    if(!s||!s.host.cognition||!s.digestSupported)return 'tasks';
    if(s.chat && (!s.chat.has('archive') || !s.chat.has('legacy-keys') || !s.chat.has('history')))return 'capability';
    if(s.chat&&!s.chat.archives)return 'archive';
    return '';
  }

  private buildLimitWindows(t: typeof zh) {
    const now = Date.now();
    const cfg = this.ctx.cfg;
    const globalLimits = safeLimitsConfig(cfg.limits);
    const globalPreset = detectLimitPreset(globalLimits);
    const overrides = safeGroupLimits(cfg.groupLimits);
    const dm = this.safeDmCfg();
    const channels: Array<{
      kind: 'group' | 'dm';
      id: string;
      name: string;
      listening: boolean;
      preset: LimitPresetId;
      overridden: boolean;
      window: SendWindowSnapshot;
    }> = [];
    const seenGroups = new Set<string>();
    const seenDms = new Set<string>();
    const pushGroup = (id: string, name: string, listening: boolean, window: SendWindowSnapshot) => {
      if (!id || seenGroups.has(id)) return;
      seenGroups.add(id);
      const override = overrides[id];
      channels.push({
        kind: 'group',
        id,
        name: name || id,
        listening,
        preset: override ? override.preset : globalPreset,
        overridden: Boolean(override),
        window,
      });
    };
    const pushDm = (id: string, name: string, listening: boolean, window: SendWindowSnapshot) => {
      if (!id || seenDms.has(id)) return;
      seenDms.add(id);
      const label = name && name !== id ? `${t.dmPrefix} · ${name}` : `${t.dmPrefix} · ${id}`;
      channels.push({
        kind: 'dm',
        id,
        name: label,
        listening,
        preset: globalPreset,
        overridden: false,
        window,
      });
    };

    if (this.single) {
      for (const lane of (this.single.groups?.lanes() ?? []) as GroupChannel[]) {
        pushGroup(lane.group, this.groupNames.get(lane.group) ?? lane.group, lane.listening(), lane.sendWindow(now));
      }
      for (const dmLane of this.single.dms.values()) {
        pushDm(dmLane.peer, this.friendNames.get(dmLane.peer) ?? dmLane.peer, dmLane.listening(), dmLane.sendWindow(now));
      }
    } else if (this.standardHub) {
      const live = this.standardHub.limitWindows(now);
      for (const g of live.groups) pushGroup(g.id, g.name, g.listening, g.window);
      for (const d of live.dms) pushDm(d.id, d.name, d.listening, d.window);
    } else {
      const stdLanes = (this.groups?.lanes() ?? (this.group ? [this] : [])) as QQMoteWorld[];
      for (const w of stdLanes) {
        if (!w.group) continue;
        pushGroup(w.group, this.groupNames.get(w.group) ?? w.group, w.listening(), w.limits.sendWindowSnapshot(now));
      }
    }

    const selectedGroups = Array.isArray(cfg.listenGroups)
      ? cfg.listenGroups
      : (cfg.groupIds && cfg.groupIds.trim() ? this.safeIds(cfg.groupIds) : []);
    for (const gid of selectedGroups) {
      if (!seenGroups.has(gid)) {
        pushGroup(gid, this.groupNames.get(gid) ?? gid, false, idleSendWindowSnapshot(effectiveGroupLimits(cfg, gid)));
      }
    }
    if (dm.enabled) {
      for (const pid of this.safeIds(dm.allowUsers)) {
        if (!seenDms.has(pid)) {
          pushDm(pid, this.friendNames.get(pid) ?? pid, false, idleSendWindowSnapshot(effectiveDmLimits(cfg, dm.maxPer10Minutes)));
        }
      }
    }
    return { fetchedAtMs: now, channels };
  }

  private async buildTuningSnapshot(t: typeof zh) {
    const syncFailed=await this.refreshChatAccess().then(()=>false,()=>true);
    const blocker=syncFailed?'sync':this.digestBlocker();
    const cfg = this.ctx.cfg;
    const dm = this.safeDmCfg();
    const proactive = this.safeProactiveCfg();
    const ambient = this.safeAmbientCfg(true);
    const scene = this.safeSceneCfg();
    const archive = this.safeArchiveCfg();
    const digest = this.safeDigestCfg();
    const sharedBotPeers = this.safeSharedBotPeersList();
    const signature = safeSignatureConfig(cfg.signature);
    if (this.groupNames.size === 0 && this.driver && this.state === 'online') {
      try { this.rememberGroupNames(await this.driver.groups()); } catch { /* 离线或拉取失败时保留群号显示 */ }
    }
    const selectedGroups = Array.isArray(cfg.listenGroups)
      ? cfg.listenGroups
      : (cfg.groupIds && cfg.groupIds.trim() ? this.safeIds(cfg.groupIds) : []);
    const dmWhitelistIds = this.safeIds(dm.allowUsers);
    if (dmWhitelistIds.length > 0) {
      await this.ensureProactiveCatalog(false, true, [], dmWhitelistIds);
    }
    const listening=this.listeningIds();
    const stickers = safeStickerConfig(cfg.stickers);
    const ambientIds = this.safeIds(ambient.groups);
    const digestIds = this.safeIds(digest.groups);
    const stealIds = this.safeIds(stickers.steal.groups);
    const allIds = [...new Set([...selectedGroups, ...ambientIds, ...digestIds, ...stealIds])];
    return {
      t,
      timezone: this.ctx.timezone,
      enabled: cfg.enabled === true,
      online: this.single ? this.single.isOnline() : this.state === 'online',
      mode: this.single ? 'single-core' as const : (this.standardHub || this.standardMode) ? 'standard' as const : 'offline' as const,
      digestSupported: !blocker,
      digestBlocker:blocker,
      ambientSupported:!!this.single&&(!this.single.chat||this.single.chat.has('ambient')),
      digestingGroup: this.digestInFlightGroup,
      archiveStats: this.currentArchiveStats(),
      limitWindows: this.buildLimitWindows(t),
      proactiveWhitelist: {
        dmListening: dm.enabled,
        groups: selectedGroups.map(id => ({
          id,
          name: this.groupNames.get(id) ?? id,
          listening: listening.has(id),
        })),
        friends: dmWhitelistIds.map(id => {
          const meta = this.friendMeta.get(id);
          const remark = meta?.remark ?? '';
          const nickname = meta?.nickname ?? '';
          const name = this.friendNames.get(id) || remark || nickname || id;
          return { id, name, nickname, remark };
        }),
      },
      cfg: {
        wakeWords: cfg.wakeWords ?? '',
        wakeOnReply: cfg.wakeOnReply === true,
        ignoreUsers: cfg.ignoreUsers ?? '',
        sharedBotPeers,
        backfill: cfg.backfill !== false,
        sharedAccount: {
          enabled: cfg.sharedAccount?.enabled === true,
          label: cfg.sharedAccount?.label ?? '号主',
          wakeOnOwner: cfg.sharedAccount?.wakeOnOwner === true,
        },
        media: { enabled: cfg.media?.enabled === true },
        stickers,
        hasVisionKey: Boolean(this.readVisionKey()),
        limits: safeLimitsConfig(cfg.limits),
        groupLimits: { ...safeGroupLimits(cfg.groupLimits) },
        scene,
        split: safeSplitConfig(cfg.split, cfg.scene),
        dm: {
          enabled: dm.enabled,
          allowUsers: typeof dm.allowUsers === 'string' ? dm.allowUsers : this.safeIds(dm.allowUsers).join(', '),
          maxPer10Minutes: dm.maxPer10Minutes,
        },
        proactive,
        ambient,
        archive,
        digest,
        signature,
        poke: safePokeConfig(cfg.poke),
        welcome: safeWelcomeConfig(cfg.welcome),
      },
      groups: allIds.map(id => ({
        id,
        name: this.groupNames.get(id) ?? id,
        listening: listening.has(id),
      })),
    };
  }

  /** 测试专用暂停钩子（演练 3：暂停在发送前核验群管静默打断）。 */
  setBeforePlatformSendHook(hook?: (unit: MediaUnitInput) => Promise<void> | void): void {
    this.beforePlatformSendHook = hook;
  }

  private buildTransportConfig() {
    return {
      mode: this.ctx.cfg.mediaTransport?.mode ?? 'base64_ws' as const,
      sharedUploadDir: this.ctx.cfg.mediaTransport?.sharedUploadDir,
      remoteUploadPrefix: this.ctx.cfg.mediaTransport?.remoteUploadPrefix,
      nativeAudio: this.ctx.cfg.mediaTransport?.nativeAudio,
      nativeVideo: this.ctx.cfg.mediaTransport?.nativeVideo,
      allowDowngradeToFile: this.ctx.cfg.mediaTransport?.allowDowngradeToFile,
      isRemoteEndpoint: this.ctx.cfg.mediaTransport?.isRemoteEndpoint,
    };
  }

  /** 按协商能力暴露给 Bot 端的延迟交付、实时身份验证、公共目录与传输能力桥（§5, §10.3, R01, R04, R05）。 */
  getChatDeliveryBridge() {
    const chat = this.single?.chat ?? this.chat;
    if (!chat) return undefined;
    const world = this;
    const hashActor = (realId: string) => createHash('sha256').update(`qqmote-actor/v1:${realId}`).digest('hex').slice(0, 32);
    const hashRoom = (kind: 'group' | 'dm', realId: string) => createHash('sha256').update(`qqmote-room/v1:${kind}:${realId}`).digest('hex').slice(0, 32);
    return {
      worldId: this.id,
      getChannelCapabilities: () => {
        const activeChat = world.single?.chat ?? world.chat;
        const negotiated = activeChat?.negotiatedCapabilities ?? [];
        const isLegacy = Boolean(world.branch || world.groupHost);
        const caps = detectTransportCapabilities(world.buildTransportConfig(), Boolean(activeChat) && !isLegacy, negotiated);
        if (isLegacy) {
          caps.mode = 'legacy' as typeof caps.mode;
          caps.missingReasons['deferred-delivery'] = '旧多 Core branch/groupHost 模式不支持 1.1 异步交付能力';
        }
        return caps;
      },
      verifyTurnOrigin: (input: { session: string; turn: string }) => {
        const s = world.single;
        const activeChat = s?.chat;
        if (!s || !activeChat || !world.account || input.session !== activeChat.proof().session) {
          return { ok: false, error: 'session_mismatch' };
        }
        const origin = s.turnOrigins.get(input.turn);
        if (!origin || origin.account !== world.account || origin.recalled) {
          return { ok: false, error: 'turn_origin_missing' };
        }
        const actorHash = hashActor(origin.realActorId);
        const roomHash = hashRoom(origin.conversationKind, origin.realConversationId);
        const identityEpoch = world.deliveryBindings?.getIdentityEpoch(world.account, origin.conversationKind === 'group' ? origin.realConversationId : undefined) ?? 1;
        return {
          ok: true,
          platform: 'qq',
          namespace: 'onebot.qq.opaque.v1',
          accountOpaque: s.accountScope,
          conversationKind: origin.conversationKind,
          opaqueConversationId: origin.opaqueConversationId,
          opaqueActorId: origin.opaqueActorId,
          opaqueTriggerId: origin.opaqueTriggerId,
          platformActorKey: actorHash,
          platformRoomKey: roomHash,
          identityEpoch,
          isRoomAdmin: origin.isRoomAdmin,
          ...(origin.triggerText ? { triggerText: origin.triggerText } : {}),
          checkAccess: (lists: { allowGroups?: string[]; denyGroups?: string[]; allowUsers?: string[]; denyUsers?: string[] }) => {
            if (origin.conversationKind === 'group') {
              if (lists.denyGroups?.includes(origin.realConversationId) || lists.denyGroups?.includes(origin.opaqueConversationId)) {
                return { allowed: false, reason: '当前群未开放此能力' };
              }
              if (lists.allowGroups?.length && !lists.allowGroups.includes(origin.realConversationId) && !lists.allowGroups.includes(origin.opaqueConversationId)) {
                return { allowed: false, reason: '当前群不在允许名单内' };
              }
            }
            if (lists.denyUsers?.includes(origin.realActorId) || lists.denyUsers?.includes(origin.opaqueActorId) || lists.denyUsers?.includes(actorHash)) {
              return { allowed: false, reason: '该账号已被限制使用此能力' };
            }
            if (lists.allowUsers?.length && !lists.allowUsers.includes(origin.realActorId) && !lists.allowUsers.includes(origin.opaqueActorId) && !lists.allowUsers.includes(actorHash)) {
              return { allowed: false, reason: '当前账号不在允许使用名单内' };
            }
            return { allowed: true };
          },
        };
      },
      inspectTurnImageSlots: (input: { session: string; turn: string }) => {
        const s = world.single;
        const activeChat = s?.chat;
        if (!s || !activeChat || !world.account || input.session !== activeChat.proof().session) {
          return { status: 'quote_unavailable' as const, totalSlots: 0, reason: '当前会话凭据已失效，请重新发送。' };
        }
        if (!world.ctx.cfg.media.enabled) {
          return { status: 'no_source' as const, totalSlots: 0, reason: '当前未开启媒体读取。' };
        }
        const origin = s.turnOrigins.get(input.turn);
        if (!origin || origin.account !== world.account || origin.recalled) {
          return { status: 'quote_unavailable' as const, totalSlots: 0, reason: '当前消息已撤回或现场已失效，请重新发送。' };
        }
        const state = origin.imageSlotState;
        if (!state) {
          return { status: 'ambient_disallowed' as const, totalSlots: 0, reason: '当前回合不支持读取参考图编号。' };
        }
        if (state.sourceRecalled) {
          return { status: 'quote_unavailable' as const, totalSlots: 0, reason: '引用的原图消息已撤回，请重新发送。' };
        }
        if (state.resolved.status !== 'ready') {
          return { status: state.resolved.status, totalSlots: state.resolved.totalSlots, reason: state.resolved.reason };
        }
        return {
          status: 'ready' as const,
          sourceKind: state.resolved.sourceKind,
          totalSlots: state.resolved.totalSlots,
        };
      },
      readTurnImageSlot: async (input: { session: string; turn: string; slot: number; signal?: AbortSignal }) => {
        const s = world.single;
        const activeChat = s?.chat;
        if (!s || !activeChat || !world.account || input.session !== activeChat.proof().session) {
          return { ok: false as const, errorCode: 'turn_invalid' as const, reason: '当前会话凭据已失效，请重新发送。' };
        }
        if (!world.ctx.cfg.media.enabled) {
          return { ok: false as const, errorCode: 'turn_invalid' as const, reason: '当前未开启媒体读取。' };
        }
        const origin = s.turnOrigins.get(input.turn);
        if (!origin || origin.account !== world.account || origin.recalled) {
          return { ok: false as const, errorCode: 'turn_invalid' as const, reason: '当前消息已撤回或现场已失效，请重新发送。' };
        }
        const state = origin.imageSlotState;
        if (!state || state.sourceRecalled) {
          return { ok: false as const, errorCode: 'quote_unavailable' as const, reason: '引用的原图消息已撤回或不可读，请重新发送。' };
        }
        if (state.resolved.status !== 'ready') {
          return { ok: false as const, errorCode: state.resolved.status, reason: state.resolved.reason };
        }
        if (!Number.isInteger(input.slot) || input.slot < 1 || input.slot > state.resolved.totalSlots) {
          return {
            ok: false as const,
            errorCode: 'slot_out_of_range' as const,
            reason: `当前消息只有 ${state.resolved.totalSlots} 张普通图片，找不到图${input.slot}。`,
          };
        }
        const entry = state.resolved.slots.find(x => x.slot === input.slot);
        if (!entry) {
          return {
            ok: false as const,
            errorCode: 'slot_missing_or_failed' as const,
            reason: `图${input.slot}没读到，请把需要的图片放在同一条消息里重发。`,
          };
        }
        const combinedSignal = input.signal ? combineSignals(state.signal, input.signal) : state.signal;
        const readRes = await readFullImageForSlot({
          url: entry.url,
          capturedRawByUrl: state.capturedRawByUrl,
          budget: state.budget,
          signal: combinedSignal,
          request: s.mediaFetcher,
        });
        if (!readRes.ok) {
          return {
            ok: false as const,
            errorCode: readRes.errorCode,
            reason: readRes.errorCode === 'slot_missing_or_failed'
              ? `图${input.slot}没读到，请把需要的图片放在同一条消息里重发。`
              : readRes.reason,
          };
        }
        return {
          ok: true as const,
          slot: input.slot,
          bytes: readRes.bytes,
          mime: readRes.mime,
          width: readRes.width,
          height: readRes.height,
        };
      },
      registerDeliveryBinding: async (input: {
        session: string;
        turn?: string;
        conversationKind: 'group' | 'dm';
        conversationId: string;
        opaqueConversationId?: string;
        opaqueActorId?: string;
        opaqueTriggerId?: string;
        requesterUserId: string;
        triggerMsgId: string;
        triggerVersion: number;
        taskId: string;
        requiresAttachment: boolean;
        isAutonomous?: boolean;
        ttlMs: number;
      }) => {
        const s = world.single;
        const activeChat = s?.chat;
        const store = world.deliveryBindings;
        if (!s || !activeChat || !store || !world.account) {
          return { ok: false, errorCode: 'binding_failed' as const, error: '渠道交付归属存储不可用' };
        }
        if (input.session !== activeChat.proof().session) {
          return { ok: false, errorCode: 'identity_mismatch' as const, error: '会话凭据已失效，拒绝登记延迟归属' };
        }
        // R01: 严格从存活受信现场（或同会话未撤回的 messageOrigins 确认单）还原真实平台号；严禁 Bot 自由指定收件人或直接传入匿名摘要
        const opaqueConv = input.opaqueConversationId ?? input.conversationId;
        const liveOrigin = input.turn ? s.turnOrigins.get(input.turn) : undefined;
        const msgKey = input.opaqueTriggerId ? `${opaqueConv}:${input.opaqueTriggerId}` : '';
        const histOrigin = msgKey ? s.messageOrigins.get(msgKey) : undefined;
        let verifiedOrigin: LiveTurnOrigin | undefined;
        if (liveOrigin && liveOrigin.account === world.account && liveOrigin.conversationKind === input.conversationKind && liveOrigin.opaqueConversationId === opaqueConv) {
          if (!input.opaqueTriggerId || input.opaqueTriggerId === liveOrigin.opaqueTriggerId) {
            verifiedOrigin = liveOrigin;
          } else if (histOrigin && histOrigin.account === world.account && histOrigin.realConversationId === liveOrigin.realConversationId && histOrigin.realActorId === liveOrigin.realActorId) {
            verifiedOrigin = histOrigin;
          }
        }
        if (!verifiedOrigin || verifiedOrigin.recalled) {
          return {
            ok: false,
            errorCode: (verifiedOrigin?.recalled ? 'trigger_recalled' : 'identity_mismatch') as 'trigger_recalled' | 'identity_mismatch',
            error: verifiedOrigin?.recalled ? '原委托消息已撤回，拒绝受理' : '未匹配到有效的实时受信现场映射，拒绝登记交付归属',
          };
        }
        if (!/^[1-9]\d*$/.test(verifiedOrigin.realConversationId)) {
          return { ok: false, errorCode: 'identity_mismatch' as const, error: '真实目标平台号无效，已拒绝受理' };
        }
        const realTargetId = verifiedOrigin.realConversationId;
        const realSenderId = verifiedOrigin.realActorId;
        const realTriggerMsgId = verifiedOrigin.realTriggerMsgId;
        const caps = detectTransportCapabilities(world.buildTransportConfig(), true, activeChat.negotiatedCapabilities);
        const bnd = store.registerBinding({
          account: world.account,
          conversationKind: input.conversationKind,
          conversationId: realTargetId,
          opaqueConvId: verifiedOrigin.opaqueConversationId,
          opaqueActorId: verifiedOrigin.opaqueActorId,
          opaqueTriggerId: verifiedOrigin.opaqueTriggerId,
          requesterUserId: realSenderId,
          triggerMsgId: realTriggerMsgId,
          triggerVersion: input.triggerVersion,
          taskId: input.taskId,
          requiresAttachment: input.requiresAttachment,
          ttlMs: input.ttlMs,
        });
        return {
          ok: true,
          bindingId: bnd.bindingId,
          identityEpoch: bnd.identityEpoch,
          policyEpoch: 1,
          transportCaps: caps,
        };
      },
      revokeDeliveryBinding: async (bindingId: string, reason: string) => {
        world.deliveryBindings?.revokeBinding(bindingId, reason);
      },
      setDeliveryUnitProgressListener: (cb?: typeof world.deliveryUnitProgressListener) => {
        world.setDeliveryUnitProgressListener(cb);
      },
      notifyDeliveryReady: async (input: { session: string; bindingIds: string[]; urgent?: boolean; askConfirmationOnly?: boolean; skipTextMessageId?: string }) => {
        const s = world.single;
        const activeChat = s?.chat;
        const store = world.deliveryBindings;
        if (!s || !s.isOnline() || !activeChat || !store || !world.account) {
          return { ok: false, transient: 'channel_offline' as const, retryAtMs: Date.now() + 1_500, error: 'channel_offline' };
        }
        if (input.session !== activeChat.proof().session) return { ok: false, error: 'session_mismatch' };
        const rejectedBindings: Array<{ bindingId: string; reason: string }> = [];
        const validBindings: Array<NonNullable<ReturnType<DeliveryBindingsStore['getBinding']>>> = [];
        const nowCheck = Date.now();
        for (const id of input.bindingIds) {
          const b = store.getBinding(id);
          if (!b || b.revoked || b.account !== world.account) {
            rejectedBindings.push({ bindingId: id, reason: b?.revokeReason ?? 'binding_revoked' });
            continue;
          }
          const curEpoch = store.getIdentityEpoch(world.account, b.conversationKind === 'group' ? b.conversationId : undefined);
          if (b.identityEpoch !== curEpoch) {
            rejectedBindings.push({ bindingId: id, reason: 'identity_epoch_changed' });
            continue;
          }
          if (b.expiresAtMs <= nowCheck) {
            rejectedBindings.push({ bindingId: id, reason: 'binding_expired' });
            continue;
          }
          validBindings.push(b);
        }
        if (!validBindings.length) {
          return { ok: false, error: 'binding_revoked_or_missing', rejectedBindings };
        }
        const runFlush = async (ids: string[]) => {
          const nowMs = Date.now();
          const list: Array<NonNullable<ReturnType<DeliveryBindingsStore['getBinding']>>> = [];
          const flushRejected: Array<{ bindingId: string; reason: string }> = [...rejectedBindings];
          for (const id of ids) {
            const b = store.getBinding(id);
            if (!b || b.revoked || b.account !== world.account) {
              if (!flushRejected.some(x => x.bindingId === id)) flushRejected.push({ bindingId: id, reason: b?.revokeReason ?? 'binding_revoked' });
              continue;
            }
            const curEpoch = store.getIdentityEpoch(world.account!, b.conversationKind === 'group' ? b.conversationId : undefined);
            if (b.identityEpoch !== curEpoch) {
              flushRejected.push({ bindingId: id, reason: 'identity_epoch_changed' });
              continue;
            }
            if (b.expiresAtMs <= nowMs) {
              flushRejected.push({ bindingId: id, reason: 'binding_expired' });
              continue;
            }
            list.push(b);
          }
          if (!list.length) return { ok: false, error: 'binding_revoked', rejectedBindings: flushRejected };
          const b0 = list[0];
          if (!/^[1-9]\d*$/.test(b0.conversationId)) {
            return { ok: false, error: 'invalid_real_target', rejectedBindings: flushRejected };
          }
          if (!s.isOnline()) {
            return { ok: false, transient: 'channel_offline' as const, retryAtMs: nowMs + 1_500, error: 'channel_offline', rejectedBindings: flushRejected };
          }
          // R05 & R10: 交付发送从对应通道 ChatLimits 预占 deliveryReserve 预留预算
          const deliveryLane = b0.conversationKind === 'group'
            ? (s.groups?.lanes() as GroupChannel[] | undefined)?.find(l => l.group === b0.conversationId)
            : s.dms.get(b0.conversationId);
          const effectiveLimits = (deliveryLane as { limits?: ChatLimits; getLimits?: () => ChatLimits } | undefined)?.getLimits?.()
            ?? (deliveryLane as { limits?: ChatLimits } | undefined)?.limits;
          const deliveryReserve = world.ctx.cfg.policy?.deliveryReserve ?? 1;
          // 先保留首条发送名额。窗口已满时不唤醒模型，也不消耗交付重试次数。
          const reservation = effectiveLimits
            ? effectiveLimits.reserveSend(1, nowMs, { priority: 'delivery', deliveryReserve })
            : { ok: true as const, lease: { beginAttempt: () => ({ ok: true as const }), release: () => {} } };
          if (!reservation.ok) {
            const window = effectiveLimits!.sendWindowSnapshot(nowMs);
            const waitMs = reservation.reason === 'send' && window.reserved === 0
              ? window.nextRecoverMs ?? 5_000 : 5_000;
            return {
              ok: false, transient: 'rate_limited' as const, retryAtMs: nowMs + Math.max(250, waitMs),
              error: reservation.reason, rejectedBindings: flushRejected,
            };
          }
          const askConfirmOnly = input.askConfirmationOnly !== undefined
            ? input.askConfirmationOnly
            : (nowMs - b0.createdAtMs >= 24 * 60 * 60_000);
          const skipTextMessageId = !askConfirmOnly && typeof input.skipTextMessageId === 'string' && input.skipTextMessageId.trim()
            ? input.skipTextMessageId.trim()
            : undefined;
          const deliveryTurn = `dlv_${randomUUID()}`;
          const grantId = `grt_${randomUUID()}`;
          const textUnitId = askConfirmOnly ? `text_ask_${grantId}` : `text_dlv_${grantId}`;
          const deliveryIds = list.map(b => b.taskId.startsWith('pending_') ? b.bindingId : b.taskId);
          const opaqueConvId = b0.opaqueConvId || (b0.conversationKind === 'group' ? opaqueId(world.account!, b0.conversationId) : opaqueId(world.account!, `dm:${b0.conversationId}`));
          let sendUsed = false;
          // R04 / R5 / S1: 注册单次固定目标交付路由；当 skipTextMessageId 存在时仅续发未尝试附件，绝不重复发送正文
          s.routes.set(deliveryTurn, async (provided, text, cancel, _sticker, _stickerFolder, attachRefs) => {
            if (sendUsed || cancel?.aborted || provided !== deliveryTurn) return failed('交付路由已使用或失效');
            sendUsed = true;
            const verifyDeliveryTargetLive = (): { ok: true; replyTo?: string } | { ok: false; reason: string } => {
              if (cancel?.aborted) return { ok: false, reason: '已取消' };
              if (!s.isOnline()) return { ok: false, reason: '渠道已离线' };
              if (!world.account || world.account !== b0.account) return { ok: false, reason: '登录账号已变更' };
              const latest = store.getBinding(b0.bindingId);
              if (!latest || latest.revoked) return { ok: false, reason: latest?.revokeReason || '绑定已撤销' };
              const nowLive = Date.now();
              if (latest.expiresAtMs <= nowLive) return { ok: false, reason: '绑定已过期' };
              const ep = store.getIdentityEpoch(world.account, b0.conversationKind === 'group' ? b0.conversationId : undefined);
              if (latest.identityEpoch !== ep) return { ok: false, reason: '身份代次已变更' };
              return { ok: true, replyTo: latest.triggerRecalled ? undefined : latest.triggerMsgId };
            };
            const preTextCheck = verifyDeliveryTargetLive();
            if (!preTextCheck.ok) return failed(`未发送：${preTextCheck.reason}`);
            const cleanText = text.trim();
            if (skipTextMessageId) {
              if (!attachRefs?.length) return failed('没有待续发的附件');
            } else if (!cleanText) {
              return failed('交付文案为空');
            }
            const acquireUnitSlot = (): { ok: true } | { ok: false; reason: string } => {
              const nowSlot = Date.now();
              const s1 = reservation.lease.beginAttempt(nowSlot);
              if (s1.ok) return { ok: true };
              if (!effectiveLimits) return { ok: true };
              const extra = effectiveLimits.reserveSend(1, nowSlot, { priority: 'delivery', deliveryReserve });
              if (!extra.ok) return { ok: false, reason: extra.reason };
              try {
                const s2 = extra.lease.beginAttempt(nowSlot);
                return s2.ok ? { ok: true } : { ok: false, reason: s2.reason };
              } finally {
                extra.lease.release();
              }
            };
            const unitsOut: UnitDeliveryResult[] = [];
            {
              const finalTextCheck = verifyDeliveryTargetLive();
              if (!finalTextCheck.ok) return failed(`未发送：${finalTextCheck.reason}`);
              const replyTo = finalTextCheck.replyTo;
              let sentMsgId: string | undefined = skipTextMessageId;
              let textConfirmed = Boolean(skipTextMessageId);
              if (!skipTextMessageId) {
                const stepText = reservation.lease.beginAttempt(Date.now());
                if (!stepText.ok) return failed('发送预算已耗尽');
                world.deliveryUnitProgressListener?.({
                  grantId,
                  phase: 'attempting',
                  unit: { unitId: textUnitId, kind: 'text', status: 'sending', attempts: 1 },
                });
                const textSendAt = Date.now();
                deliveryLane?.markDeliveryTextPending?.(cleanText, textSendAt);
                const txtReceipt = b0.conversationKind === 'group'
                  ? await s.driver.send(b0.conversationId, replyTo, cleanText, cancel)
                  : await s.driver.sendPrivate(b0.conversationId, cleanText, cancel);
                const txtStatus = txtReceipt.kind === 'confirmed' ? 'accepted' : (txtReceipt.kind === 'unknown' ? 'unknown' : 'rejected');
                const txtUnit = {
                  unitId: textUnitId,
                  kind: 'text' as const,
                  status: txtStatus as 'accepted' | 'unknown' | 'rejected',
                  attempts: 1,
                  ...(txtReceipt.kind === 'confirmed' ? { messageId: txtReceipt.id } : {}),
                  ...(txtReceipt.kind !== 'confirmed' ? { error: txtReceipt.kind } : {}),
                };
                unitsOut.push({ ...txtUnit, kind: 'image' }); // kept UnitDeliveryResult compatible
                unitsOut[0] = txtUnit as unknown as UnitDeliveryResult;
                world.deliveryUnitProgressListener?.({ grantId, phase: 'settled', unit: txtUnit });
                if (txtReceipt.kind === 'confirmed') {
                  deliveryLane?.recordDeliveryTextConfirmed?.(cleanText, textSendAt, txtReceipt.id, Date.now());
                }
                sentMsgId = txtReceipt.kind === 'confirmed' ? txtReceipt.id : undefined;
                textConfirmed = txtReceipt.kind === 'confirmed';
              }
              if (!askConfirmOnly && attachRefs?.length && textConfirmed) {
                const mediaUnits: MediaUnitInput[] = [];
                for (let i = 0; i < attachRefs.length; i++) {
                  const ref = attachRefs[i];
                  const art = await activeChat.resolveArtifact(activeChat.proof().session, b0.conversationKind, opaqueConvId, ref, grantId);
                  if (art.ok) {
                    mediaUnits.push({ unitId: `u_${i + 1}`, artifactId: art.artifactId, kind: art.mediaKind, name: art.name, mime: art.mime, bytes: art.bytes, ...(art.preserveCustomMetadata ? { preserveCustomMetadata: true } : {}) });
                  } else {
                    unitsOut.push({ unitId: `u_${i + 1}`, kind: 'file', status: 'rejected', attempts: 0, error: art.error });
                  }
                }
                if (mediaUnits.length) {
                  const sendRes = await sendMediaUnits({
                    driver: s.driver,
                    transport: world.buildTransportConfig(),
                    targetKind: b0.conversationKind,
                    targetId: b0.conversationId,
                    units: mediaUnits,
                    replyTo: sentMsgId ?? replyTo,
                    signal: cancel,
                    checkBeforeSend: () => {
                      const chk = verifyDeliveryTargetLive();
                      return chk.ok ? { ok: true, replyTo: sentMsgId ?? chk.replyTo } : { ok: false, reason: chk.reason };
                    },
                    acquireSendSlot: acquireUnitSlot,
                    onUnitAttempting: (u) => {
                      world.deliveryUnitProgressListener?.({
                        grantId,
                        phase: 'attempting',
                        unit: { unitId: u.unitId, artifactId: u.artifactId, kind: u.kind, status: 'sending', attempts: u.attempts },
                      });
                    },
                    onUnitSettled: (u) => {
                      if (u.status === 'accepted' && u.messageId) {
                        deliveryLane?.recordDeliveryMediaConfirmed?.(u.messageId, u.kind, Date.now());
                      }
                      world.deliveryUnitProgressListener?.({
                        grantId,
                        phase: 'settled',
                        unit: { unitId: u.unitId, artifactId: u.artifactId, kind: u.kind, status: u.status, attempts: u.attempts, ...(u.messageId ? { messageId: u.messageId } : {}), ...(u.error ? { error: u.error } : {}) },
                      });
                    },
                    beforePlatformSendHook: world.beforePlatformSendHook,
                  });
                  for (const u of sendRes.results) {
                    unitsOut.push(u);
                  }
                }
              }
              const okCount = unitsOut.filter(u => u.status === 'accepted').length;
              const hasUnknown = unitsOut.some(u => u.status === 'unknown');
              const overall = unitsOut.length > 0 && okCount === unitsOut.length ? 'accepted' : okCount > 0 ? 'partial' : hasUnknown ? 'unknown' : 'rejected';
              return {
                delivery: overall,
                ...(overall === 'rejected' ? { failed: true as const } : {}),
                ...(sentMsgId ? { messageId: sentMsgId } : {}),
                items: unitsOut,
                text: overall,
              };
            }
          });
          s.skips.set(deliveryTurn, (provided, reason) => {
            if (sendUsed || provided !== deliveryTurn) return failed('交付路由已失效');
            sendUsed = true;
            return { text: reason ? `已跳过交付：${reason}` : '已跳过交付' };
          });
          try {
            const turnRes = await activeChat.requestDeliveryTurn({
              deliveryIds,
              grantId,
              turn: deliveryTurn,
              conversation: { kind: b0.conversationKind, id: opaqueConvId, thread: null },
              identityEpoch: b0.identityEpoch,
              askConfirmationOnly: askConfirmOnly,
              ...(skipTextMessageId ? { skipTextMessageId } : {}),
            });
            if (!turnRes.ok) {
              return { ok: false, error: turnRes.error, rejectedBindings: flushRejected };
            }
            return {
              ok: turnRes.delivery === 'accepted' || turnRes.delivery === 'partial' || turnRes.delivery === 'skipped',
              error: turnRes.delivery === 'accepted' || turnRes.delivery === 'partial' ? undefined : turnRes.delivery,
              rejectedBindings: flushRejected,
            };
          } finally {
            reservation.lease.release();
            s.routes.delete(deliveryTurn);
            s.skips.delete(deliveryTurn);
          }
        };
        // L1：按单即时回传，不再引入 5 秒跨单拼批延迟
        return runFlush(validBindings.map(b => b.bindingId));
      },
    };
  }

  webUi(language: Language = 'zh'): WorldWebUiDecl {
    const t = this.i18n.resolve(language);
    const lamp: WorldLamp = this.disconnected
      ? { label: t.label, state: 'error', hint: this.authMismatch ? t.authMismatch : t.reconnecting }
      : { label: t.label, state: this.paused ? 'error' : this.state };
    if (!this.disconnected && this.state === 'error') lamp.hint = this.lastErrorHint || t.disconnected;
    else if (!this.disconnected && this.paused) lamp.hint = t.paused;

    const single = this.single;
    const hub = this.standardHub;
    const managed = !!this.groupHost || !!single || !!hub;
    const panels = !this.branch
      ? [
        { id: 'channels', title: t.channelsPanel },
        { id: 'stickers', title: t.stickersPanel },
        { id: 'tuning', title: t.tuningPanel },
      ]
      : undefined;

    const stdLanes = () => (this.groups?.lanes() ?? [this]) as QQMoteWorld[];
    const archives = this.groupHost?.archives;

    return {
      label: t.label,
      lamps: [lamp],
      config: [
        qqmoteConfigGroup(t, managed),
        limitsConfigGroup(t),
        splitConfigGroup(t),
        dmConfigGroup(t),
        proactiveConfigGroup(t),
        ambientConfigGroup(t),
        archiveConfigGroup(t),
        signatureConfigGroup(t),
        noticesConfigGroup(t),
      ],
      ...(panels ? {
        panels,
        invoke: async (panel: string, method: string, args: unknown[]) => {
          if (panel === 'channels') {
            if (method === 'overview') {
              const [groupsPage, friends] = await Promise.all([
                this.invokeGroupsRaw('list', [], t),
                this.discoverFriends(),
              ]);
              const dm = this.safeDmCfg();
              const ambient = this.safeAmbientCfg();
              return {
                t,
                hasMonitor: !!this.single,
                online: this.single ? this.single.isOnline() : this.state === 'online',
                enabled: this.ctx.cfg.enabled === true,
                connection: this.buildConnectionInfo(),
                groupsPage,
                channels: (this.single || this.standardHub) ? this.buildMonitorChannels(t) : [],
                stats: this.single ? this.singleStats() : this.standardHub ? this.standardHub.stats() : this.singleStats(),
                dm: {
                  enabled: dm.enabled,
                  allowUsers: this.safeIds(dm.allowUsers),
                  maxPer10Minutes: dm.maxPer10Minutes,
                  friends,
                },
                ambient: { enabled: ambient.enabled, groups: this.safeIds(ambient.groups) },
              };
            }
            if (method === 'friends') {
              return { friends: await this.discoverFriends(true) };
            }
            if (method === 'testConnection') {
              return this.testConnection(args[0], args[1], args[2]);
            }
            if (method === 'saveConnection') {
              return this.saveConnection(args[0]);
            }
            if (method === 'reconnect') {
              if (!this.ctx.cfg.enabled) return { restarted: false };
              await this.ctx.restart();
              return { restarted: true };
            }
            if (method === 'saveGroups') {
              if (this.state === 'online' && Array.isArray(args[1]) && args[1].length > 0) {
                if (this.single && !this.single.groups) {
                  let ids: string[];
                  try { ids = groupList(args[1]); } catch { throw Error(t.badId); }
                  const patch: Partial<QQMoteConfigSection> = { groupIds: ids[0], listenGroups: ids };
                  if (!this.ctx.cfg.expectedSelfId && this.account) patch.expectedSelfId = this.account;
                  this.ctx.persist(patch);
                  const s = this.single;
                  const make = (id: string) => new GroupChannel(s, id);
                  const main = make(ids[0]);
                  await main.start();
                  s.groups = new Groups(this.ctx, {
                    available: () => s.isOnline(),
                    open: async (_scope, lane) => { await lane.start(s.host); return () => lane.stop(); },
                  }, main, ids[0], this.account, s.driver, make);
                  await s.groups.update(ids, false);
                  this.syncScopesToBot();
                  const groupsPage = await s.groups.panel('list', [], t);
                  if ('groups' in groupsPage) this.rememberGroupNames(groupsPage.groups);
                  s.monitor.notify();
                  return {
                    groupsPage,
                    channels: this.buildMonitorChannels(t),
                    stats: this.singleStats(),
                  };
                }
                if (this.standardHub && !this.standardHub.groups) {
                  let ids: string[];
                  try { ids = groupList(args[1]); } catch { throw Error(t.badId); }
                  const patch: Partial<QQMoteConfigSection> = { groupIds: ids[0], listenGroups: ids };
                  if (!this.ctx.cfg.expectedSelfId && this.account) patch.expectedSelfId = this.account;
                  this.ctx.persist(patch);
                  await this.standardHub.initGroups(ids[0], ids);
                  const groupsPage = await this.standardHub.groups!.panel('list', [], t);
                  if ('groups' in groupsPage) this.rememberGroupNames(groupsPage.groups);
                  return {
                    groupsPage,
                    channels: this.buildMonitorChannels(t),
                    stats: this.standardHub.stats(),
                  };
                }
              }
              const groupsPage = await this.invokeGroupsRaw('save', args, t);
              return {
                groupsPage,
                channels: (this.single || this.standardHub) ? this.buildMonitorChannels(t) : [],
                stats: this.single ? this.singleStats() : this.standardHub ? this.standardHub.stats() : this.singleStats(),
              };
            }
            if (method === 'feed') {
              const s = this.single;
              if (!s) throw Error(t.busy);
              const [scope = '', rawBefore, mode = ''] = args;
              const before = rawBefore === null ? undefined : rawBefore;
              if (typeof scope !== 'string'
                  || (before !== undefined && typeof before !== 'number')
                  || typeof mode !== 'string') throw Error('Bad filter');
              return {
                ...s.monitor.list(scope, before, mode as TurnMode | ''),
                stats: this.singleStats(),
                channels: this.buildMonitorChannels(t),
              };
            }
            if (method === 'detail') {
              const s = this.single;
              if (!s) throw Error(t.busy);
              const chat=s.chat;
              const lane=(s.groups?.lanes() as GroupChannel[]|undefined)?.find(l=>l.scope===args[0] && l.listening());
              const enabled=!!this.ctx.cfg.archive?.enabled;
              return s.monitor.detail(args[0], args[1], {
                accountScope: s.accountScope, chat, group:lane?.group,
                active:()=>this.single===s && s.chat===chat && !this.stopping && (!lane||lane.listening())
                  && enabled===!!this.ctx.cfg.archive?.enabled,
                archive: enabled ? s.archive : undefined,
              });
            }
            throw Error('Unknown method');
          }
          if (panel === 'stickers') {
            if (method === 'autoTagStatus') return this.stickerTagger.status();
            if (method === 'autoTagStop') return this.stickerTagger.stop();
            if (method === 'saveVisionKey') {
              const payload = isRecord(args[0]) ? args[0] : {};
              if (payload.clear === true) this.clearVisionKey();
              else if (typeof payload.key === 'string' && payload.key.trim()) this.writeVisionKey(payload.key);
              const stickerCfg = safeStickerConfig(this.ctx.cfg.stickers);
              const tagCheck = this.stickerTagger.resolveSource(stickerCfg.autoTag);
              return {
                ok: true,
                hasVisionKey: Boolean(this.readVisionKey()),
                autoTagAvailable: tagCheck.ok,
                autoTagReason: tagCheck.ok ? '' : tagCheck.error,
              };
            }
            if (method === 'autoTagStart') {
              if (this.stickerTagger.status().running) throw new Error(t.batchBusy);
              const opts = isRecord(args[0]) ? args[0] : {};
              const mode = opts.mode === 'single' || opts.mode === 'files'
                ? opts.mode : 'untagged';
              return this.stickerTagger.start({
                mode,
                file: typeof opts.file === 'string' ? opts.file : undefined,
                files: mode === 'files' ? this.stickers.validateSelection(opts.revision, opts.files, ['library', 'candidate']) : undefined,
                overwrite: opts.overwrite === true,
                promoteSafe: opts.promoteSafe === true,
              });
            }
            if (method === 'list') {
              const res = this.stickers.list(isRecord(args[0]) ? args[0] : undefined, t);
              const stickerCfg = safeStickerConfig(this.ctx.cfg.stickers);
              const tagCheck = this.stickerTagger.resolveSource(stickerCfg.autoTag);
              if (this.groupNames.size === 0 && this.driver && this.state === 'online') {
                try { this.rememberGroupNames(await this.driver.groups()); } catch { /* 离线或拉取失败时保留群号 */ }
              }
              const selectedGroups = Array.isArray(this.ctx.cfg.listenGroups)
                ? this.ctx.cfg.listenGroups
                : (this.ctx.cfg.groupIds && this.ctx.cfg.groupIds.trim() ? this.safeIds(this.ctx.cfg.groupIds) : []);
              const stealIds = this.safeIds(stickerCfg.steal.groups);
              const groupIds = [...new Set([...selectedGroups, ...stealIds])];
              const listening=this.listeningIds();
              return {
                ...res,
                mode: this.single ? 'single-core' as const : (this.standardHub || this.standardMode) ? 'standard' as const : 'offline' as const,
                activeVisionSupported: Boolean(this.single?.digestSupported),
                autoTagStatus: this.stickerTagger.status(),
                autoTagAvailable: tagCheck.ok,
                autoTagReason: tagCheck.ok ? '' : tagCheck.error,
                stealerStats: this.stickerStealer.stats(),
                stickerCfg,
                hasVisionKey: Boolean(this.readVisionKey()),
                groups: groupIds.map(id => ({ id, name: this.groupNames.get(id) ?? id, listening:listening.has(id) })),
              };
            }
            if (method === 'batch' && this.stickerTagger.status().running) throw new Error(t.batchBusy);
            return this.stickers.panel(method, args, t);
          }
          if (panel === 'tuning') {
            if (method === 'load') return this.buildTuningSnapshot(t);
            if (method === 'limitWindows') return this.buildLimitWindows(t);
            if (method === 'friends') return { friends: await this.discoverFriends(true) };
            if (method === 'restart') {
              if (!this.ctx.cfg.enabled) return { restarted: false };
              await this.ctx.restart();
              return { restarted: true };
            }
            if (method === 'digestStatus') {
              return { digestingGroup: this.digestInFlightGroup, archiveStats: this.currentArchiveStats() };
            }
            if (method === 'digestNow') {
              const groupId = typeof args[0] === 'string' ? args[0].trim() : '';
              if (!/^[1-9]\d*$/.test(groupId)) throw Error(t.badId);
              const current = this.single;
              if (!current || !this.account) throw Error(t.disconnected);
              const scope = opaqueId(this.account, groupId);
              const res = await this.runDigestForGroup(groupId, scope, true);
              if (current !== this.single || !current.isOnline()) return { ok: false, reason: 'cancelled' };
              return { ...res, digestBlocker:this.digestBlocker(),digestingGroup: this.digestInFlightGroup, archiveStats: this.currentArchiveStats() };
            }
            throw Error('Unknown method');
          }
          throw Error(t.busy);
        },
        stream: (panel, socket) => {
          if (panel !== 'channels' || !this.single) return socket.close();
          this.single.monitor.subscribe(socket);
        },
      } : {}),
      promptDocs: [{
        key: 'worlds.qqmote.env', role: 'envPrompt', title: t.prompt, description: t.promptHint,
        path: join(import.meta.dirname, 'ENV_PROMPT.md'),
      }],
      storage: [{
        key: 'qqmote.scene', kind: 'memory', label: t.buffer, note: t.bufferHint,
        stat: () => this.i18n.t(language, 'count', {
          count: single
            ? this.singleStats().buffered
            : hub
              ? hub.stats().buffered
              : stdLanes().reduce((n, w) => n + w.buffer.count(Date.now()), 0),
        }),
        clear: async () => {
          if (this.single) {
            await Promise.all([
              ...(this.single.groups?.lanes().map(l => l.suspend()) ?? []),
              ...Array.from(this.single.dms.values(), d => d.suspend()),
            ]);
          } else if (this.standardHub) {
            await this.standardHub.suspendAll();
          } else {
            await Promise.all(stdLanes().map(w => { w.clearedAtMs = Date.now(); return w.clear(); }));
          }
          return t.cleared;
        },
      }, {
        key: 'qqmote.limits', kind: 'memory', label: t.usage, note: t.usageHint, danger: true,
        stat: () => {
          const total = { wakes: 0, attempts: 0, confirmed: 0, blocked: 0, pulls: 0 };
          if (single) {
            for (const lane of (single.groups?.lanes() ?? []) as GroupChannel[]) {
              const stats = lane.usage();
              if (stats) for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += stats[k];
            }
            for (const dm of single.dms.values()) {
              const stats = dm.usage();
              if (stats) for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += stats[k];
            }
          } else if (hub) {
            Object.assign(total, hub.usageTotal());
          } else {
            for (const w of stdLanes()) {
              for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += w.limits.stats[k];
            }
          }
          return this.i18n.t(language, 'stats', total);
        },
        clear: () => {
          if (this.single) {
            if (this.single.queue.stats().running) throw Error(t.busy);
            for (const lane of (this.single.groups?.lanes() ?? []) as GroupChannel[]) lane.reset();
            for (const dm of this.single.dms.values()) dm.reset();
            this.single.budget.reset();
            this.single.ambient.reset();
            this.proactiveLimits.clear();
            this.notices.clear();
            return t.reset;
          }
          if (this.standardHub) {
            if (this.standardHub.busy()) throw Error(t.busy);
            this.standardHub.resetAllLimits();
            this.proactiveLimits.clear();
            this.notices.clear();
            return t.reset;
          }
          if (stdLanes().some(w => w.active || w.preparing || w.limits.backoff)) throw Error(t.busy);
          for (const w of stdLanes()) w.limits.reset();
          this.proactiveLimits.clear();
          this.budget?.reset();
          return t.reset;
        },
      }, {
        key: 'qqmote.echo', kind: 'disk', label: t.echo, note: t.echoHint, danger: true,
        location: join(this.ctx.dataDir, this.id, 'echo'),
        stat: () => this.i18n.t(language, 'count', { count: EchoBook.books(this.ctx.dataDir).reduce((n, b) => n + b.count(), 0) }),
        clear: () => {
          if (this.single) {
            if (this.single.queue.stats().running) throw Error(t.busy);
            for (const book of EchoBook.books(this.ctx.dataDir)) book.clear();
            for (const lane of (this.single.groups?.lanes() ?? []) as GroupChannel[]) lane.clearEchoes();
            for (const dm of this.single.dms.values()) dm.clearEchoes();
            return t.echoCleared;
          }
          if (this.standardHub) {
            if (this.standardHub.busy()) throw Error(t.busy);
            for (const book of EchoBook.books(this.ctx.dataDir)) book.clear();
            this.standardHub.clearAllEchoes();
            return t.echoCleared;
          }
          if (stdLanes().some(w => w.active || w.preparing)) throw Error(t.busy);
          for (const book of EchoBook.books(this.ctx.dataDir)) book.clear();
          for (const w of stdLanes()) w.echoes?.clear();
          return t.echoCleared;
        },
      }, {
        key: 'qqmote.archive', kind: 'disk', label: t.archiveStorage, note: t.archiveStorageHint, danger: true,
        location: this.archive.location,
        stat: () => {
          const st = this.archive.stats();
          return this.i18n.t(language, 'archiveStats', { messages: st.totalMessages, digests: st.totalDigests });
        },
        clear: () => {
          if (this.digestInFlightGroup || (this.single && this.single.queue.stats().running)) throw Error(t.busy);
          this.archive.clearAll();
          return t.archiveCleared;
        },
      }, ...archives ? [{
        key: 'qqmote.archives', kind: 'disk' as const, label: t.archives, note: t.archiveHint, danger: true,
        location: archives.location, stat: () => this.i18n.t(language, 'groupCount', { count: archives.count() }),
        clear: () => {
          if (!archives.clear()) throw Error(t.archiveBusy);
          return t.archivesCleared;
        },
      }] : []],
    };
  }
}
