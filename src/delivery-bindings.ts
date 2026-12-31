/**
 * 轻量异步交付绑定存储（纯 JSON 原子写，无 SQLite）：
 * 仅保留活跃的账号/群代次、发起者与触发消息撤回状态，替代原 policy.sqlite。
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface DeliveryBindingRecord {
  bindingId: string;
  account: string;
  identityEpoch: number;
  conversationKind: 'group' | 'dm';
  conversationId: string;
  opaqueConvId?: string;
  opaqueActorId?: string;
  opaqueTriggerId?: string;
  requesterUserId: string;
  triggerMsgId: string;
  triggerVersion: number;
  triggerRecalled: boolean;
  taskId: string;
  requiresAttachment: boolean;
  createdAtMs: number;
  expiresAtMs: number;
  revoked: boolean;
  revokeReason?: string;
}

interface PersistedState {
  accountEpochs: Record<string, number>;
  roomEpochs: Record<string, number>;
  bindings: Record<string, DeliveryBindingRecord>;
}

const RETENTION_PRUNE_MS = 7 * 24 * 60 * 60_000;

export class DeliveryBindingsStore {
  readonly filePath: string;
  private state: PersistedState = { accountEpochs: {}, roomEpochs: {}, bindings: {} };

  constructor(dataDir: string) {
    const dir = join(dataDir, 'qqmote');
    mkdirSync(dir, { recursive: true });
    this.filePath = join(dir, 'delivery-bindings.json');
    this.load();
  }

  private load(): void {
    if (!existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<PersistedState>;
      this.state = {
        accountEpochs: parsed.accountEpochs && typeof parsed.accountEpochs === 'object' ? { ...parsed.accountEpochs } : {},
        roomEpochs: parsed.roomEpochs && typeof parsed.roomEpochs === 'object' ? { ...parsed.roomEpochs } : {},
        bindings: parsed.bindings && typeof parsed.bindings === 'object' ? { ...parsed.bindings } : {},
      };
    } catch {
      this.state = { accountEpochs: {}, roomEpochs: {}, bindings: {} };
    }
  }

  private save(nowMs = Date.now()): void {
    const cutoff = nowMs - RETENTION_PRUNE_MS;
    for (const [id, b] of Object.entries(this.state.bindings)) {
      if ((b.revoked || b.expiresAtMs < cutoff) && b.createdAtMs < cutoff) {
        delete this.state.bindings[id];
      }
    }
    const tmp = `${this.filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state), 'utf8');
    renameSync(tmp, this.filePath);
  }

  private roomKey(account: string, groupId: string): string {
    return `${account}\0${groupId}`;
  }

  getIdentityEpoch(account: string, groupId?: string): number {
    const acct = this.state.accountEpochs[account] ?? 1;
    if (!groupId) return acct;
    const room = this.state.roomEpochs[this.roomKey(account, groupId)] ?? acct;
    return Math.max(acct, room);
  }

  revokeAccountOrGroup(account: string, groupId?: string, reason = 'identity_changed', nowMs = Date.now()): number {
    const next = this.getIdentityEpoch(account, groupId) + 1;
    if (!groupId) {
      this.state.accountEpochs[account] = next;
      for (const b of Object.values(this.state.bindings)) {
        if (b.account === account && !b.revoked) {
          b.revoked = true;
          b.revokeReason = reason;
        }
      }
    } else {
      this.state.roomEpochs[this.roomKey(account, groupId)] = next;
      for (const b of Object.values(this.state.bindings)) {
        if (b.account === account && b.conversationId === groupId && !b.revoked) {
          b.revoked = true;
          b.revokeReason = reason;
        }
      }
    }
    this.save(nowMs);
    return next;
  }

  registerBinding(input: {
    account: string;
    conversationKind: 'group' | 'dm';
    conversationId: string;
    opaqueConvId?: string;
    opaqueActorId?: string;
    opaqueTriggerId?: string;
    requesterUserId: string;
    triggerMsgId: string;
    triggerVersion: number;
    taskId: string;
    requiresAttachment: boolean;
    ttlMs: number;
    nowMs?: number;
  }): DeliveryBindingRecord {
    const nowMs = input.nowMs ?? Date.now();
    const identityEpoch = this.getIdentityEpoch(input.account, input.conversationKind === 'group' ? input.conversationId : undefined);
    const rec: DeliveryBindingRecord = {
      bindingId: `bnd_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
      account: input.account,
      identityEpoch,
      conversationKind: input.conversationKind,
      conversationId: input.conversationId,
      opaqueConvId: input.opaqueConvId,
      opaqueActorId: input.opaqueActorId,
      opaqueTriggerId: input.opaqueTriggerId,
      requesterUserId: input.requesterUserId,
      triggerMsgId: input.triggerMsgId,
      triggerVersion: input.triggerVersion,
      triggerRecalled: false,
      taskId: input.taskId,
      requiresAttachment: input.requiresAttachment,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + Math.max(1_000, input.ttlMs),
      revoked: false,
    };
    this.state.bindings[rec.bindingId] = rec;
    this.save(nowMs);
    return rec;
  }

  getBinding(bindingId: string): DeliveryBindingRecord | undefined {
    const b = this.state.bindings[bindingId];
    return b ? { ...b } : undefined;
  }

  revokeBinding(bindingId: string, reason = 'revoked'): void {
    const b = this.state.bindings[bindingId];
    if (!b || b.revoked) return;
    b.revoked = true;
    b.revokeReason = reason;
    this.save();
  }

  freezeMemberBindingsInGroup(groupId: string, userId: string): void {
    let changed = false;
    for (const b of Object.values(this.state.bindings)) {
      if (b.conversationKind === 'group' && b.conversationId === groupId && b.requesterUserId === userId && !b.revoked) {
        b.revoked = true;
        b.revokeReason = 'member_left_group';
        changed = true;
      }
    }
    if (changed) this.save();
  }

  markMessageRecalled(conversationId: string, messageId: string, conversationKind?: 'group' | 'dm'): void {
    let changed = false;
    for (const b of Object.values(this.state.bindings)) {
      if (b.conversationId === conversationId && b.triggerMsgId === messageId
          && (!conversationKind || b.conversationKind === conversationKind) && !b.triggerRecalled) {
        b.triggerRecalled = true;
        changed = true;
      }
    }
    if (changed) this.save();
  }

  hasActiveBindingsInRoom(conversationKind: 'group' | 'dm', conversationId: string, nowMs = Date.now()): boolean {
    for (const b of Object.values(this.state.bindings)) {
      if (b.conversationKind === conversationKind && b.conversationId === conversationId && !b.revoked && b.expiresAtMs > nowMs) {
        return true;
      }
    }
    return false;
  }

  close(): void {
    // Pure JSON store writes synchronously; nothing to close.
  }
}
