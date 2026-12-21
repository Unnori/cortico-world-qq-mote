import type { Line } from './normalize.ts';

export interface BurstConfig {
  /** 普通带正文唤醒的短聚窗（捕捉 2 句拆开发送）。 */
  normalMs: number;
  /** 纯 @ 或「在吗」等裸呼叫的扩展等句窗。 */
  bareMs: number;
  /** 从首条唤醒起算的硬截断上限，防止连发无限重置饿死。 */
  maxMs: number;
}

export const DEFAULT_BURST: BurstConfig = {
  normalMs: 800,
  bareMs: 2_600,
  maxMs: 5_500,
};

const GROUP_BARE_RE = /^(?:在吗|在么|在不|在不在|在嘛|出来|出来一下|哈喽|喂|呃|嗯)$/u;
const DM_BARE_RE = /^(?:在吗|在么|在不|在不在|在嘛|喂)$/u;
const STRIP_PUNCT_RE = /[\s,，。\.!！?？~～、…·:：;；"'“”‘’()（）[\]【】]+/gu;

export function resolveBurstConfig(raw?: Partial<BurstConfig>): BurstConfig {
  const normalMs = raw?.normalMs !== undefined ? Math.max(0, Math.min(5_000, Math.trunc(raw.normalMs))) : DEFAULT_BURST.normalMs;
  const bareMs = raw?.bareMs !== undefined ? Math.max(normalMs, Math.min(8_000, Math.trunc(raw.bareMs))) : Math.max(normalMs, DEFAULT_BURST.bareMs);
  const maxMs = raw?.maxMs !== undefined ? Math.max(bareMs, Math.min(15_000, Math.trunc(raw.maxMs))) : Math.max(bareMs, DEFAULT_BURST.maxMs);
  return { normalMs, bareMs, maxMs };
}

export function groupBurstConfig(raw?: Partial<BurstConfig>): BurstConfig {
  const cfg = resolveBurstConfig({ bareMs: 5_000, maxMs: 8_000, ...raw });
  if (raw?.bareMs === 0) cfg.bareMs = 0;
  if (raw?.maxMs !== undefined) {
    cfg.maxMs = Math.min(cfg.maxMs, Math.max(0, Math.trunc(raw.maxMs)));
    cfg.bareMs = Math.min(cfg.bareMs, cfg.maxMs);
  }
  return cfg;
}

/** 判断一条唤醒消息是否为纯呼叫（如仅 "@你" 或 "微尘在吗？"），决定是否延长等下一句实义补充。 */
export function isBareWake(line: Line, wakeWords: string, isDm = false): boolean {
  if (line.media?.length || line.forwards?.length || line.reply) return false;
  let text = line.parts
    .filter((p): p is string => typeof p === 'string')
    .join('')
    .replace(/@(?:你|全体)|\[提及\]/gu, '');
  if (!isDm && wakeWords.trim()) {
    const words = wakeWords.split(/[,，]/).map(s => s.trim()).filter(Boolean);
    for (const word of words) {
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      text = text.replace(new RegExp(escaped, 'giu'), '');
    }
  }
  const residual = text.replace(STRIP_PUNCT_RE, '').trim();
  if (!residual) return !isDm;
  return isDm ? DM_BARE_RE.test(residual) : GROUP_BARE_RE.test(residual);
}

interface BurstState<T> {
  sender: string;
  firstAtMs: number;
  payload: T;
  onFlush: (payload: T) => void;
  timer?: NodeJS.Timeout;
}

/**
 * 按通道微聚合防抖器：
 * - 同一人连发两句（如先 "@猫猫" 再补问题）时合并进同一轮触发并沿用原唤醒权；
 * - 严格服从 firstAtMs + maxMs 硬上限，绝不被连续输入无限推迟；
 * - 不同人唤醒时立即冲刷前一人并开启新人窗口，不丢单。
 */
export class BurstCoalescer<T> {
  private state?: BurstState<T>;

  constructor(private readonly cfg: BurstConfig = DEFAULT_BURST) {}

  active(): boolean {
    return this.state !== undefined;
  }

  awaiting(sender: string): boolean {
    return this.state?.sender === sender;
  }

  private arm(st: BurstState<T>, delayMs: number) {
    if (st.timer) clearTimeout(st.timer);
    if (delayMs <= 0) {
      this.flush();
      return;
    }
    st.timer = setTimeout(() => this.flush(), delayMs);
    st.timer.unref();
  }

  schedule(
    sender: string,
    payload: T,
    opts: { bare: boolean; now: number },
    onFlush: (payload: T) => void,
    mergeSameSender?: (prev: T, next: T) => T,
  ): void {
    const desired = opts.bare ? this.cfg.bareMs : this.cfg.normalMs;
    if (this.state && this.state.sender !== sender) {
      this.flush();
    }
    if (!this.state) {
      const st: BurstState<T> = { sender, firstAtMs: opts.now, payload, onFlush };
      this.state = st;
      this.arm(st, Math.min(desired, this.cfg.maxMs));
      return;
    }
    this.state.payload = mergeSameSender ? mergeSameSender(this.state.payload, payload) : payload;
    this.state.onFlush = onFlush;
    const remaining = Math.max(0, this.state.firstAtMs + this.cfg.maxMs - opts.now);
    this.arm(this.state, Math.min(desired, remaining));
  }

  /** 若同一发送者正在等句窗内发来无 @ 后续补句，吸收合并并缩短到普通短窗后冲刷。 */
  followUp(sender: string, now: number, updater: (prev: T) => T, delay = this.cfg.normalMs): boolean {
    if (!this.state || this.state.sender !== sender) return false;
    this.state.payload = updater(this.state.payload);
    const remaining = Math.max(0, this.state.firstAtMs + this.cfg.maxMs - now);
    this.arm(this.state, Math.min(delay, remaining));
    return true;
  }

  flush(): void {
    const st = this.state;
    if (!st) return;
    if (st.timer) clearTimeout(st.timer);
    this.state = undefined;
    st.onFlush(st.payload);
  }

  cancel(): void {
    if (!this.state) return;
    if (this.state.timer) clearTimeout(this.state.timer);
    this.state = undefined;
  }
}
