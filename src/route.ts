import type { EventEnvelope } from 'cortico/core/types.ts';
import { QQMOTE_SCENE } from './events.ts';
import { isRecord } from './normalize.ts';

export interface Target {
  readonly account: string;
  readonly group: string;
  readonly sender: string;
  readonly message: string;
  readonly turn: string;
  readonly expiresAtMs: number;
  readonly fingerprint?: string;
}

/** pushEvent 返回和结清通知可先后到达，必须指向同一条记录。 */
export class Route {
  readonly target: Target;
  private stamp?: Pick<EventEnvelope, 'run' | 'cursor'>;
  private archived = false;
  private delivered = false;
  private used = false;
  private ended = false;
  private handingOff = false;
  private revoked = false;

  constructor(target: Target, readonly triggerText = '') {
    this.target = Object.freeze({ ...target });
  }

  observe(event: EventEnvelope, kind: 'archived' | 'delivered'): boolean {
    const scene = event.meta?.scene;
    if (this.revoked || this.ended || (kind === 'archived' ? this.archived : this.delivered)
      || event.source !== 'qqmote' || event.type !== QQMOTE_SCENE.type || event.origin !== 'external'
      || !Number.isSafeInteger(event.cursor) || event.cursor < 1
      || event.contextDelivery !== 'deliver' || !event.run || !isRecord(scene) || scene.v !== 1
      || scene.wakeId !== this.target.turn || (this.stamp &&
        (this.stamp.run !== event.run || this.stamp.cursor !== event.cursor))) {
      this.revoke();
      return false;
    }
    this.stamp = { cursor: event.cursor, run: event.run };
    if (kind === 'archived') this.archived = true;
    else this.delivered = true;
    return true;
  }

  /** 在第一个 await 前占用；结果未知也不得再发。 */
  claim(turn: string, now: number): Target | undefined {
    if (this.used || this.revoked || this.ended || !this.delivered || !this.archived
        || turn !== this.target.turn || now >= this.target.expiresAtMs) return;
    this.used = true;
    return this.target;
  }

  revoke(): void { this.revoked = true; }
  isRevoked(): boolean { return this.revoked; }
  pendingCursor(): number | undefined { return this.archived && !this.delivered ? this.stamp?.cursor : undefined; }
  end(): void { if (this.delivered) this.ended = true; }
  beginHandoff(): void { this.handingOff = this.ended && this.archived; }
  canRelease(): boolean { return this.handingOff && !this.revoked; }
}
