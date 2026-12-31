import { BurstCoalescer, isBareWake, type BurstConfig } from './burst.ts';
import { ordinaryImage } from './media.ts';
import type { Line, Reason } from './normalize.ts';
import type { SceneBuffer } from './scene.ts';

const WINDOW = 30_000, DELIVERY_WINDOW = 35_000, DELIVERY_SCAN_CAP = 4, CAPTION = 2_500;

export interface GroupRequest {
  line: Line;
  reason: Reason;
  triggerKey: string;
  receivedAtMs: number;
  history: readonly Line[];
  linked: Line[];
  turnLines?: Line[];
  recent?: Line;
  quote?: Line;
  answer?: Line;
  imageOnly?: boolean;
}

type Submit = (request: GroupRequest) => void;
interface Focus {
  first: GroupRequest;
  until: number;
  phase: 'waiting' | 'queued' | 'running' | 'finished' | 'scheduled';
  submit: Submit;
  deliveryAnchored?: boolean;
  scanLeft?: number;
  next?: GroupRequest;
  due?: number;
  cap?: number;
  timer?: NodeJS.Timeout;
  media?: ReadonlySet<string>;
}

function body(line: Line) {
  return line.parts.filter((p): p is string => typeof p === 'string').join('')
    .replace(/\[(图片|表情(?::[^\]]{1,20})?|语音|视频|文件|转发|卡片|截断|其他消息)\]/gu, '').trim();
}

function imageOnly(row: Line) {
  return ordinaryImage(row) && !/[\p{L}\p{N}]/u.test(body(row));
}

function supplement(req: GroupRequest, line: Line, key: string) {
  req.linked.push(line);
  req.line = line;
  req.triggerKey = key;
  if (req.imageOnly && !imageOnly(line)) req.imageOnly = false;
}

/** 每个群通道独立拥有；只在开始异步准备前冻结，队列中不重置截止时间。 */
export class GroupTurns {
  private readonly burst: BurstCoalescer<GroupRequest>;
  private focus?: Focus;

  constructor(private readonly cfg: BurstConfig, private readonly support: boolean | (()=>boolean),
    private readonly dropQueued?: () => void) {
    this.burst = new BurstCoalescer(cfg);
  }

  active() { return this.burst.active(); }
  private get supported() { return typeof this.support==='function'?this.support():this.support; }

  private release() {
    if (this.focus?.timer) clearTimeout(this.focus.timer);
    if (this.focus?.phase === 'scheduled') this.dropQueued?.();
    this.focus = undefined;
  }

  cancel() {
    this.burst.cancel();
    this.release();
  }

  start(buffer: SceneBuffer, line: Line, reason: Reason, key: string, words: string,
    quote: Line | undefined, submit: Submit) {
    const now = performance.now();
    const bare = !line.shared && isBareWake(line, words) && line.parts.every(p => typeof p === 'string' && p !== '@全体');
    const req: GroupRequest = {
      line, reason, triggerKey: key, receivedAtMs: Date.now(), linked: [line], history: [], quote,
      recent: buffer.recentOwnImage(line, ordinaryImage),
    };
    if (!this.burst.awaiting(line.sender)) {
      this.burst.flush();
      const prev = this.focus;
      if (prev && prev.next && prev.phase === 'finished') {
        if (prev.timer) clearTimeout(prev.timer);
        prev.phase = 'scheduled';
        prev.submit(prev.next);
        this.focus = undefined;
      } else if (prev && prev.phase === 'scheduled' && prev.deliveryAnchored) {
        // 保留已入队的交付锚定追问任务，避免其他群友 @ 直接吞掉前一人已成形的追问。
        if (prev.timer) clearTimeout(prev.timer);
        this.focus = undefined;
      } else {
        this.release();
      }
      if (bare && this.cfg.bareMs > 0) {
        this.focus = { first: req, until: now + WINDOW, phase: 'waiting', submit };
      }
    }
    this.burst.schedule(line.sender, req, { bare, now }, merged => {
      merged.history = buffer.before(merged.line);
      if (this.focus?.first === merged) {
        this.focus.phase = 'queued';
        this.expire(this.focus);
      }
      submit(merged);
    }, (prev, next) => {
      supplement(prev, next.line, next.triggerKey);
      if (next.line.reply) prev.quote = next.quote;
      return prev;
    });
  }

  accepts(line: Line, media: boolean) {
    if (line.shared || line.ignored || line.bot || line.peerBot || line.mention || line.called
      || line.parts.some(p => typeof p !== 'string' || p === '@全体' || p === '[提及]')) return false;
    const text = body(line);
    const image = media && ordinaryImage(line);
    if (this.burst.awaiting(line.sender)) {
      return !line.reply && (image || !!line.forwards?.length
        || !!line.media?.some(m => m.type !== 'image') || /[\p{L}\p{N}]/u.test(text));
    }
    const f = this.focus, now = performance.now();
    if (!f || f.first.line.sender !== line.sender || now >= f.until
      || f.phase === 'waiting' || (!this.supported && f.phase !== 'queued')) return false;
    if (line.reply && (!f.deliveryAnchored || line.reply !== f.first.answer?.id)) return false;
    return image || (line.intact && /[\p{L}\p{N}]/u.test(text));
  }

  /** 在普通群聊回复成功确认发出后，为原触发者开启交付锚定有界不续期追听窗（35s / 最多扫 4 条）。 */
  onReplyDelivered(req: GroupRequest, answer: Line, submit: Submit) {
    if (!this.supported || req.reason === 'followup' || req.reason === 'ambient' || req.line.noReplyQuote) return;
    if (req.line.shared || req.line.ignored || req.line.bot) return;
    if (this.focus?.first === req) return;
    if (this.focus?.phase === 'finished' || this.focus?.phase === 'scheduled') return;
    const now = performance.now();
    const f: Focus = {
      first: req, until: now + DELIVERY_WINDOW, phase: 'finished', submit,
      deliveryAnchored: true, scanLeft: DELIVERY_SCAN_CAP,
    };
    this.focus = f;
    this.expire(f);
  }

  /** Other speakers consume the scan budget; short acknowledgements never close the window. */
  observeGroupLine(line: Line) {
    const f = this.focus;
    if (!f || !f.deliveryAnchored || f.next) return;
    if (line.bot) return;
    if (line.sender === f.first.line.sender) return;
    f.scanLeft = (f.scanLeft ?? DELIVERY_SCAN_CAP) - 1;
    if (f.scanLeft <= 0) this.release();
  }

  /** 撤回消息命中等待聚窗或未入队追问时立即撤单，防止对已消失消息发出回复。 */
  cancelByMessage(msgId: string): boolean {
    let hit = false;
    if (this.burst.active()) {
      const f = this.focus;
      if (f && f.first.linked.some(l => l.id === msgId)) {
        this.burst.cancel();
        this.release();
        return true;
      }
    }
    const f = this.focus;
    if (f?.next && f.next.linked.some(l => l.id === msgId)) {
      this.release();
      hit = true;
    } else if (f && f.first.linked.some(l => l.id === msgId) && (f.phase === 'waiting' || f.phase === 'queued')) {
      this.release();
      hit = true;
    }
    return hit;
  }

  add(buffer: SceneBuffer, line: Line, key: string) {
    const now = performance.now(), f = this.focus;
    const delay = ordinaryImage(line) && f ? CAPTION : this.cfg.normalMs;
    if (this.burst.followUp(line.sender, now, req => {
      supplement(req, line, key);
      return req;
    }, delay)) return;
    if (!f) return;
    if (f.phase === 'queued') {
      supplement(f.first, line, key);
      return;
    }
    if (!f.next) {
      f.next = { line, triggerKey: key, receivedAtMs: Date.now(), reason: 'followup',
        linked: [line], history: buffer.before(line), imageOnly: imageOnly(line) };
      f.cap = Math.min(f.until, now + 5_000);
    } else supplement(f.next, line, key);
    if (f.phase === 'scheduled') return;
    f.due = Math.min(f.cap!, now + delay);
    this.arm(f);
  }

  private expire(f: Focus) {
    if (f.timer) clearTimeout(f.timer);
    f.timer = setTimeout(() => {
      if (this.focus === f && !f.next) this.release();
    }, Math.max(0, Math.ceil(f.until - performance.now())));
    f.timer.unref();
  }

  private arm(f: Focus) {
    if (f.timer) clearTimeout(f.timer);
    if (f.phase !== 'finished' || !f.next) return;
    const next = f.next;
    f.timer = setTimeout(() => {
      if (this.focus !== f) return;
      f.phase = 'scheduled';
      // 定时器只决定何时入队；实际取图在出队时确定，以免漏掉排队期间的补充。
      f.timer = setTimeout(() => {
        if (this.focus === f) this.release();
      }, Math.max(0, next.receivedAtMs + WINDOW - Date.now()));
      f.timer.unref();
      f.submit(next);
    }, Math.max(0, f.due! - performance.now()));
    f.timer.unref();
  }

  freeze(req: GroupRequest, buffer: SceneBuffer) {
    req.turnLines = [...req.linked];
    if (req.reason === 'followup') {
      const f = this.focus;
      if (f?.next !== req) return false;
      if (f.timer) clearTimeout(f.timer);
      const fresh = req.linked.some(ordinaryImage);
      const context = f.first.linked.filter(r => !ordinaryImage(r) || (!fresh && f.media?.has(r.id)));
      if (!fresh && f.first.recent && f.media?.has(f.first.recent.id)) req.recent = f.first.recent;
      if (f.first.answer && !req.history.some(r => r.id === f.first.answer?.id)) {
        req.history = [...req.history, f.first.answer];
      }
      req.linked.unshift(...context);
      this.focus = undefined;
    } else if (this.focus?.first === req) {
      if (this.supported) this.focus.phase = 'running';
      else this.release();
    }
    const linked = new Set(req.linked.map(l => l.id));
    const quote = [...req.linked].reverse().find(l => !!l.reply)?.reply;
    const recent = req.recent && (req.reason === 'followup' || !buffer.mediaConsumed(req.recent))
      && !req.linked.some(ordinaryImage) ? req.recent : undefined;
    const history = [...req.history];
    const ids = new Set(history.map(l => l.id));
    for (const row of [...(recent ? [recent] : []), ...req.linked]) {
      if (!ids.has(row.id) && row.id !== req.line.id) history.push(row);
    }
    req.line = { ...req.line, groupContext: { linked, quote, recent: recent?.id } };
    req.history = req.quote && (req.quote.bot || !ids.has(req.quote.id))
      ? buffer.withQuote({ ...req.line, reply: quote }, history, req.quote, Date.now()) : history;
    return true;
  }

  finish(req: GroupRequest, ok: boolean, media?: ReadonlySet<string>) {
    const f = this.focus;
    if (!f) return;
    if (f.next === req && !ok) return this.release();
    if (f.first !== req) return;
    if (!ok || !this.supported) return this.release();
    f.phase = 'finished';
    f.media = media;
    if (f.next) this.arm(f);
    else this.expire(f);
  }
}
