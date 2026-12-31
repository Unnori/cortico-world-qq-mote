import { createHash } from 'node:crypto';
import type { Line } from './normalize.ts';

export interface RepeatView {
  head: string;
  count: number;
  from: number;
  to: number;
  status: 'pending' | 'merged' | 'released';
}

interface Candidate extends RepeatView {
  key: string;
  firstSender?: string;
  gap: boolean;
}

export function repeatKey(text: string): string {
  return createHash('sha256').update(text.trim()).digest('hex');
}

function keyOf(line: Line): string | undefined {
  if (line.bot || line.shared || line.ignored || line.peerBot || line.reply
    || line.called || line.mention || line.media?.length || line.forwards?.length
    || line.parts.some(p => typeof p !== 'string' || p === '@全体')) return;
  if (!line.intact) return line.originalTextKey;
  const text = line.parts.join('').trim();
  if (!text || /^\[(?:图片|语音|视频|表情|文件|转发|卡片|其他消息)\]$/u.test(text)) return;
  return repeatKey(text);
}

/** 最多两种交替正文。缓冲行共享段状态，成段后无需保存参与者或全部行号。 */
export class Repetitions {
  private tail: Candidate[];

  constructor(saved?: string) {
    this.tail = saved ? JSON.parse(saved) : [];
  }

  save() { return JSON.stringify(this.tail); }
  find(head: string) { return this.tail.find(t => t.head === head); }
  pendingHeads() { return this.tail.filter(t => t.status === 'pending').map(t => t.head); }

  forget(msgId: string): boolean {
    const before = this.tail.length;
    this.tail = this.tail.filter(t => {
      if (t.head !== msgId) return true;
      if (t.status === 'pending') t.status = 'released';
      return false;
    });
    return this.tail.length !== before;
  }

  prune(cutoff: number) {
    this.tail = this.tail.filter(t => {
      if (t.from >= cutoff) return true;
      if (t.status === 'pending') t.status = 'released';
      return false;
    });
  }

  accept(line: Line, sender: string, eligible = true) {
    const key = eligible ? keyOf(line) : undefined;
    let match = this.tail.find(t => t.key === key);
    const discard = (t: Candidate) => {
      if (t.status === 'pending') t.status = 'released';
      return false;
    };
    this.tail = this.tail.filter(t => {
      if (t === match) return true;
      if (t.gap || match?.status === 'merged') return discard(t);
      t.gap = true;
      return true;
    });
    if (!key) return;
    if (!match) {
      match = {
        key, head: line.id, from: line.atMs, to: line.atMs, count: 0,
        status: 'pending', firstSender: sender, gap: false,
      };
      this.tail.push(match);
    }
    match.gap = false;
    match.count++;
    match.to = line.atMs;
    if (match.firstSender !== sender) delete match.firstSender;
    const formed = match.status === 'pending' && match.count >= 3 && !match.firstSender;
    if (formed) {
      match.status = 'merged';
      this.tail = this.tail.filter(t => t === match || discard(t));
    }
    line.repeat = match;
    return { head: match.head, count: match.count, merged: match.status === 'merged', formed };
  }
}

export function repeatLabel(count: number) {
  return `[群体复读×${count}]`;
}
