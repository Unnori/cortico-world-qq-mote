import { idOf, redact } from './normalize.ts';

export type NoticeKind = 'poke' | 'welcome';

export interface ParsedPokeNotice {
  kind: 'poke';
  scopeKind: 'group' | 'dm';
  targetId: string;
  sender: string;
  action: string;
  timeMs: number;
}

export interface ParsedWelcomeNotice {
  kind: 'welcome';
  group: string;
  userId: string;
  timeMs: number;
}

const DEFAULT_POKE_LINES = ['干嘛拍我呀~', '我在呢！', '别拍啦，脑袋要晕了~'];
const DEFAULT_WELCOME_LINES = ['欢迎 {name} 加入本群！', '欢迎新群友 {name}，进来随便坐~'];

function cleanShort(raw: unknown, maxChars: number, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = redact(raw)
    .replace(/\[CQ:[^\]]*\]/gi, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return [...cleaned].slice(0, maxChars).join('');
}

export function parsePokeNotice(raw: Record<string, unknown>, self: string): ParsedPokeNotice | undefined {
  if (raw.post_type !== 'notice' || raw.notice_type !== 'notify' || raw.sub_type !== 'poke') return;
  if (raw.self_id !== undefined && idOf(raw.self_id) !== self) return;
  const target = idOf(raw.target_id);
  const sender = idOf(raw.user_id ?? raw.sender_id);
  if (!sender || target !== self || sender === self) return;
  const group = idOf(raw.group_id);
  const action = cleanShort(raw.action, 12, '拍了拍');
  const timeMs = Number.isSafeInteger(raw.time) && Number(raw.time) > 0 ? Number(raw.time) * 1000 : Date.now();
  return group
    ? { kind: 'poke', scopeKind: 'group', targetId: group, sender, action, timeMs }
    : { kind: 'poke', scopeKind: 'dm', targetId: sender, sender, action, timeMs };
}

export function parseWelcomeNotice(raw: Record<string, unknown>, self: string): ParsedWelcomeNotice | undefined {
  if (raw.post_type !== 'notice' || raw.notice_type !== 'group_increase') return;
  if (raw.self_id !== undefined && idOf(raw.self_id) !== self) return;
  const group = idOf(raw.group_id);
  const userId = idOf(raw.user_id);
  if (!group || !userId || userId === self) return;
  const timeMs = Number.isSafeInteger(raw.time) && Number(raw.time) > 0 ? Number(raw.time) * 1000 : Date.now();
  return { kind: 'welcome', group, userId, timeMs };
}

export function pickFixedNoticeReply(
  kind: NoticeKind,
  rawLines: string,
  vars: { name?: string; group?: string; action?: string },
  rng: () => number = Math.random,
): string {
  const pool = rawLines
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean);
  const list = pool.length ? pool : (kind === 'poke' ? DEFAULT_POKE_LINES : DEFAULT_WELCOME_LINES);
  const idx = Math.min(list.length - 1, Math.max(0, Math.floor(rng() * list.length)));
  const template = list[idx];
  const name = cleanShort(vars.name, 16, kind === 'welcome' ? '新群友' : '群友');
  const group = cleanShort(vars.group, 24, '本群');
  const action = cleanShort(vars.action, 12, '拍了拍');
  return template
    .replace(/\{\{?name\}?\}/gi, name)
    .replace(/\{\{?group\}?\}/gi, group)
    .replace(/\{\{?action\}?\}/gi, action)
    .trim();
}

/** 按 (scope, kind) 独立管理拍一拍/迎新冷却，防止连戳或批量进群刷屏。 */
export class NoticeCooldown {
  private readonly last = new Map<string, number>();

  allow(scope: string, kind: NoticeKind, cooldownSec: number, nowMs = Date.now()): boolean {
    if (cooldownSec <= 0) {
      this.last.set(`${scope}\0${kind}`, nowMs);
      return true;
    }
    const key = `${scope}\0${kind}`;
    const prev = this.last.get(key) ?? -Infinity;
    if (nowMs - prev < cooldownSec * 1000) return false;
    this.last.set(key, nowMs);
    if (this.last.size > 2048) this.last.delete(this.last.keys().next().value!);
    return true;
  }

  clear() {
    this.last.clear();
  }
}
