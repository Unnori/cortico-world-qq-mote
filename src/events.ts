import type { BlobInput, EventDescribe, WorldHost } from 'cortico/core/types.ts';
import { nowIso } from 'cortico/core/util.ts';
import type { Scene } from './scene.ts';

export const QQMOTE_SCENE = {
  type: 'qqmote.scene',
  trigger: 'flush',
  tags: ['snapshot'],
  description: {
    zh: '被提及、叫名、引用、白名单私聊或旁听时的近期现场，默认最多 80 条（可配 10–100 条）。支持续接时，群内纯呼叫者可在 30 秒内补图或提问，最多自动续接一次。附件至多 4 个、合计 10 MB。',
    en: 'Recent messages (default 80, configurable 10–100) for mentions, names, quotes, allowlisted DMs or ambient turns. Compatible bots can take one follow-up within 30 seconds of a bare group call, from the caller only. Up to 4 attachments, 10 MB total.',
  },
} as const satisfies EventDescribe;

export const QQMOTE_RESULT = {
  type: 'qqmote.result',
  description: {
    zh: '单 Core 临时会话的处理回执与耗时指标。',
    en: 'Receipt and latency metrics for a single-Core temporary turn.',
  },
} as const satisfies EventDescribe;

export function pushScene(
  host: WorldHost,
  timezone: string,
  { text, scene }: Scene,
  receivedAtMs: number,
  triggerKey: string,
  blobs?: BlobInput[],
  senderKey: 'qqmote.group' | 'qqmote.dm' = 'qqmote.group',
) {
  const { type, tags, trigger } = QQMOTE_SCENE;
  return host.pushEvent({
    type, tags, source: 'qqmote', senderKey, origin: 'external',
    ts: nowIso(timezone), text, meta: { scene: { ...scene, receivedAtMs }, triggerKey, deliveryMode:'standard' },
    ...(blobs?.length ? { blobs } : {}),
  }, { trigger });
}
