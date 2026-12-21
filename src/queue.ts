import type { Line } from './normalize.ts';

// 阶段超时解耦：排队等待最长 30s，出队执行阶段（补史、图片转码、模型推理与发送确认）独立享有 90s 预算。
export const QUEUE_WAIT_MS = 30_000;
export const TURN_EXEC_MS = 90_000;
export const TURN_MS = TURN_EXEC_MS;
export const DEFAULT_MAX_SLOTS = 3;
const MAX_PENDING_PER_SCOPE = 2;
const MAX_PENDING_TOTAL = 16;

export interface Slot {
  index: number;
  signal: AbortSignal;
  receivedAtMs: number;
  startedAtMs: number;
  queuedMs: number;
}

export interface Job {
  followup?: boolean;
  triggerKey?: string;
  scope: string;
  sender: string;
  receivedAtMs: number;
  priority?: 'normal' | 'ambient';
  supplement(rows: readonly Line[]): void;
  run(slot: Slot): Promise<void>;
}

export class TurnQueue {
  private maxSlots: number;
  private probing = false;
  private refreshTimer?: NodeJS.Timeout;
  private readonly active = new Map<string, { index: number; priority: 'normal' | 'ambient'; triggerKey?: string; controller: AbortController; done: Promise<void> }>();
  private readonly pending = new Map<string, Job[]>();
  private closed = false;
  private peak = 0;
  private rejected = 0;
  private expired = 0;
  private errors = 0;

  constructor(
    private readonly report: () => void,
    private readonly changed: () => void,
    maxSlots = DEFAULT_MAX_SLOTS,
    private readonly readSlots?: () => Promise<number | undefined>,
  ) {
    this.maxSlots = Math.max(1, Math.min(8, Math.trunc(maxSlots) || DEFAULT_MAX_SLOTS));
  }

  get capacity() { return this.maxSlots; }

  private pendingCount(): number {
    let total = 0;
    for (const list of this.pending.values()) total += list.length;
    return total;
  }

  busy(scope: string): boolean {
    this.prune();
    return this.active.has(scope) || (this.pending.get(scope)?.length ?? 0) > 0;
  }

  add(job: Job): boolean {
    if (this.closed) return false;
    this.prune();
    const isAmbient = job.priority === 'ambient';
    const list = this.pending.get(job.scope) ?? [];
    if (job.followup && list.some(prior => prior.priority !== 'ambient')) return false;
    if (isAmbient && (this.active.has(job.scope) || list.length > 0)) return false;

    const sameIdx = list.findIndex(prior => prior.priority === 'ambient' || prior.sender === job.sender);
    if (sameIdx >= 0) {
      // 同人重复触发或以直唤顶替待执行旁听：原地更新最新触发，不额外占排队槽。
      list[sameIdx] = job;
      this.pending.set(job.scope, list);
    } else {
      if (list.length >= MAX_PENDING_PER_SCOPE || this.pendingCount() >= MAX_PENDING_TOTAL) {
        this.rejected++;
        return false;
      }
      list.push(job);
      this.pending.set(job.scope, list);
    }
    // 同群收到直唤时，若当前正在跑的是低优先级旁听轮，立即优雅取消让直唤优先上场。
    const running = this.active.get(job.scope);
    if (!isAmbient && running?.priority === 'ambient') {
      running.controller.abort(new DOMException('Preempted by direct wake', 'AbortError'));
    }
    this.pump();
    this.changed();
    return true;
  }

  supplement(scope: string, rows: readonly Line[]) {
    const list = this.pending.get(scope);
    if (!list) return;
    for (const job of list) job.supplement(rows);
  }

  dropFollowup(scope: string) {
    const list = this.pending.get(scope);
    if (!list?.some(j => j.followup)) return;
    const rest = list.filter(j => !j.followup);
    if (rest.length) this.pending.set(scope, rest);
    else this.pending.delete(scope);
    this.changed();
  }

  cancelByTrigger(scope: string, triggerKey: string): boolean {
    let hit = false;
    const list = this.pending.get(scope);
    if (list) {
      const rest = list.filter(j => j.triggerKey !== triggerKey);
      if (rest.length !== list.length) {
        hit = true;
        if (rest.length) this.pending.set(scope, rest);
        else this.pending.delete(scope);
      }
    }
    const running = this.active.get(scope);
    if (running && running.triggerKey === triggerKey) {
      running.controller.abort(new DOMException('Trigger recalled', 'AbortError'));
      hit = true;
    }
    if (hit) this.changed();
    return hit;
  }

  private prune() {
    const now = Date.now();
    for (const [scope, list] of this.pending) {
      let write = 0;
      for (const job of list) {
        if (job.receivedAtMs + QUEUE_WAIT_MS > now) {
          list[write++] = job;
        } else {
          this.expired++;
        }
      }
      list.length = write;
      if (!list.length) this.pending.delete(scope);
    }
  }

  private pump() {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = undefined;
    if (this.closed || this.probing || !this.pending.size) return;
    if (!this.readSlots) return this.dispatch();
    // 调低上限只让在途任务自然结束；仍有跨群积压时也能感知调高，无需等待下一条消息。
    this.probing = true;
    void this.readSlots().then(slots => {
      if (slots !== undefined && Number.isInteger(slots) && slots >= 1 && slots <= 8) this.maxSlots = slots;
    }, this.report).finally(() => {
      this.probing = false;
      if (this.closed) return;
      const waiting = this.pendingCount();
      this.prune();
      this.dispatch();
      if (this.pendingCount() !== waiting) this.changed();
      if ([...this.pending.keys()].some(scope => !this.active.has(scope))) {
        this.refreshTimer = setTimeout(() => this.pump(), 1_000);
        this.refreshTimer.unref();
      }
    });
  }

  private dispatch() {
    for (const [scope, list] of this.pending) {
      if (this.closed || this.active.size >= this.maxSlots) return;
      if (this.active.has(scope)) continue;
      let job: Job | undefined;
      while (list.length) {
        const candidate = list.shift()!;
        const queuedMs = Math.max(0, Date.now() - candidate.receivedAtMs);
        if (queuedMs >= QUEUE_WAIT_MS) {
          this.expired++;
          continue;
        }
        job = candidate;
        break;
      }
      if (!list.length) this.pending.delete(scope);
      if (!job) continue;
      const startedAtMs = Date.now();
      const queuedMs = Math.max(0, startedAtMs - job.receivedAtMs);
      const used = new Set([...this.active.values()].map(a => a.index));
      let index = 0;
      while (used.has(index) && index < this.maxSlots) index++;
      const controller = new AbortController();
      const clock = setTimeout(() => controller.abort(new DOMException('Turn expired', 'TimeoutError')), TURN_EXEC_MS);
      clock.unref();
      const chosen = job;
      const done = Promise.resolve().then(() => {
        if (!controller.signal.aborted) {
          return chosen.run({ index, signal: controller.signal, receivedAtMs: chosen.receivedAtMs, startedAtMs, queuedMs });
        }
      }).catch(() => {
        this.errors++;
        this.report();
      }).finally(() => {
        clearTimeout(clock);
        controller.abort();
        this.active.delete(scope);
        this.pump();
        this.changed();
      });
      this.active.set(scope, { index, priority: chosen.priority === 'ambient' ? 'ambient' : 'normal', triggerKey: chosen.triggerKey, controller, done });
      this.peak = Math.max(this.peak, this.active.size);
    }
  }

  cancel(scope: string) {
    this.pending.delete(scope);
    this.active.get(scope)?.controller.abort();
    this.changed();
  }

  revoke(keepActiveScope?:string) {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = undefined;
    this.pending.clear();
    for (const [scope,{ controller }] of this.active) if(scope!==keepActiveScope) controller.abort();
    this.changed();
  }

  async stop() {
    this.closed = true;
    this.revoke();
    await Promise.all([...this.active.values()].map(item => item.done));
  }

  stats() {
    this.prune();
    return {
      running: this.active.size, waiting: this.pendingCount(), peak: this.peak,
      rejected: this.rejected, expired: this.expired, errors: this.errors,
    };
  }
}
