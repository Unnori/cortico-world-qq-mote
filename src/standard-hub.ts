import { randomUUID } from 'node:crypto';
import type { EventEnvelope, ToolOutcome, WorldHost } from 'cortico/core/types.ts';
import type { WorldContext } from 'cortico/world.ts';
import { ArchiveStore } from './archive.ts';
import { BurstCoalescer, DEFAULT_BURST, groupBurstConfig, isBareWake, type BurstConfig } from './burst.ts';
import { GroupTurns, type GroupRequest } from './group-turns.ts';
import { groupReason, localQuote, recoverQuote } from './quotes.ts';
import {
  DEFAULT_STANDARD_INITIAL_LINES, effectiveDmLimits, effectiveGroupLimits, parseIdList, tagPeerBot,
  resolveSceneConfig, resolveStickerGap, safeIgnoreUsers, safeLimitsConfig, safePokeConfig,
  safeSignatureConfig, safeSplitConfig, safeStickerConfig, safeWelcomeConfig,
  type QQMoteConfigSection, type StandardDeliveryMode, type StickerDeliveryMode,
} from './config.ts';
import { expandSceneForwards, OneBot } from './driver.ts';
import { EchoBook } from './echo.ts';
import { pushScene, QQMOTE_SCENE } from './events.ts';
import { Groups, type Lane, type SuspendOptions } from './groups.ts';
import { ChatLimits, fingerprint, PARTIAL_REASON_LABEL, SEND_BLOCK_TEXT, WakeBudget, type PartialSendReason, type SendWindowSnapshot } from './limits.ts';
import type zh from './locales/zh.json';
import { attachments, deliveredMediaIds, MediaCache } from './media.ts';
import { idOf, isRecord, normalize, normalizePrivate, type Line, type Reason } from './normalize.ts';
import { NoticeCooldown, parsePokeNotice, parseWelcomeNotice, pickFixedNoticeReply, type ParsedPokeNotice, type ParsedWelcomeNotice } from './notices.ts';
import { TURN_EXEC_MS } from './queue.ts';
import { rememberKey } from './recent.ts';
import { LIVE_STALE_MS, opaqueId, SceneBuffer, withHistory, type SceneLimits } from './scene.ts';
import { applySignature } from './signature.ts';
import { planSplitBubbles, signPlannedChunks, takeSplitWaitMs } from './split.ts';
import type { StickerStealer } from './sticker-ai.ts';
import { pickSticker, type Mood, type PickedSticker, type StickerLibrary } from './stickers.ts';
import { applyReplyBudget, failed, replyBudgetFor, SKIP_REACT_EMOJI_ID, type SkipReact, type SummaryRange } from './tools.ts';

const RECENT_SCENES = 256;
const CONFIRMED_TTL_MS = 2 * 60 * 60 * 1000;
const INCREMENTAL_WINDOW_MS = 30 * 60_000;
const INCREMENTAL_BURST_CAP = 30;

function stickerGapOf(stickersCfg: QQMoteConfigSection['stickers']): number {
  try { return resolveStickerGap(stickersCfg); } catch { return 2; }
}

function stickerDayKey(timezone: string): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date()); }
  catch { return new Date().toISOString().slice(0, 10); }
}

function pauseAbortable(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(!signal?.aborted);
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    timer.unref?.();
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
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
  if (cfg.maxPerGroupPerDay > 0 && dayCount >= cfg.maxPerGroupPerDay) {
    return { deliveryMode: cfg.deliveryMode, skipReason: '今日表情已达上限' };
  }
  if (textNeeded > 0) return { deliveryMode: cfg.deliveryMode, skipReason: `连图冷却剩 ${textNeeded} 条` };
  if (!allows) return { deliveryMode: cfg.deliveryMode, skipReason: '群内静默期' };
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

interface PendingStandardWake {
  request?: GroupRequest;
  lane: StandardLaneBase;
  kind: 'group' | 'dm';
  targetId: string;
  line: Line;
  reason: Reason;
  history: readonly Line[];
  receivedAtMs: number;
  expiresAtMs: number;
  triggerKey: string;
  fingerprint?: string;
}

interface ActiveStandardRoute {
  turn: string;
  lane: StandardLaneBase;
  kind: 'group' | 'dm';
  targetId: string;
  triggerMsgId: string;
  triggerText: string;
  triggerKey: string;
  sender: string;
  fingerprint?: string;
  expiresAtMs: number;
  cursor?: number;
  delivered: boolean;
  readonly deliveredRowIds: readonly string[];
  used: boolean;
  revoked: boolean;
  noReplyQuote?: boolean;
  mentionTarget?: string;
  noContext?: boolean;
  controller: AbortController;
  deadline: NodeJS.Timeout;
}

export interface StandardHubDeps {
  fenced?:boolean;
  fencedAtMs?:number;
  segment?:string;
  ctx: WorldContext<QQMoteConfigSection>;
  host: WorldHost;
  self: string;
  driver: OneBot;
  archive: ArchiveStore;
  stickers?: StickerLibrary;
  stealer?: StickerStealer;
  stickerSeparatePauseMs?: number;
  bubbleSplitPauseMs?: number;
  notices?: NoticeCooldown;
  burst?: BurstConfig;
  groupBurst?: BurstConfig;
  sceneLimits: SceneLimits;
  isOnline: () => boolean;
  channelName: (kind: 'group' | 'dm', id: string) => string;
}

/** 标准模式下的通用通道状态（群聊 / 私聊共用增量游标、独立滑窗、限流与贴纸冷却）。 */
abstract class StandardLaneBase {
  abstract listening(): boolean;
  readonly scope: string;
  readonly buffer: SceneBuffer;
  readonly limits: ChatLimits;
  readonly recent: Set<string>;
  readonly sent = new Map<string, number>();
  readonly owner?: string;
  readonly echoes?: EchoBook;
  readonly recentStickers: string[] = [];
  stickerDay = { key: '', count: 0 };
  textNeeded = 0;
  nextPullAtMs = 0;
  clearedAtMs = 0;
  hasDelivered = false;
  lastDeliveredId?: string;
  lastDeliveredAtMs = 0;
  readonly deliveredIds = new Set<string>();
  protected closed = false;

  constructor(
    protected readonly hub: StandardHub,
    scopeKey: string,
    maxPer10Minutes?: number,
  ) {
    this.scope = opaqueId(hub.deps.self, scopeKey);
    this.buffer = new SceneBuffer(hub.deps.ctx.timezone, hub.deps.sceneLimits, scopeKey.startsWith('dm:') ? 'dm' : 'group');
    this.limits = new ChatLimits(
      () => maxPer10Minutes !== undefined
        ? effectiveDmLimits(hub.deps.ctx.cfg, maxPer10Minutes)
        : effectiveGroupLimits(hub.deps.ctx.cfg, scopeKey),
      hub.deps.ctx.timezone,
      () => {
        hub.deps.host.log.info('个人唤醒已达上限');
      },
    );
    this.recent = hub.recentMap.get(this.scope) ?? new Set();
    hub.recentMap.set(this.scope, this.recent);
    const { sharedAccount } = hub.deps.ctx.cfg;
    if (sharedAccount.enabled) {
      this.owner = sharedAccount.label.trim() || '号主';
      this.echoes = new EchoBook(hub.deps.ctx.dataDir, this.scope);
    }
  }

  count() { return this.buffer.count(Date.now()); }
  usage() { return this.limits.stats; }
  sendWindow(now = Date.now()): SendWindowSnapshot { return this.limits.sendWindowSnapshot(now); }
  setBackoff(active: boolean) { this.limits.backoff = active; }
  resetLimits() { this.limits.reset(); }
  clearEchoes() { this.echoes?.clear(); }
  markProactivePending(outgoing: string, raw: string, at = Date.now()): void {
    try { this.echoes?.markPair(outgoing, raw, at); } catch { /* ignore */ }
  }
  recordProactiveConfirmed(
    outgoing: string,
    raw: string,
    sentAt: number,
    msgId: string,
    kind: 'group' | 'dm',
    targetId: string,
    hasImage = false,
    confirmedAt = Date.now(),
  ): void {
    if (!msgId) return;
    try { this.echoes?.markPair(outgoing, raw, sentAt, msgId); } catch { /* ignore */ }
    this.sent.delete(msgId);
    this.sent.set(msgId, confirmedAt);
    if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
    const botLine: Line = {
      id: msgId, sender: this.hub.deps.self, label: '你', atMs: Math.floor(confirmedAt / 1000) * 1000,
      parts: hasImage ? [raw, '[表情]'] : [raw], called: false, bot: true, mention: false, intact: !hasImage,
    };
    this.buffer.acceptBotEcho(botLine, confirmedAt);
    if (this.hasDelivered) this.lastDeliveredAtMs = confirmedAt;
    if (kind === 'group' && this.hub.deps.ctx.cfg.archive?.enabled) {
      try { this.hub.deps.archive.appendMessage(this.hub.bucket(this.scope), targetId, botLine); } catch { /* ignore */ }
    }
  }
  recordProactiveStickerConfirmed(msgId: string, confirmedAt = Date.now()): void {
    if (!msgId) return;
    this.sent.delete(msgId);
    this.sent.set(msgId, confirmedAt);
    if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
    this.buffer.remove(msgId);
  }
  markDelivered(rowIds: readonly string[], triggerMsgId: string, atMs: number) {
    this.hasDelivered = true;
    this.lastDeliveredId = triggerMsgId;
    this.lastDeliveredAtMs = atMs;
    for (const id of rowIds) {
      if (!id) continue;
      this.deliveredIds.delete(id);
      this.deliveredIds.add(id);
      if (this.deliveredIds.size > 1024) {
        this.deliveredIds.delete(this.deliveredIds.values().next().value!);
      }
    }
  }
  resetCursor() {
    this.hasDelivered = false;
    this.lastDeliveredId = undefined;
    this.lastDeliveredAtMs = 0;
    this.deliveredIds.clear();
  }

  protected pruneSent(now: number) {
    for (const [id, at] of this.sent) {
      if (now < at + CONFIRMED_TTL_MS) break;
      this.sent.delete(id);
    }
  }

  async suspend(opts?: SuspendOptions) {
    this.limits.releaseReservations();
    this.hub.cancelScope(this.scope);
    if (opts?.preserveContext) {
      this.nextPullAtMs = 0;
      return;
    }
    this.clearedAtMs = Date.now();
    this.sent.clear();
    this.buffer.clear();
    this.resetCursor();
    this.hub.mediaCache.clear(this.scope);
  }

  async stop() {
    this.closed = true;
    await this.suspend();
  }
}

export class StandardGroupLane extends StandardLaneBase implements Lane {
  readonly id = 'qqmote';
  readonly burst: GroupTurns;
  needsGapPull = false;
  lastReactAtMs = 0;

  constructor(hub: StandardHub, readonly group: string) {
    super(hub, group);
    this.burst = new GroupTurns(hub.deps.groupBurst ?? groupBurstConfig(hub.deps.burst), false);
  }

  envPromptVars() { return null; }
  tools() { return []; }
  async start() { this.closed = false; }

  override async suspend(opts?: SuspendOptions) {
    this.burst.cancel();
    if (opts?.preserveContext) this.needsGapPull = true;
    await super.suspend(opts);
  }

  listening(): boolean {
    return !this.closed && this.hub.deps.isOnline() && this.hub.groupEnabled(this.group);
  }

  input(raw: Record<string, unknown>): void {
    if (!this.listening()) return;
    const { ctx, self, host } = this.hub.deps;
    const line = normalize(raw, this.group, self, ctx.cfg.wakeWords, this.owner);
    if (!line) return;
    tagPeerBot(line, ctx.cfg);
    const now = Date.now();
    this.pruneSent(now);
    if (this.sent.has(line.id) || this.echoes?.matches(line)) return;
    const triggerKey = opaqueId(this.scope, `message:${line.id}`);
    if (this.recent.has(triggerKey) || !this.buffer.accept(line, now)) return;
    const followUp = line.atMs + LIVE_STALE_MS > now && this.burst.accepts(line, ctx.cfg.media.enabled);
    if (ctx.cfg.archive?.enabled) {
      let replay = false;
      try {
        this.hub.deps.archive.appendMessage(this.hub.bucket(this.scope), this.group, line, {
          identityScope:this.scope,
          labelOf: s => this.buffer.labelOf(s), followUp,
          onReplay: () => { replay = true; },
        });
      }
      catch { host.log.warn('写入群聊流水账失败'); }
      if (replay) return this.buffer.markReplay(line);
    } else this.buffer.trackWithoutArchive(line, followUp);
    this.burst.observeGroupLine(line);
    this.hub.deps.stealer?.observe(this.scope, line, this.group);
    const allowOwnerWake = !!this.owner && ctx.cfg.sharedAccount?.wakeOnOwner === true;
    if ((line.shared && (!allowOwnerWake || this.echoes?.matchesRecentText(line))) || line.ignored || line.atMs + LIVE_STALE_MS <= now) return;
    const quote = localQuote(line, this.buffer, ctx.cfg.archive?.enabled ? this.hub.deps.archive : undefined,
      this.hub.bucket(this.scope), self, this.clearedAtMs, now);
    const reason = groupReason(line, ctx.cfg.wakeOnReply, this.sent, quote, allowOwnerWake);
    if (!reason) {
      if (followUp) this.burst.add(this.buffer, line, triggerKey);
      return;
    }
    this.burst.start(this.buffer, line, reason, triggerKey, ctx.cfg.wakeWords, quote,
      merged => {
        if (!this.listening()) return;
        const flushNow = Date.now();
        const wake: PendingStandardWake = {
          lane: this,
          kind: 'group',
          targetId: this.group,
          line: merged.line,
          reason: merged.reason,
          request: merged,
          history: merged.history,
          receivedAtMs: flushNow,
          expiresAtMs: flushNow + TURN_EXEC_MS,
          triggerKey: merged.triggerKey,
          fingerprint: fingerprint(merged.line, false),
        };
        if (!this.hub.enqueue(wake)) this.burst.finish(merged, false);
      },
    );
  }

  handleRecall(rawMsgId: string): boolean {
    if (!rawMsgId) return false;
    this.burst.cancelByMessage(rawMsgId);
    const q = this.hub.cancelTrigger(this.scope, opaqueId(this.scope, `message:${rawMsgId}`));
    const removed = this.buffer.remove(rawMsgId);
    this.deliveredIds.delete(rawMsgId);
    if (removed?.media?.length) {
      this.hub.mediaCache.deleteUrls(this.scope, removed.media.map(m => m.url));
    }
    if (this.hub.deps.ctx.cfg.archive?.enabled) {
      try { this.hub.deps.archive.deleteMessage(this.hub.bucket(this.scope), rawMsgId); } catch { /* ignore */ }
    }
    return Boolean(q || removed);
  }

  private async sendNoticeFixed(bodyText: string, mentionUser?: string): Promise<boolean> {
    if (!this.listening() || !bodyText.trim()) return false;
    const { ctx, driver, self, host } = this.hub.deps;
    const outgoing = await applySignature(bodyText, safeSignatureConfig(ctx.cfg.signature), {
      isDm: false, timezone: ctx.timezone,
    });
    const at = Date.now();
    if (!this.listening() || !this.limits.claimSend(at, { priority: 'normal', deliveryReserve: 0 })) return false;
    try { this.echoes?.markPair(outgoing, bodyText, at); } catch { return false; }
    const receipt = await driver.send(this.group, undefined, outgoing, undefined, undefined, mentionUser);
    if (receipt.kind !== 'confirmed') return false;
    this.limits.stats.confirmed++;
    try { this.echoes?.markPair(outgoing, bodyText, at, receipt.id); } catch { host.log.warn('仅保留回复摘要'); }
    const confirmed = Date.now();
    this.sent.delete(receipt.id);
    this.sent.set(receipt.id, confirmed);
    if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
    const botLine: Line = {
      id: receipt.id, sender: self, label: '你', atMs: Math.floor(confirmed / 1000) * 1000,
      parts: [bodyText], called: false, bot: true, mention: false, intact: true,
    };
    this.buffer.acceptBotEcho(botLine, confirmed);
    if (this.hasDelivered) this.lastDeliveredAtMs = confirmed;
    if (ctx.cfg.archive?.enabled) {
      try { this.hub.deps.archive.appendMessage(this.hub.bucket(this.scope), this.group, botLine); } catch { /* ignore */ }
    }
    return true;
  }

  async handlePoke(parsed: ParsedPokeNotice): Promise<void> {
    if (!this.listening()) return;
    const { ctx, driver } = this.hub.deps;
    const pokeCfg = safePokeConfig(ctx.cfg.poke);
    if (pokeCfg.mode === 'off' || safeIgnoreUsers(ctx.cfg.ignoreUsers).has(parsed.sender)) return;
    if (!this.hub.notices.allow(this.scope, 'poke', pokeCfg.cooldownSec)) return;
    const name = this.buffer.labelOf(parsed.sender) ?? await driver.groupMemberName(this.group, parsed.sender) ?? '群友';
    const groupLabel = this.hub.deps.channelName('group', this.group);
    if (pokeCfg.mode === 'fixed') {
      await this.sendNoticeFixed(pickFixedNoticeReply('poke', pokeCfg.fixedReplies, { name, action: parsed.action, group: groupLabel }));
      return;
    }
    const prompt = (pokeCfg.llmPrompt || '群友{name}刚刚{action}了你！可以简短自然地回一句（30字以内），也可以选择沉默不回~')
      .replace(/\{\{?name\}?\}/gi, name)
      .replace(/\{\{?action\}?\}/gi, parsed.action)
      .replace(/\{\{?group\}?\}/gi, groupLabel);
    const now = Date.now();
    const synthId = `poke:${parsed.sender}:${parsed.timeMs}:${randomUUID().slice(0, 8)}`;
    const line: Line = {
      id: synthId, sender: parsed.sender, label: name, atMs: Math.min(now, Math.max(now - 30_000, parsed.timeMs)),
      parts: [prompt], called: true, mention: false, intact: false, noReplyQuote: true, noContext: !pokeCfg.includeContext,
    };
    this.hub.enqueue({
      lane: this, kind: 'group', targetId: this.group, line, reason: 'name',
      history: pokeCfg.includeContext ? this.buffer.recentTail(now, this.buffer.maxLines) : [],
      receivedAtMs: now, expiresAtMs: now + TURN_EXEC_MS, triggerKey: opaqueId(this.scope, `message:${synthId}`),
    });
  }

  async handleWelcome(parsed: ParsedWelcomeNotice): Promise<void> {
    if (!this.listening()) return;
    const { ctx, driver } = this.hub.deps;
    const welcomeCfg = safeWelcomeConfig(ctx.cfg.welcome);
    if (welcomeCfg.mode === 'off') return;
    if (welcomeCfg.groups.trim()) {
      try { if (!parseIdList(welcomeCfg.groups).includes(this.group)) return; } catch { return; }
    }
    if (!this.hub.notices.allow(this.scope, 'welcome', welcomeCfg.cooldownSec)) return;
    const name = await driver.groupMemberName(this.group, parsed.userId) ?? '新群友';
    const groupLabel = this.hub.deps.channelName('group', this.group);
    const mentionUser = welcomeCfg.mentionNewMember ? parsed.userId : undefined;
    if (welcomeCfg.mode === 'fixed') {
      await this.sendNoticeFixed(pickFixedNoticeReply('welcome', welcomeCfg.fixedReplies, { name, group: groupLabel }), mentionUser);
      return;
    }
    const prompt = (welcomeCfg.llmPrompt || '新群友{name}刚加入本群{group}，可以简短冒泡欢迎一句（40字以内），也可以选择沉默~')
      .replace(/\{\{?name\}?\}/gi, name)
      .replace(/\{\{?group\}?\}/gi, groupLabel);
    const now = Date.now();
    const synthId = `welcome:${parsed.userId}:${parsed.timeMs}:${randomUUID().slice(0, 8)}`;
    const line: Line = {
      id: synthId, sender: parsed.userId, label: name, atMs: Math.min(now, Math.max(now - 30_000, parsed.timeMs)),
      parts: [prompt], called: true, mention: false, intact: false,
      noReplyQuote: true, ...(mentionUser ? { mentionTarget: mentionUser } : {}), noContext: !welcomeCfg.includeContext,
    };
    this.hub.enqueue({
      lane: this, kind: 'group', targetId: this.group, line, reason: 'name',
      history: welcomeCfg.includeContext ? this.buffer.recentTail(now, this.buffer.maxLines) : [],
      receivedAtMs: now, expiresAtMs: now + TURN_EXEC_MS, triggerKey: opaqueId(this.scope, `message:${synthId}`),
    });
  }
}

export class StandardDmLane extends StandardLaneBase {
  private readonly burst: BurstCoalescer<{ line: Line; triggerKey: string; receivedAtMs: number }>;

  constructor(hub: StandardHub, readonly peer: string, maxPer10Minutes: number) {
    super(hub, `dm:${peer}`, maxPer10Minutes);
    this.burst = new BurstCoalescer(hub.deps.burst ?? DEFAULT_BURST);
  }

  override async suspend(opts?: SuspendOptions) {
    this.burst.cancel();
    await super.suspend(opts);
  }

  listening(): boolean {
    return !this.closed && this.hub.deps.isOnline() && this.hub.deps.ctx.cfg.enabled && this.hub.deps.ctx.cfg.dm?.enabled === true;
  }

  input(raw: Record<string, unknown>): void {
    if (!this.listening()) return;
    const { ctx, self } = this.hub.deps;
    const line = normalizePrivate(raw, this.peer, self, this.owner);
    if (!line) return;
    tagPeerBot(line, ctx.cfg);
    if (line.ignored) return;
    const now = Date.now();
    this.pruneSent(now);
    if (this.sent.has(line.id) || this.echoes?.matches(line)) return;
    const triggerKey = opaqueId(this.scope, `message:${line.id}`);
    if (this.recent.has(triggerKey) || !this.buffer.accept(line, now) || line.shared || line.atMs + LIVE_STALE_MS <= now) return;
    const bare = isBareWake(line, '', true);
    this.burst.schedule(
      line.sender,
      { line, triggerKey, receivedAtMs: now },
      { bare, now },
      merged => {
        if (!this.listening()) return;
        const flushNow = Date.now();
        const wake: PendingStandardWake = {
          lane: this,
          kind: 'dm',
          targetId: this.peer,
          line: merged.line,
          reason: 'dm',
          history: this.buffer.before(merged.line),
          receivedAtMs: flushNow,
          expiresAtMs: flushNow + TURN_EXEC_MS,
          triggerKey: merged.triggerKey,
          fingerprint: fingerprint(merged.line, true),
        };
        this.hub.enqueue(wake);
      },
      (prev, next) => ({ ...next, receivedAtMs: prev.receivedAtMs }),
    );
  }

  handleRecall(rawMsgId: string): boolean {
    if (!rawMsgId) return false;
    const q = this.hub.cancelTrigger(this.scope, opaqueId(this.scope, `message:${rawMsgId}`));
    const removed = this.buffer.remove(rawMsgId);
    this.deliveredIds.delete(rawMsgId);
    if (removed?.media?.length) {
      this.hub.mediaCache.deleteUrls(this.scope, removed.media.map(m => m.url));
    }
    return Boolean(q || removed);
  }

  async handlePoke(parsed: ParsedPokeNotice): Promise<void> {
    if (!this.listening()) return;
    const { ctx, driver, self, host } = this.hub.deps;
    const pokeCfg = safePokeConfig(ctx.cfg.poke);
    if (pokeCfg.mode === 'off' || !pokeCfg.allowDm || safeIgnoreUsers(ctx.cfg.ignoreUsers).has(parsed.sender)) return;
    if (!this.hub.notices.allow(this.scope, 'poke', pokeCfg.cooldownSec)) return;
    const name = this.buffer.labelOf(parsed.sender) ?? this.hub.deps.channelName('dm', this.peer) ?? '好友';
    if (pokeCfg.mode === 'fixed') {
      const bodyText = pickFixedNoticeReply('poke', pokeCfg.fixedReplies, { name, action: parsed.action, group: '私聊' });
      const outgoing = await applySignature(bodyText, safeSignatureConfig(ctx.cfg.signature), {
        isDm: true, timezone: ctx.timezone,
      });
      const at = Date.now();
      if (!this.listening() || !this.limits.claimSend(at, { priority: 'normal', deliveryReserve: 0 })) return;
      try { this.echoes?.markPair(outgoing, bodyText, at); } catch { return; }
      const receipt = await driver.sendPrivate(this.peer, outgoing);
      if (receipt.kind !== 'confirmed') return;
      this.limits.stats.confirmed++;
      try { this.echoes?.markPair(outgoing, bodyText, at, receipt.id); } catch { host.log.warn('仅保留回复摘要'); }
      const confirmed = Date.now();
      this.sent.delete(receipt.id);
      this.sent.set(receipt.id, confirmed);
      if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
      this.buffer.acceptBotEcho({
        id: receipt.id, sender: self, label: '你', atMs: Math.floor(confirmed / 1000) * 1000,
        parts: [bodyText], called: false, bot: true, mention: false, intact: true,
      }, confirmed);
      if (this.hasDelivered) this.lastDeliveredAtMs = confirmed;
      return;
    }
    const prompt = (pokeCfg.llmPrompt || '好友{name}刚刚{action}了你！可以简短自然地回一句（30字以内），也可以选择沉默不回~')
      .replace(/\{\{?name\}?\}/gi, name)
      .replace(/\{\{?action\}?\}/gi, parsed.action)
      .replace(/\{\{?group\}?\}/gi, '私聊');
    const now = Date.now();
    const synthId = `poke:${parsed.sender}:${parsed.timeMs}:${randomUUID().slice(0, 8)}`;
    const line: Line = {
      id: synthId, sender: parsed.sender, label: name, atMs: Math.min(now, Math.max(now - 30_000, parsed.timeMs)),
      parts: [prompt], called: true, mention: false, intact: false, noReplyQuote: true, noContext: !pokeCfg.includeContext,
    };
    this.hub.enqueue({
      lane: this, kind: 'dm', targetId: this.peer, line, reason: 'dm',
      history: pokeCfg.includeContext ? this.buffer.recentTail(now, this.buffer.maxLines) : [],
      receivedAtMs: now, expiresAtMs: now + TURN_EXEC_MS, triggerKey: opaqueId(this.scope, `message:${synthId}`),
    });
  }
}

/**
 * 通用标准模式调度中心（兼容无 mote-fork 的任意 L2/L3 Cortico Bot，如 cormini / coopanion）：
 * - 支持多群 + 白名单私聊各自独立缓冲、限流、回声与 7 天分表流水账；
 * - 串行投递进入对方 Bot 主会话，并在 onTurnEnded() 即时释放（彻底解决不每轮 handoff 导致卡死的问题）；
 * - 按通道维护增量游标：首轮/长间隔/handoff 后发 15 条紧凑背景，续聊仅发增量新消息以保护常驻 Bot Token。
 */
export class StandardHub {
  bucket(scope:string) {
    return this.deps.segment?opaqueId(scope,`history:${this.deps.segment}`):scope;
  }
  readonly accountScope: string;
  readonly mediaCache = new MediaCache();
  readonly forwardCache = new Map<string, string>();
  readonly budget: WakeBudget;
  readonly recentMap = new Map<string, Set<string>>();
  readonly dms = new Map<string, StandardDmLane>();
  groups?: Groups;

  readonly notices: NoticeCooldown;
  private readonly pending = new Map<string, PendingStandardWake[]>();
  private readonly routes = new Map<string, ActiveStandardRoute>();
  private active?: ActiveStandardRoute;
  private preparing?: AbortController;
  private previousCursor: number;
  private drainPromise?: Promise<void>;
  private stopped = false;
  private rejected = 0;
  private expired = 0;
  private errors = 0;

  constructor(readonly deps: StandardHubDeps) {
    this.notices = deps.notices ?? new NoticeCooldown();
    this.accountScope = opaqueId(deps.self, 'account');
    this.budget = new WakeBudget(() => safeLimitsConfig(deps.ctx.cfg.limits));
    this.previousCursor = deps.host.store.latestCursor();
    for (const event of deps.host.store.range({ source: 'qqmote', limit: RECENT_SCENES })) {
      if (event.type !== QQMOTE_SCENE.type) continue;
      const scene = event.meta?.scene;
      if (!isRecord(scene) || typeof scene.scope !== 'string') continue;
      if (typeof event.meta?.triggerKey !== 'string') continue;
      const set = this.recentMap.get(scene.scope) ?? new Set<string>();
      rememberKey(set, event.meta.triggerKey);
      this.recentMap.set(scene.scope, set);
    }
  }

  async initGroups(primaryGroup: string, groups: string[]) {
    if (!primaryGroup || this.groups) return;
    const make = (id: string) => new StandardGroupLane(this, id);
    const main = make(primaryGroup);
    await main.start();
    this.groups = new Groups(this.deps.ctx, {
      available: () => this.deps.isOnline(),
      open: async (_scope, lane) => { await lane.start(this.deps.host); return () => lane.stop(); },
    }, main, primaryGroup, this.deps.self, this.deps.driver, make);
    await this.groups.update(groups, false);
  }

  async init(primaryGroup: string, groups: string[], dmEnabled: boolean, dmUsers: string[], dmMaxPer10Min: number) {
    if (primaryGroup) {
      await this.initGroups(primaryGroup, groups);
    }
    if (dmEnabled) {
      for (const peer of dmUsers) {
        this.dms.set(peer, new StandardDmLane(this, peer, dmMaxPer10Min));
      }
    }
  }

  groupEnabled(id: string): boolean {
    return !!this.groups?.enabled(id);
  }

  dispatchRaw(raw: Record<string, unknown>): void {
    if (this.stopped || !this.deps.isOnline()) return;
    if (raw.post_type === 'notice') {
      if (raw.notice_type === 'group_recall') {
        const gid = idOf(raw.group_id);
        const mid = idOf(raw.message_id, true);
        if (gid && mid) this.groupLanes().find(l => l.group === gid)?.handleRecall(mid);
        return;
      }
      if (raw.notice_type === 'friend_recall') {
        const uid = idOf(raw.user_id);
        const mid = idOf(raw.message_id, true);
        if (uid && mid) this.dms.get(uid)?.handleRecall(mid);
        return;
      }
      const poke = parsePokeNotice(raw, this.deps.self);
      if (poke) {
        if (poke.scopeKind === 'group') {
          void this.groupLanes().find(l => l.group === poke.targetId)?.handlePoke(poke);
        } else {
          void this.dms.get(poke.targetId)?.handlePoke(poke);
        }
        return;
      }
      const welcome = parseWelcomeNotice(raw, this.deps.self);
      if (welcome) {
        void this.groupLanes().find(l => l.group === welcome.group)?.handleWelcome(welcome);
      }
      return;
    }
    if (raw.message_type === 'private') {
      const sender = idOf(raw.user_id);
      const target = sender === this.deps.self ? idOf(raw.target_id) : sender;
      if (target) this.dms.get(target)?.input(raw);
      return;
    }
    if (raw.message_type === 'group') {
      const gid = idOf(raw.group_id);
      if (gid) this.groups?.dispatch(gid, raw);
    }
  }

  private standardDeliveryMode(): StandardDeliveryMode {
    try { return resolveSceneConfig(this.deps.ctx.cfg.scene).standardMode ?? 'incremental'; }
    catch { return 'incremental'; }
  }

  private ensureDrained(): Promise<void> {
    if (!this.previousCursor) return Promise.resolve();
    return this.drainPromise ??= (async () => {
      const through = this.previousCursor;
      await this.deps.host.drainPendingEvents(e =>
        e.source === 'qqmote' && e.type === QQMOTE_SCENE.type && e.cursor <= through);
      this.previousCursor = 0;
    })();
  }

  private allowed(wake: PendingStandardWake, now: number): boolean {
    if (this.stopped || !this.deps.isOnline() || wake.expiresAtMs <= now) return false;
    if (wake.kind === 'group' && !this.groupEnabled(wake.targetId)) return false;
    if (wake.kind === 'dm' && !this.deps.ctx.cfg.dm?.enabled) return false;
    const reason = wake.lane.limits.check(wake.line.sender, wake.fingerprint, now)
      || (this.budget.full(now) ? 'global' : undefined);
    if (!reason) return true;
    wake.lane.limits.stats.blocked++;
    this.deps.host.log.emit('info', wake.kind === 'dm' ? '私聊唤醒限流' : '群聊唤醒限流', {
      event: 'group-limited',
      data: { scope: wake.lane.scope, ...(wake.kind === 'dm' ? { mode: 'dm' } : {}), reason },
    });
    return false;
  }

  private pendingTotal(): number {
    let n = 0;
    for (const list of this.pending.values()) n += list.length;
    return n;
  }

  private prunePending(now: number): void {
    for (const [scope, list] of this.pending) {
      let write = 0;
      for (const item of list) {
        if (item.expiresAtMs > now) list[write++] = item;
        else this.expired++;
      }
      list.length = write;
      if (!list.length) this.pending.delete(scope);
    }
  }

  enqueue(wake: PendingStandardWake): boolean {
    const now = Date.now();
    this.prunePending(now);
    if (!this.allowed(wake, now)) return false;
    const list = this.pending.get(wake.lane.scope) ?? [];
    const sameIdx = list.findIndex(item => item.line.sender === wake.line.sender);
    if (sameIdx >= 0) {
      list[sameIdx] = wake;
      this.pending.set(wake.lane.scope, list);
    } else {
      if (list.length >= 3 || this.pendingTotal() >= 16) {
        this.rejected++;
        return false;
      }
      list.push(wake);
      this.pending.set(wake.lane.scope, list);
    }
    this.dispatchNext();
    return true;
  }

  cancelTrigger(scope: string, triggerKey: string): boolean {
    let hit = false;
    const list = this.pending.get(scope);
    if (list) {
      const rest = list.filter(w => w.triggerKey !== triggerKey);
      if (rest.length !== list.length) {
        hit = true;
        if (rest.length) this.pending.set(scope, rest);
        else this.pending.delete(scope);
      }
    }
    if (this.active && this.active.lane.scope === scope && this.active.triggerKey === triggerKey) {
      const pendingCursor = !this.active.delivered ? this.active.cursor : undefined;
      this.releaseRoute(this.active, true);
      if (pendingCursor !== undefined) {
        void this.deps.host.withdrawPending?.(pendingCursor).catch(() => undefined);
      }
      hit = true;
    }
    return hit;
  }

  private dispatchNext(): void {
    if (this.stopped || this.active || this.preparing || !this.deps.isOnline()) return;
    const now = Date.now();
    this.prunePending(now);
    for (const [scope, list] of this.pending) {
      while (list.length) {
        const wake = list.shift()!;
        if (!list.length) this.pending.delete(scope);
        if (wake.request && wake.lane instanceof StandardGroupLane) {
          const req = wake.request;
          wake.lane.burst.freeze(req, wake.lane.buffer);
          wake.line = req.line;
          wake.triggerKey = req.triggerKey;
          wake.fingerprint = fingerprint(req.line, false);
          wake.history = req.history;
        } else if (wake.kind === 'dm' && !wake.line.noContext) {
          wake.history = wake.lane.buffer.before(wake.line);
        }
        if (wake.expiresAtMs <= now) { this.expired++; continue; }
        if (!this.allowed(wake, now)) continue;
        void this.dispatch(wake);
        return;
      }
      if (!list.length) this.pending.delete(scope);
    }
  }

  private async dispatch(wake: PendingStandardWake): Promise<void> {
    const { host, driver, ctx, self } = this.deps;
    const task = this.preparing = new AbortController();
    try {
      if (wake.lane.limits.pauseAfterError && host.llmStalls) {
        const stalls = await host.llmStalls(300_000);
        if (task.signal.aborted) return;
        if (stalls > 0) { wake.lane.limits.stats.blocked++; return; }
      }
      await this.ensureDrained();
      if (task.signal.aborted) return;

      // 群聊可选补史与窗外引用原图拉取（与单 Core 对齐）
      if (wake.line.noContext) {
        wake.history = [];
      } else if (wake.kind === 'group') {
        const lane = wake.lane as StandardGroupLane;
        const cutoffMs = Math.max(lane.clearedAtMs, this.deps.fencedAtMs ?? 0);
        let records: Line[] | undefined;
        if ((!this.deps.fenced || lane.needsGapPull) && ctx.cfg.backfill && (lane.owner || wake.history.length < 2 || lane.needsGapPull) && Date.now() >= lane.nextPullAtMs) {
          lane.needsGapPull = false;
          lane.nextPullAtMs = Date.now() + (lane.owner ? 10_000 : 300_000);
          lane.limits.stats.pulls++;
          records = await driver.history(lane.group, self, task.signal, lane.owner, lane.buffer.maxLines);
        }
        const now = Date.now();
        if (task.signal.aborted || !this.allowed(wake, now)) return;
        if (records?.length && ctx.cfg.backfill) {
          for (const row of records) tagPeerBot(row, ctx.cfg);
          const added = lane.buffer.backfill(wake.line, records.filter(row => row.atMs > cutoffMs
            && !lane.sent.has(row.id) && !lane.echoes?.matches(row)), now);
          if (ctx.cfg.archive?.enabled) for (const row of added) this.deps.archive.restoreRepeat(this.bucket(lane.scope), row);
          wake.history = withHistory(wake.line, wake.history, added, lane.buffer.maxLines);
        }
        wake.history = await recoverQuote(wake.line, wake.history, lane.buffer, {
          driver, group: lane.group, self, signal: task.signal, owner: lane.owner, cleared: cutoffMs,
          remote: !this.deps.fenced && ctx.cfg.backfill, media: ctx.cfg.media.enabled, sent: lane.sent,
          prepare: row => {
            tagPeerBot(row, ctx.cfg);
            if (!this.deps.fenced && ctx.cfg.archive?.enabled) this.deps.archive.restoreRepeat(this.bucket(lane.scope), row);
          },
        });
        if (task.signal.aborted || !this.allowed(wake, Date.now())) return;
      }

      const expanded = await expandSceneForwards(wake.line, wake.history, driver, this.forwardCache, task.signal);
      const now = Date.now();
      if (task.signal.aborted || !this.allowed(wake, now)) return;
      const turn = randomUUID();
      const deliveryMode = this.standardDeliveryMode();
      const useIncremental = !wake.line.noContext
        && deliveryMode === 'incremental'
        && wake.lane.hasDelivered
        && (wake.kind === 'dm' || (now - wake.lane.lastDeliveredAtMs) <= INCREMENTAL_WINDOW_MS);
      const excludeBot = useIncremental || (wake.kind === 'dm' && deliveryMode === 'incremental');
      let snapshotHistory = expanded.history;
      if (useIncremental) {
        if (wake.kind === 'dm') {
          snapshotHistory = expanded.history.filter(r => !r.bot && !wake.lane.deliveredIds.has(r.id));
        } else {
          const idx = wake.lane.lastDeliveredId
            ? expanded.history.findIndex(r => r.id === wake.lane.lastDeliveredId)
            : -1;
          const rawAfter = idx >= 0 ? expanded.history.slice(idx + 1) : expanded.history;
          const unreadAfter = rawAfter.filter(r => !r.bot && !wake.lane.deliveredIds.has(r.id));
          const after = idx >= 0 ? unreadAfter : unreadAfter.slice(-DEFAULT_STANDARD_INITIAL_LINES);
          const quoteId = expanded.line.reply ?? expanded.line.groupContext?.quote;
          const quoted = quoteId && !after.some(r => r.id === quoteId)
            ? expanded.history.find(r => r.id === quoteId && !r.bot)
            : undefined;
          snapshotHistory = quoted ? [quoted, ...after] : after;
        }
      }
      const channelName = this.deps.channelName(wake.kind, wake.targetId);
      const view = wake.lane.buffer.snapshot(expanded.line, wake.reason, turn, wake.lane.scope, now, snapshotHistory, {
        kind: wake.kind,
        accountScope: this.accountScope,
        channelName,
        showZone: true,
        scopeLabel: channelName,
        scopeExternalId: wake.targetId,
        accountLabel: '账号跨群合并',
        accountExternalId: this.deps.self,
        ...(excludeBot ? { excludeBot: true } : {}),
        ...(wake.line.noContext
          ? { maxLinesOverride: 1 }
          : useIncremental
            ? { maxLinesOverride: Math.min(wake.lane.buffer.maxLines, INCREMENTAL_BURST_CAP) }
            : { maxLinesOverride: DEFAULT_STANDARD_INITIAL_LINES }),
      });
      if (!view) return;
      const blobs = ctx.cfg.media.enabled && !wake.line.noContext
        ? await attachments(view.rows, host.modelFacts, task.signal, { scope: wake.lane.scope, cache: this.mediaCache })
        : undefined;
      const readyAt = Date.now();
      if (task.signal.aborted || !this.allowed(wake, readyAt) || (!wake.line.noReplyQuote && !wake.lane.buffer.count(readyAt))) return;
      if (!this.budget.reserve(turn, readyAt)) { wake.lane.limits.stats.blocked++; return; }
      if (wake.kind === 'group' && blobs?.length) wake.lane.buffer.consumeMedia(view.rows, deliveredMediaIds(view.rows, blobs));

      const route: ActiveStandardRoute = {
        turn,
        lane: wake.lane,
        kind: wake.kind,
        targetId: wake.targetId,
        triggerMsgId: wake.line.id,
        triggerText: wake.line.parts.filter(p => typeof p === 'string').join('\n'),
        triggerKey: wake.triggerKey,
        sender: wake.line.sender,
        fingerprint: wake.fingerprint,
        expiresAtMs: wake.expiresAtMs,
        delivered: false,
        deliveredRowIds: view.rows.map(r => r.id),
        used: false,
        revoked: false,
        noReplyQuote: wake.line.noReplyQuote,
        mentionTarget: wake.line.mentionTarget,
        noContext: wake.line.noContext,
        controller: new AbortController(),
        deadline: setTimeout(() => this.onDeadline(route), Math.max(50, wake.expiresAtMs - readyAt)),
      };
      route.deadline.unref();
      this.active = route;
      this.routes.set(turn, route);

      rememberKey(wake.lane.recent, wake.triggerKey);
      const event = await pushScene(
        host,
        ctx.timezone,
        view,
        wake.request?.receivedAtMs ?? wake.receivedAtMs,
        wake.triggerKey,
        ctx.cfg.media.enabled ? blobs : undefined,
      );
      if (this.active !== route || route.revoked) {
        if (event.contextDelivery === 'deliver' && event.meta?.triggerKey === wake.triggerKey) {
          void host.withdrawPending?.(event.cursor).catch(() => undefined);
        }
        return;
      }
      route.cursor = event.cursor;
    } catch {
      this.errors++;
      if (this.active) this.releaseRoute(this.active, true);
      host.log.warn('标准模式现场投递失败，已跳过本轮');
    } finally {
      if (this.preparing === task) {
        this.preparing = undefined;
        this.dispatchNext();
      }
    }
  }

  private onDeadline(route: ActiveStandardRoute): void {
    if (this.active !== route) return;
    const pendingCursor = !route.delivered ? route.cursor : undefined;
    this.releaseRoute(route, true);
    if (pendingCursor !== undefined) {
      void this.deps.host.withdrawPending?.(pendingCursor).catch(() => undefined);
    }
    this.deps.host.log.warn('标准模式现场已超时释放，继续处理后续消息');
    this.dispatchNext();
  }

  private releaseRoute(route: ActiveStandardRoute, settleBudget: boolean): void {
    route.revoked = true;
    route.used = true;
    route.controller.abort();
    clearTimeout(route.deadline);
    this.routes.delete(route.turn);
    if (settleBudget) this.budget.settle(route.turn);
    if (this.active === route) this.active = undefined;
  }

  onEventsSettled(events: readonly EventEnvelope[], outcome: 'delivered' | 'discarded'): void {
    const route = this.active;
    if (!route) return;
    const matched = events.some(e =>
      (route.cursor !== undefined && e.cursor === route.cursor)
      || e.meta?.triggerKey === route.triggerKey);
    if (!matched) return;
    if (outcome === 'discarded') {
      this.releaseRoute(route, true);
      this.dispatchNext();
      return;
    }
    route.delivered = true;
    const now = Date.now();
    this.budget.settle(route.turn, now);
    route.lane.limits.delivered(route.sender, route.fingerprint, now);
    route.lane.markDelivered(route.deliveredRowIds, route.triggerMsgId, now);
  }

  /**
   * 关键兼容修复：任何常驻 Bot（如 cormini）回复完都会触发 onTurnEnded() 而非 onHandoffEnded()。
   * 在已投递的本轮结束时立即释放活跃路由并拉起下一条排队触发，彻底消除 30 秒卡死。
   */
  onTurnEnded(): void {
    const route = this.active;
    if (!route || !route.delivered) return;
    this.releaseRoute(route, false);
    this.dispatchNext();
  }

  /** 宿主 Bot 完成上下文交接/压缩后，重置所有通道增量游标，下次唤醒自动补带 15 条紧凑背景。 */
  onHandoffEnded(): void {
    for (const lane of this.allLanes()) lane.resetCursor();
    const route = this.active;
    if (route && route.delivered) {
      this.releaseRoute(route, false);
    }
    this.dispatchNext();
  }

  setBackoff(active: boolean): void {
    for (const lane of this.allLanes()) lane.setBackoff(active);
  }

  cancelScope(scope: string): void {
    this.pending.delete(scope);
    if (this.active && this.active.lane.scope === scope) {
      const pendingCursor = !this.active.delivered ? this.active.cursor : undefined;
      this.releaseRoute(this.active, true);
      if (pendingCursor !== undefined) {
        void this.deps.host.withdrawPending?.(pendingCursor).catch(() => undefined);
      }
    }
  }

  async suspendAll(opts?: SuspendOptions): Promise<void> {
    this.preparing?.abort();
    this.preparing = undefined;
    if (this.active) {
      const pendingCursor = !this.active.delivered ? this.active.cursor : undefined;
      this.releaseRoute(this.active, true);
      if (pendingCursor !== undefined) {
        await this.deps.host.withdrawPending?.(pendingCursor).catch(() => undefined);
      }
    }
    this.pending.clear();
    await Promise.all(this.allLanes().map(l => l.suspend(opts)));
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.suspendAll();
    await this.groups?.stop();
    await Promise.all(Array.from(this.dms.values(), d => d.stop()));
    this.dms.clear();
    this.groups = undefined;
  }

  async reply(turn: string, text: string, signal?: AbortSignal, sticker?: Mood, stickerFolder?: string): Promise<ToolOutcome> {
    const route = this.routes.get(turn);
    if (!route || route.used || route.revoked || !route.delivered || !this.deps.isOnline() || signal?.aborted) {
      return failed('未发送：没有可用现场');
    }
    const now = Date.now();
    if (now >= route.expiresAtMs) return failed('未发送：轮次已过期');
    const budgeted = applyReplyBudget(text, replyBudgetFor(route.triggerText, route.kind));
    if (!budgeted.ok) return failed(budgeted.error);
    const bodyText = budgeted.text;
    route.used = true;

    const { ctx, driver, self, host } = this.deps;
    const lane = route.lane;
    const prepareSignal = signal ? AbortSignal.any([signal, route.controller.signal]) : route.controller.signal;
    const canSend = () => !prepareSignal.aborted && this.active === route && lane.listening() && Date.now() < route.expiresAtMs;
    const dayKey = stickerDayKey(ctx.timezone);
    if (lane.stickerDay.key !== dayKey) lane.stickerDay = { key: dayKey, count: 0 };
    const { image, deliveryMode, skipReason } = resolveStickerSend(
      ctx.botDir, ctx.cfg.stickers, lane.textNeeded, lane.limits.allowsSticker(now),
      sticker, `${route.triggerText}\n${bodyText}`, lane.recentStickers, lane.stickerDay.count, stickerFolder, this.deps.stickers,
    );
    const sigCfg = safeSignatureConfig(ctx.cfg.signature);
    const splitCfg = safeSplitConfig(ctx.cfg.split, ctx.cfg.scene);
    const rawSeparate = !!image && deliveryMode === 'separate';
    const allowSplit = splitCfg.enabled && (!lane.owner || splitCfg.allowInSharedAccount);
    const canSplit = (route.kind === 'dm' || route.kind === 'group')
      && allowSplit && !rawSeparate && !route.noReplyQuote;
    const plan = canSplit
      ? planSplitBubbles(bodyText, splitCfg, this.deps.bubbleSplitPauseMs)
      : { chunks: [bodyText], waitsMs: [0], cancelledByThreshold: false };
    const wantSplit = plan.chunks.length >= 2;
    const want = rawSeparate ? 2 : plan.chunks.length;
    if (!canSend()) return failed('未发送：现场已失效');
    const reservation = lane.limits.reserveSend(want, Date.now(), { priority: 'normal', deliveryReserve: 0 });
    if (!reservation.ok) {
      host.log.emit('info', '回复发送受限', {
        event: 'send-limited',
        data: { scope: lane.scope, mode: route.kind, reason: reservation.reason },
      });
      return failed(SEND_BLOCK_TEXT[reservation.reason]);
    }
    const { lease, granted } = reservation;
    const doSplit = wantSplit && granted >= plan.chunks.length;
    if (wantSplit && !doSplit) {
      lease.shrinkTo(1);
      host.log.emit('info', '剩余发送名额不足以拆条，自动合并为单气泡发送', {
        event: 'send-merged',
        data: { scope: lane.scope, mode: route.kind, want: plan.chunks.length, granted },
      });
    }
    const separateMode = rawSeparate && granted >= 2;
    const effectiveImage = rawSeparate && granted < 2 ? undefined : image;
    const effectiveSkipReason = rawSeparate && granted < 2
      ? (skipReason ?? '发送额度仅剩 1 条，已优先发送正文')
      : skipReason;
    const replyToId = route.noReplyQuote ? undefined : route.triggerMsgId;
    try {
      if (doSplit) {
        const rawChunks = plan.chunks;
        const outChunks = await signPlannedChunks(rawChunks, sigCfg, raw => applySignature(raw, sigCfg, {
          isDm: route.kind === 'dm', timezone: ctx.timezone, signal: prepareSignal,
        }));
        const at1 = Date.now();
        if (!canSend()) return failed('未发送：现场已失效');
        const pre1 = lease.canAttempt(at1);
        if (!pre1.ok) return failed(SEND_BLOCK_TEXT[pre1.reason === 'exhausted' ? 'send' : pre1.reason]);
        try { lane.echoes?.markPair(outChunks[0], rawChunks[0], at1); } catch { return failed('未发送：共号回声记录不可用'); }
        lease.beginAttempt(at1);
        const r1 = route.kind === 'dm'
          ? await driver.sendPrivate(route.targetId, outChunks[0], prepareSignal)
          : await driver.send(route.targetId, replyToId, outChunks[0], prepareSignal, undefined, route.mentionTarget);
        if (r1.kind === 'rejected') return failed('发送失败：平台拒绝');
        if (r1.kind === 'unknown') return { text: '发送结果未确认，勿重发' };
        lane.limits.stats.confirmed++;
        try { lane.echoes?.markPair(outChunks[0], rawChunks[0], at1, r1.id); } catch { host.log.warn('仅保留回复摘要'); }
        const c1 = Date.now();
        lane.sent.delete(r1.id);
        lane.sent.set(r1.id, c1);
        if (lane.sent.size > 500) lane.sent.delete(lane.sent.keys().next().value!);
        const b1: Line = {
          id: r1.id, sender: self, label: '你', atMs: Math.floor(c1 / 1000) * 1000,
          parts: [rawChunks[0]], called: false, bot: true, mention: false, intact: true,
        };
        lane.buffer.acceptBotEcho(b1, c1);
        if (lane.hasDelivered) lane.lastDeliveredAtMs = c1;
        if (route.kind === 'group' && ctx.cfg.archive?.enabled) {
          try { this.deps.archive.appendMessage(this.bucket(lane.scope), route.targetId, b1); } catch { /* ignore */ }
        }
        let confirmedCount = 1;
        let partialReason: PartialSendReason | undefined;
        let sleptMs = 0;
        let budgetCut = false;
        for (let i = 1; i < rawChunks.length; i++) {
          const isLast = i === rawChunks.length - 1;
          const w = takeSplitWaitMs(plan.waitsMs[i] ?? 0, sleptMs, splitCfg.maxTotalSec, budgetCut, this.deps.bubbleSplitPauseMs !== undefined);
          sleptMs = w.nextSleptMs;
          budgetCut = w.nextBudgetCut;
          const okPause = w.waitMs > 0 ? await pauseAbortable(w.waitMs, prepareSignal) : canSend();
          if (!okPause || !canSend()) {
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
          try { lane.echoes?.markPair(outI, rawI, atI); } catch { /* ignore */ }
          const rI = route.kind === 'dm'
            ? await driver.sendPrivate(route.targetId, outI, prepareSignal, attachImage?.data)
            : await driver.send(route.targetId, undefined, outI, prepareSignal, attachImage?.data);
          if (rI.kind === 'confirmed') {
            confirmedCount++;
            lane.limits.stats.confirmed++;
            try { lane.echoes?.markPair(outI, rawI, atI, rI.id); } catch { /* ignore */ }
            const cI = Date.now();
            lane.sent.delete(rI.id);
            lane.sent.set(rI.id, cI);
            if (lane.sent.size > 500) lane.sent.delete(lane.sent.keys().next().value!);
            const bI: Line = {
              id: rI.id, sender: self, label: '你', atMs: Math.floor(cI / 1000) * 1000,
              parts: attachImage ? [rawI, '[表情]'] : [rawI], called: false, bot: true, mention: false, intact: !attachImage,
            };
            lane.buffer.acceptBotEcho(bI, cI);
            if (lane.hasDelivered) lane.lastDeliveredAtMs = cI;
            if (route.kind === 'group' && ctx.cfg.archive?.enabled) {
              try { this.deps.archive.appendMessage(this.bucket(lane.scope), route.targetId, bI); } catch { /* ignore */ }
            }
            if (attachImage) {
              const idx = lane.recentStickers.indexOf(attachImage.digest);
              if (idx >= 0) lane.recentStickers.splice(idx, 1);
              lane.recentStickers.push(attachImage.digest);
              if (lane.recentStickers.length > 8) lane.recentStickers.shift();
              lane.textNeeded = stickerGapOf(ctx.cfg.stickers);
              lane.stickerDay.count++;
              this.deps.stickers?.recordUsed(attachImage.digest);
            } else if (isLast && lane.textNeeded) {
              lane.textNeeded--;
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
          lane.limits.notePartial(reason, Date.now());
          host.log.emit('info', '回复仅部分送达', {
            event: 'send-partial',
            data: { scope: lane.scope, mode: route.kind, confirmedCount, totalChunks: rawChunks.length, partialReason: reason },
          });
          const msg = rawChunks.length === 2
            ? `平台已确认发送首条，第二条未送达（${PARTIAL_REASON_LABEL[reason]}）`
            : `平台已确认发送 ${confirmedCount}/${rawChunks.length} 条，后续气泡未送达（${PARTIAL_REASON_LABEL[reason]}）`;
          return { text: msg };
        }
        return { text: sendReceiptText(effectiveImage, sticker, effectiveSkipReason, budgeted.trimmed, false) };
      }
      const outgoing = await applySignature(bodyText, sigCfg, {
        isDm: route.kind === 'dm', timezone: ctx.timezone, signal: prepareSignal,
      });
      const sendAt = Date.now();
      if (!canSend()) return failed('未发送：现场已失效');
      const pre = lease.canAttempt(sendAt);
      if (!pre.ok) return failed(SEND_BLOCK_TEXT[pre.reason === 'exhausted' ? 'send' : pre.reason]);
      try { lane.echoes?.markPair(outgoing, bodyText, sendAt); } catch { return failed('未发送：共号回声记录不可用'); }
      lease.beginAttempt(sendAt);
      if (effectiveImage && !separateMode) {
        const idx = lane.recentStickers.indexOf(effectiveImage.digest);
        if (idx >= 0) lane.recentStickers.splice(idx, 1);
        lane.recentStickers.push(effectiveImage.digest);
        if (lane.recentStickers.length > 8) lane.recentStickers.shift();
        lane.textNeeded = stickerGapOf(ctx.cfg.stickers);
      }
      const receipt = route.kind === 'dm'
        ? await driver.sendPrivate(route.targetId, outgoing, prepareSignal, separateMode ? undefined : effectiveImage?.data)
        : await driver.send(route.targetId, replyToId, outgoing, prepareSignal, separateMode ? undefined : effectiveImage?.data, route.mentionTarget);
      if (receipt.kind === 'rejected') return failed('发送失败：平台拒绝');
      if (receipt.kind === 'unknown') return { text: '发送结果未确认，勿重发' };

      lane.limits.stats.confirmed++;
      try { lane.echoes?.markPair(outgoing, bodyText, sendAt, receipt.id); } catch { host.log.warn('仅保留回复摘要'); }
      if (!route.revoked && this.deps.isOnline()) {
        lane.sent.set(receipt.id, Date.now());
      }
      let separateDelivered = false;
      let partialReason: PartialSendReason | undefined;
      if (separateMode && effectiveImage) {
        if (!canSend()) {
          partialReason = 'cancelled';
        } else {
          const okDelay = await pauseAbortable(this.deps.stickerSeparatePauseMs ?? 220, prepareSignal);
          if (!okDelay || !canSend()) {
            partialReason = 'cancelled';
          } else {
            const step2 = lease.beginAttempt(Date.now());
            if (!step2.ok) {
              partialReason = step2.reason === 'conflict' ? 'conflict' : step2.reason === 'backoff' ? 'backoff' : 'send_limit';
            } else {
              const stickerReceipt = route.kind === 'dm'
                ? await driver.sendPrivateSticker(route.targetId, effectiveImage.data, prepareSignal)
                : await driver.sendSticker(route.targetId, effectiveImage.data, prepareSignal);
              if (stickerReceipt.kind === 'confirmed') {
                separateDelivered = true;
                const idx = lane.recentStickers.indexOf(effectiveImage.digest);
                if (idx >= 0) lane.recentStickers.splice(idx, 1);
                lane.recentStickers.push(effectiveImage.digest);
                if (lane.recentStickers.length > 8) lane.recentStickers.shift();
                lane.textNeeded = stickerGapOf(ctx.cfg.stickers);
                lane.stickerDay.count++;
                this.deps.stickers?.recordUsed(effectiveImage.digest);
                const stickerAt = Date.now();
                lane.sent.delete(stickerReceipt.id);
                lane.sent.set(stickerReceipt.id, stickerAt);
                if (lane.sent.size > 500) lane.sent.delete(lane.sent.keys().next().value!);
                lane.buffer.remove(stickerReceipt.id);
              } else if (stickerReceipt.kind === 'rejected') {
                partialReason = 'platform_rejected';
              } else {
                partialReason = 'unknown_receipt';
              }
            }
          }
        }
      } else if (effectiveImage && !separateMode) {
        lane.stickerDay.count++;
        this.deps.stickers?.recordUsed(effectiveImage.digest);
      }
      const hasDeliveredImage = separateMode ? separateDelivered : !!effectiveImage;
      if (!route.revoked && this.deps.isOnline()) {
        if (!hasDeliveredImage && lane.textNeeded) lane.textNeeded--;
        const confirmed = Date.now();
        lane.sent.delete(receipt.id);
        lane.sent.set(receipt.id, confirmed);
        if (lane.sent.size > 500) lane.sent.delete(lane.sent.keys().next().value!);
        const botLine: Line = {
          id: receipt.id, sender: self, label: '你', atMs: Math.floor(confirmed / 1000) * 1000,
          parts: hasDeliveredImage ? [bodyText, '[表情]'] : [bodyText], called: false, bot: true, mention: false, intact: !hasDeliveredImage,
        };
        lane.buffer.acceptBotEcho(botLine, confirmed);
        if (lane.hasDelivered) lane.lastDeliveredAtMs = confirmed;
        if (route.kind === 'group' && ctx.cfg.archive?.enabled) {
          try { this.deps.archive.appendMessage(this.bucket(lane.scope), route.targetId, botLine); } catch { /* ignore */ }
        }
      }
      if (separateMode && !separateDelivered) {
        const reason = partialReason ?? 'sticker_failed';
        lane.limits.notePartial(reason, Date.now());
        host.log.emit('info', '回复仅部分送达', {
          event: 'send-partial',
          data: { scope: lane.scope, mode: route.kind, partialReason: reason },
        });
      }
      return {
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
  }

  skip(turn: string, reason?: string, signal?: AbortSignal, react?: SkipReact, conflict?: boolean): ToolOutcome {
    const route = this.routes.get(turn);
    if (!route || route.used || route.revoked || !route.delivered || !this.deps.isOnline() || signal?.aborted) {
      return failed('未跳过：没有可用现场');
    }
    route.used = true;
    if (conflict) route.lane.limits.recordConflict(Date.now());
    if (react && route.kind === 'group' && !route.noReplyQuote && route.lane instanceof StandardGroupLane) {
      if (Date.now() - route.lane.lastReactAtMs >= 90_000) {
        route.lane.lastReactAtMs = Date.now();
        void this.deps.driver.setEmojiLike(route.triggerMsgId, SKIP_REACT_EMOJI_ID[react], signal).catch(() => undefined);
      }
    }
    return { text: reason ? `已保持沉默：${reason}` : '已保持沉默' };
  }

  summary(turn: string, range: SummaryRange, signal?: AbortSignal): ToolOutcome {
    const route = this.routes.get(turn);
    if (!route || route.revoked || !route.delivered || !this.deps.isOnline() || signal?.aborted
        || route.kind !== 'group' || !this.deps.ctx.cfg.archive?.enabled) {
      return failed('未查询：本轮未开启群聊摘要或现场已失效');
    }
    try { return { text: this.deps.archive.getDigests(this.bucket(route.lane.scope), range) }; }
    catch { return failed('读取本群摘要失败'); }
  }

  search(
    turn: string,
    opts: { query?: string; speaker?: string; days?: number; limit?: number },
    signal?: AbortSignal,
  ): ToolOutcome {
    const route = this.routes.get(turn);
    if (!route || route.revoked || !route.delivered || !this.deps.isOnline() || signal?.aborted
        || route.kind !== 'group' || !this.deps.ctx.cfg.archive?.enabled) {
      return failed('未检索：本轮未开启群聊流水账或现场已失效');
    }
    try { return { text: this.deps.archive.searchMessages(this.bucket(route.lane.scope), opts) }; }
    catch { return failed('检索本群记录失败'); }
  }

  groupLanes(): StandardGroupLane[] {
    return (this.groups?.lanes() ?? []) as StandardGroupLane[];
  }

  allLanes(): StandardLaneBase[] {
    return [...this.groupLanes(), ...this.dms.values()];
  }

  hasActiveGroupRoute(): boolean {
    return Boolean(this.active && this.active.kind === 'group' && this.active.delivered && !this.active.revoked);
  }

  findLane(kind: 'group' | 'dm', id: string): StandardLaneBase | undefined {
    if (kind === 'dm') return this.dms.get(id);
    return this.groupLanes().find(l => l.group === id);
  }

  busy(): boolean {
    return !!this.active || !!this.preparing || this.allLanes().some(l => l.limits.backoff);
  }

  stats() {
    const lanes = this.allLanes();
    this.prunePending(Date.now());
    return {
      running: this.active ? 1 : 0,
      waiting: this.pendingTotal(),
      peak: this.active ? 1 : 0,
      rejected: this.rejected,
      expired: this.expired,
      errors: this.errors,
      buffered: lanes.reduce((n, l) => n + l.count(), 0),
      listening: this.groupLanes().filter(l => l.listening()).length
        + Array.from(this.dms.values()).filter(d => d.listening()).length,
      routes: this.routes.size,
    };
  }

  usageTotal() {
    const total = { wakes: 0, attempts: 0, confirmed: 0, blocked: 0, pulls: 0 };
    for (const lane of this.allLanes()) {
      const s = lane.usage();
      for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += s[k];
    }
    return total;
  }

  resetAllLimits(): void {
    for (const lane of this.allLanes()) lane.resetLimits();
    this.budget.reset();
  }

  clearAllEchoes(): void {
    for (const lane of this.allLanes()) lane.clearEchoes();
  }

  limitWindows(now = Date.now()) {
    return {
      groups: this.groupLanes().map(l => ({
        id: l.group,
        name: this.deps.channelName('group', l.group),
        listening: l.listening(),
        window: l.sendWindow(now),
      })),
      dms: Array.from(this.dms.values(), d => ({
        id: d.peer,
        name: this.deps.channelName('dm', d.peer),
        listening: d.listening(),
        window: d.sendWindow(now),
      })),
    };
  }

  channels(t: typeof zh) {
    return [
      ...this.groupLanes().map(l => ({
        id: l.group,
        name: this.deps.channelName('group', l.group),
        group: l.group,
        scope: l.scope,
        listening: l.listening(),
        ambientOn: false,
        kind: 'group' as const,
      })),
      ...Array.from(this.dms.values(), d => {
        const fname = this.deps.channelName('dm', d.peer);
        const titled = fname !== d.peer;
        return {
          id: d.peer,
          name: titled ? fname : `${t.dmPrefix} ${d.peer}`,
          group: titled ? `${t.dmPrefix} · ${fname}` : `${t.dmPrefix} ${d.peer}`,
          scope: d.scope,
          listening: d.listening(),
          ambientOn: false,
          kind: 'dm' as const,
        };
      }),
    ];
  }
}
