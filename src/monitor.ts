import type { CognitionResult, EventEnvelope, WorldHost, WorldStreamSocket } from 'cortico/core/types.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { nowIso } from 'cortico/core/util.ts';
import { QQMOTE_RESULT, QQMOTE_SCENE } from './events.ts';
import type { ArchiveStore } from './archive.ts';
import type { ChatLink } from './chat-turn.ts';
import type { PartialSendReason, SendRejectReason } from './limits.ts';
import { isRecord, redact } from './normalize.ts';
import { opaqueId } from './scene.ts';
import { QUEUE_WAIT_MS, TURN_EXEC_MS, type Slot } from './queue.ts';

export const RESULT = QQMOTE_RESULT.type;
export type Outcome = 'running' | 'silent' | 'confirmed' | 'partial' | 'rejected' | 'uncertain' | 'failed' | 'cancelled' | 'interrupted';
export type TurnMode = 'group' | 'dm' | 'ambient';

export interface Summary {
  scope: string;
  mode?: TurnMode;
  run: string;
  cursor: number;
  turn: string;
  ts: string;
  session?: string;
  state: Outcome;
  reason?: 'untrusted' | 'busy' | 'unavailable' | 'incomplete';
  partialReason?: PartialSendReason;
  rejectReason?: SendRejectReason;
  attachments: number;
  mediaSources?: { current: number; quoted: number; linked: number; recent: number };
  calls: number;
  input: number;
  output: number;
  receipts: string[];
  sent?: string;
  failedAtMs?: number;
  elapsedMs?: number;
  followup?: boolean;
  waitMs?: number;
  prepareMs?: number;
  confirmedMs?: number;
  queuedMs?: number;
  providerMs?: number;
  timedOut?: boolean;
  warm?: { id: string; seq: number; kept: boolean };
  warmReset?: boolean;
}

export interface SceneLine {
  ref: string;
  sender: string;
  body: string;
  replyTo?: string;
  repeat?: number;
}

export type MonitorDetail = Summary & {
  text: string;
  isolated?: boolean;
  trigger?: SceneLine;
  context?: SceneLine[];
  archiveReply?: string;
  sameSecond?: string;
};

interface ForkReceipt {
  v: 2;
  ok: boolean;
  session?: string;
  calls: number;
  input: number;
  output: number;
  providerMs: number;
  receipts: string[];
  failedAtMs?: number;
  timedOut?: boolean;
  cancelled?: boolean;
  incomplete?: boolean;
  warm?: { id: string; seq: number; kept: boolean };
  warmReset?: boolean;
}

function parseReceipt(text: string): ForkReceipt | undefined {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return; }
  if (!isRecord(raw) || raw.v !== 2 || typeof raw.ok !== 'boolean'
      || typeof raw.calls !== 'number' || typeof raw.input !== 'number'
      || typeof raw.output !== 'number' || typeof raw.providerMs !== 'number'
      || !Array.isArray(raw.receipts) || !raw.receipts.every(r => typeof r === 'string')) return;
  let warm: { id: string; seq: number; kept: boolean } | undefined;
  if (isRecord(raw.warm) && typeof raw.warm.id === 'string' && raw.warm.id.length > 0
      && typeof raw.warm.seq === 'number' && Number.isSafeInteger(raw.warm.seq) && raw.warm.seq >= 1
      && typeof raw.warm.kept === 'boolean') {
    warm = { id: raw.warm.id, seq: raw.warm.seq, kept: raw.warm.kept };
  }
  return {
    v: 2,
    ok: raw.ok,
    ...(typeof raw.session === 'string' ? { session: raw.session } : {}),
    calls: raw.calls,
    input: raw.input,
    output: raw.output,
    providerMs: raw.providerMs,
    receipts: raw.receipts,
    ...(typeof raw.failedAtMs === 'number' ? { failedAtMs: raw.failedAtMs } : {}),
    ...(raw.timedOut === true ? { timedOut: true } : {}),
    ...(raw.cancelled === true ? { cancelled: true } : {}),
    ...(raw.incomplete === true ? { incomplete: true } : {}),
    ...(warm ? { warm } : {}),
    ...(raw.warmReset === true ? { warmReset: true } : {}),
  };
}

export class Monitor {
  private readonly open = new Map<number, Summary>();
  // The result event links to the rolling local archive without duplicating
  // any message text, platform IDs or tool output in the feed.
  private readonly replies = new WeakMap<Summary, { atMs: number; key: string }>();
  linkReply(trace: Summary, bucket: string, id: string, atMs: number) {
    this.replies.set(trace, { atMs, key: opaqueId(bucket, `${trace.turn}:${id}`) });
  }
  // Per-monitor only. Do not cache message bodies, receipts or private chat details.
  private readonly lastWake = new Map<string, Pick<Summary,'cursor'|'ts'|'state'|'timedOut'>>();
  latestWake(scope:string) {
    let latest=this.lastWake.get(scope);
    for(const trace of this.open.values()){
      if(trace.scope===scope&&trace.mode==='group'&&!trace.followup&&!trace.warmReset&&trace.cursor>(latest?.cursor??-1)){
        const {cursor,ts,state,timedOut}=trace;
        latest={cursor,ts,state,timedOut};
      }
    }
    return latest;
  }
  private readonly clients = new Set<WorldStreamSocket>();

  constructor(private readonly host: WorldHost, private readonly timezone: string) {}

  subscribe(socket: WorldStreamSocket) {
    this.clients.add(socket);
    socket.onClose(() => this.clients.delete(socket));
    socket.send('ready');
  }

  close() {
    for (const client of this.clients) client.close();
    this.clients.clear();
  }

  notify() {
    // 仅发刷新信号，不在 WebSocket 上广播其他群或私聊的正文。
    for (const client of this.clients) client.send('changed');
  }

  private traceFor(event: EventEnvelope, mode?: TurnMode): Summary {
    const scene = event.meta?.scene;
    if (event.source !== 'qqmote' || event.type !== QQMOTE_SCENE.type
        || (event.senderKey !== 'qqmote.group' && event.senderKey !== 'qqmote.dm')
        || !isRecord(scene) || typeof scene.scope !== 'string' || typeof scene.wakeId !== 'string'
        || !event.run || event.contextDelivery !== 'archive-only') throw Error('Missing archive');
    const inferred: TurnMode = mode
      ?? (scene.kind === 'dm' || event.senderKey === 'qqmote.dm' ? 'dm'
        : scene.reason === 'ambient' ? 'ambient' : 'group');
    return {
      scope: scene.scope, mode: inferred, run: event.run, cursor: event.cursor, turn: scene.wakeId,
      ...(scene.reason === 'followup' ? { followup: true } : {}),
      ts: event.ts, state: 'running', attachments: event.blobs?.length ?? 0,
      calls: 0, input: 0, output: 0, receipts: [],
    };
  }

  private async record(trace: Summary) {
    const isolated = !!this.host.store.get(trace.cursor)?.meta?.chat;
    const summary = isolated ? { ...trace, sent: undefined, receipts: [] } : trace;
    await this.host.pushEvent({
      source: 'qqmote', type: RESULT, origin: 'external', ts: nowIso(this.timezone),
      senderKey: `qqmote.g${trace.scope}`, text: trace.state,
      meta: { trace: structuredClone(summary), ...(isolated ? { reply: this.replies.get(trace) ?? null } : {}) },
    }, { deliver: false });
  }

  /** 启动时恢复去重集合并标记中断未结清的现场；兼容旧版单群与单 Core 归档。 */
  async recover(primaryScope: string, accountScope: string, remember: (scope: string, key: string) => void) {
    const unpaired = new Map<number, Summary>();
    let lastFailure = -Infinity;
    const through = this.host.store.latestCursor();
    for (let from = 1; from <= through; from += 2048) {
      const events = this.host.store.range({
        source: 'qqmote', fromCursor: from, toCursor: Math.min(through, from + 2047),
      });
      for (const event of events) {
        if (event.type === QQMOTE_SCENE.type) {
          const scene = event.meta?.scene;
          const key = event.meta?.triggerKey;
          if (!isRecord(scene) || typeof scene.scope !== 'string' || !/^[a-f0-9]{32}$/.test(scene.scope)) {
            throw Error('Archive does not match the configured account and primary group');
          }
          // 新版标准现场把账号放在 scene 内。只有不含账号的旧记录才按主群核对。
          const account = event.meta?.accountScope;
          const legacyPrimary = event.meta?.temporary === true ? event.meta.primaryScope : scene.scope;
          if ((account !== undefined && account !== accountScope)
              || (scene.accountScope !== undefined && scene.accountScope !== accountScope)
              || (account === undefined && scene.accountScope === undefined && legacyPrimary !== primaryScope)) {
            throw Error('Archive does not match the configured account and primary group');
          }
          if (typeof key === 'string') remember(scene.scope, key);
          if (event.meta?.temporary === true) unpaired.set(event.cursor, this.traceFor(event));
        }
        const trace = this.summary(event);
        if (!trace) continue;
        if (unpaired.get(trace.cursor)?.turn === trace.turn) unpaired.delete(trace.cursor);
        if (typeof trace.failedAtMs === 'number') lastFailure = Math.max(lastFailure, trace.failedAtMs);
      }
    }
    for (const trace of unpaired.values()) await this.record({ ...trace, state: 'interrupted' });
    return lastFailure;
  }

  async run(
    event: EventEnvelope,
    slot: Slot,
    active: () => boolean,
    mode: TurnMode,
    execute: (trace: Summary) => Promise<CognitionResult>,
  ): Promise<Summary> {
    const trace = this.traceFor(event, mode);
    const { signal, receivedAtMs, startedAtMs } = slot;
    trace.ts = nowIso(this.timezone, new Date(receivedAtMs));
    trace.queuedMs = slot.queuedMs;
    const scene = event.meta?.scene;
    if (isRecord(scene) && typeof scene.receivedAtMs === 'number') {
      trace.waitMs = Math.max(0, receivedAtMs - scene.receivedAtMs);
      trace.prepareMs = Math.max(0, Date.now() - startedAtMs);
    }
    this.open.set(trace.cursor, trace);
    this.host.log.emit('info', mode === 'dm' ? '私聊现场已归档' : mode === 'ambient' ? '旁听现场已归档' : '群聊现场已归档', {
      event: 'group-start', ev: trace.cursor, data: { scope: trace.scope, mode, attachments: trace.attachments },
    });
    let failed = true;
    let receipt: ForkReceipt | undefined;
    try {
      let result = await execute(trace);
      // 排队后到实际调用之间可能热调低上限。仅明确未受理的请求可在原现场内重试。
      const deadline = receivedAtMs + QUEUE_WAIT_MS;
      let retryMs = 250;
      while ('error' in result && result.error === 'Turn busy' && trace.state === 'running'
          && active() && Date.now() < deadline) {
        try { await delay(Math.min(retryMs, deadline - Date.now()), undefined, { signal }); }
        catch (err) { if (!signal.aborted) throw err; }
        if (!active() || Date.now() >= deadline) break;
        retryMs = Math.min(1000, retryMs * 2);
        result = await execute(trace);
      }
      if ('text' in result) {
        receipt = parseReceipt(result.text);
        if (receipt) {
          if (receipt.session) trace.session = receipt.session;
          trace.calls = receipt.calls;
          trace.input = receipt.input;
          trace.output = receipt.output;
          trace.providerMs = receipt.providerMs;
          trace.receipts = receipt.receipts;
          if (receipt.failedAtMs !== undefined) trace.failedAtMs = receipt.failedAtMs;
          if (receipt.timedOut) trace.timedOut = true;
          if (receipt.incomplete) trace.reason = 'incomplete';
          failed = !receipt.ok || !!receipt.incomplete || receipt.failedAtMs !== undefined;
          if (receipt.warm && !failed) trace.warm = receipt.warm;
          if (receipt.warmReset && !receipt.ok && receipt.calls === 0 && trace.state === 'running') trace.warmReset = true;
        } else if (trace.state === 'running') trace.reason = 'unavailable';
      } else if (trace.state === 'running') {
        trace.reason = result.error === 'Turn busy' ? 'busy'
          : result.error === 'mote-fork: source not in mote.sceneSources' ? 'untrusted' : 'unavailable';
      }
    } finally {
      if (trace.state === 'running') {
        if (!active() || receipt?.cancelled || trace.warmReset) trace.state = 'cancelled';
        else if (failed) trace.state = 'failed';
        else trace.state = 'silent';
      }
      trace.elapsedMs = Math.max(0, Date.now() - receivedAtMs);
      if (trace.state === 'cancelled' && (trace.timedOut
          || (signal.aborted ? signal.reason?.name === 'TimeoutError' : Date.now() - startedAtMs >= TURN_EXEC_MS))) {
        trace.timedOut = true;
      }
      this.open.delete(trace.cursor);
      if(mode==='group'&&!trace.followup&&!trace.warmReset&&trace.cursor>(this.lastWake.get(trace.scope)?.cursor??-1)){
        const {cursor,ts,state,timedOut}=trace;
        this.lastWake.set(trace.scope,{cursor,ts,state,timedOut});
      }
      this.host.log.emit(trace.state === 'failed' ? 'warn' : 'info', '现场处理结束', {
        event: 'group-end', ev: trace.cursor, sess: trace.session,
        data: {
          scope: trace.scope, mode, state: trace.state, calls: trace.calls, reason: trace.reason,
          ...(trace.partialReason ? { partialReason: trace.partialReason } : {}),
          ...(trace.rejectReason ? { rejectReason: trace.rejectReason } : {}),
        },
      });
      await this.record(trace);
      this.notify();
    }
    return trace;
  }

  private summary(event?: EventEnvelope) {
    const trace = event?.meta?.trace;
    if (event?.type !== RESULT || event.source !== 'qqmote' || event.contextDelivery !== 'archive-only'
        || !isRecord(trace) || (trace.run !== event.run && trace.state !== 'interrupted')
        || event.senderKey !== `qqmote.g${trace.scope}`
        || !Number.isSafeInteger(trace.cursor) || typeof trace.turn !== 'string') return;
    return trace as unknown as Summary;
  }

  list(scope: string, before?: number, mode: TurnMode | '' = '') {
    if ((scope && !/^[a-f0-9]{32}$/.test(scope))
        || (before !== undefined && (!Number.isSafeInteger(before) || before <= 0))
        || (mode && mode !== 'group' && mode !== 'dm' && mode !== 'ambient')) throw Error('Invalid filter');
    const matches = (t: Summary) => !t.warmReset
      && (!scope || scope === t.scope)
      && (!mode || (t.mode ?? 'group') === mode);
    const rows: Array<Summary & { result: number }> = [];
    if (!before) {
      for (const t of this.open.values()) {
        if (matches(t)) rows.push({ ...t, result: 0 });
      }
    }
    let toCursor = before === undefined ? undefined : before - 1;
    while (rows.length <= 30) {
      const batch = this.host.store.range({
        source: 'qqmote', senderKey: scope ? `qqmote.g${scope}` : undefined, toCursor, limit: 64,
      });
      for (const event of batch.reverse()) {
        const trace = this.summary(event);
        if (trace && matches(trace)) rows.push({ ...trace, result: event.cursor });
      }
      if (batch.length < 64) break;
      toCursor = batch.at(-1)!.cursor - 1;
    }
    return { rows: rows.slice(0, 30), next: rows.length > 30 ? rows[29].result : null };
  }

  async detail(scope: unknown, result: unknown, current?: { accountScope: string; chat?: ChatLink; archive?: ArchiveStore;
    group?: string; active?: () => boolean }) {
    if (typeof result !== 'number') throw Error('Invalid result');
    const event = this.host.store.get(result);
    const trace = this.summary(event);
    if (!trace || trace.scope !== scope) throw Error('No such receipt');
    const scene = this.host.store.get(trace.cursor);
    const meta = scene?.meta?.scene;
    if (scene?.run !== trace.run || scene.source !== 'qqmote' || scene.type !== QQMOTE_SCENE.type
        || !isRecord(meta) || meta.scope !== scope || meta.wakeId !== trace.turn) throw Error('Missing scene');
    const chat = scene.meta?.chat;
    if (!chat && scene.text !== 'chat-turn/1') return { ...trace, text: scene.text, blobs: scene.blobs ?? [] };

    // Local read-only view, never a history source for cognition. Only project
    // display fields from this exact turn, never the session or identity proof.
    const detail: MonitorDetail = { ...trace, sent: undefined, receipts: [], isolated: true, text: '' };
    if (!current?.chat || !isRecord(chat) || chat.protocol !== 'chat-turn' || chat.v !== 1
        || scene.contextDelivery !== 'archive-only' || scene.origin !== 'external'
        || chat.turn !== trace.turn || chat.account !== current.accountScope || scene.meta?.accountScope !== chat.account
        || !isRecord(chat.conversation) || chat.conversation.id !== trace.scope
        || chat.conversation.kind !== (trace.mode === 'dm' ? 'dm' : 'group')
        || !Array.isArray(chat.actors) || !Array.isArray(chat.messages)) return detail;
    const proof = current.chat.proof();
    if (chat.platform !== proof.platform || chat.instance !== proof.instance
        || (!proof.historyToken && chat.session !== proof.session)) return detail;
    const previous = chat.historyToken !== proof.historyToken;
    const review = trace.mode !== 'dm' && current.chat.archives && current.chat.has('local-detail');
    if (previous && (!review || !current.archive || typeof chat.historyToken !== 'string'
        || !chat.historyToken || trace.warmReset)) return detail;
    if (review && (!current.group || scene.senderKey !== 'qqmote.group'
        || !await current.chat.canReview(trace.scope, trace.cursor, trace.turn) || !current.active?.())) return detail;
    let buckets = [current.chat.bucket(trace.scope)];
    // A reconnect can rotate the World partition even when the Bot token stays the same.
    if (review && current.group && current.archive && (previous || chat.session !== proof.session)) {
      const trigger = chat.messages.at(-1);
      if (!isRecord(trigger) || trigger.kind !== 'live' || trigger.ref !== chat.trigger || trigger.id !== chat.triggerKey
          || trigger.id !== scene.meta?.triggerKey || typeof trigger.id !== 'string' || typeof trigger.atMs !== 'number') return detail;
      const actor = chat.actors.find(a => isRecord(a) && a.ref === trigger.actor);
      if (!isRecord(actor) || typeof actor.local !== 'string') return detail;
      try {
        buckets = current.archive.detailBuckets(current.group, trace.scope, trigger.atMs, trigger.id, trace.mode === 'ambient', actor.local);
      } catch { buckets = []; }
      if (previous && !buckets.length) return detail;
    }

    const actors = new Map<string, string>();
    for (const a of chat.actors) {
      if (isRecord(a) && typeof a.ref === 'string' && /^p\d+$/.test(a.ref) && typeof a.label === 'string') {
        const label = redact(a.label).trim();
        actors.set(a.ref, label ? `${label} · ${a.ref}` : a.ref);
      }
    }
    const context: SceneLine[] = [];
    for (const m of chat.messages) {
      if (!isRecord(m) || typeof m.ref !== 'string' || !/^m\d+$/.test(m.ref) || typeof m.body !== 'string') continue;
      const line: SceneLine = { ref: m.ref, sender: typeof m.actor === 'string' ? actors.get(m.actor) ?? '' : '', body: redact(m.body) };
      if (typeof m.replyTo === 'string' && /^m\d+$/.test(m.replyTo)) line.replyTo = m.replyTo;
      if (m.kind === 'live' && m.ref === chat.trigger && m.id === chat.triggerKey && m.id === scene.meta?.triggerKey) {
        detail.trigger = line;
      } else if (proof.historyToken && (m.kind === 'history' || m.kind === 'repeat'
          || m.kind==='notice' && m.complete===false && line.sender)) {
        if (m.kind === 'repeat') {
          line.sender = '';
          if (typeof m.count === 'number') line.repeat = m.count;
        }
        context.push(line);
      }
    }
    if (!detail.trigger) return detail;
    detail.context = context;
    if (trace.mode === 'dm' || !current.archive || !proof.historyToken
        || (trace.state !== 'confirmed' && trace.state !== 'partial')) return detail;
    const link = event?.meta?.reply;
    try {
      if (isRecord(link) && typeof link.atMs === 'number' && typeof link.key === 'string') {
        const replies: string[] = [];
        for (const bucket of buckets) {
          const text = current.archive.botReplyAt(bucket, link.atMs, trace.turn, link.key);
          if (text) replies.push(text);
        }
        if (replies.length === 1) detail.archiveReply = replies[0];
      } else if (buckets.length === 1 && link === undefined && typeof meta.receivedAtMs === 'number' && typeof trace.confirmedMs === 'number') {
        // Older records have no exact link. A same-second entry is NOT a verified reply.
        const at = Math.floor((meta.receivedAtMs + trace.confirmedMs) / 1000) * 1000;
        detail.sameSecond = current.archive.botReplyAt(buckets[0], at, trace.turn);
      }
    } catch {
      this.host.log.warn('读取本地回复流水账失败');
    }
    return detail;
  }
}
