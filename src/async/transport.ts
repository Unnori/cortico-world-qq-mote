/**
 * §6.6, §5, 演练 3：多单元媒体传输、能力矩阵检测、临时上传副本回收与发送前静默重验闸门。
 *
 * 保证：
 * - 普通图片走普通 image 段（不标 sub_type=1 / '[动画表情]'），严格与表情包分流。
 * - 音视频优先原生，不支持且策略允许时可降级为文件；降级绝不绕过禁文件与去元数据策略。
 * - 单件限额：图片 10 MiB、音频 20 MiB、视频 50 MiB、其他文件 50 MiB，每次最多 4 件。
 * - 远端 OneBot 无共享目录映射时拒绝传本地路径、拒绝开公网链接。
 * - 每次不可逆发送前二次核验群策略/静默/撤销/代次；已发回执 confirmed 不假报撤回。
 * - 分单元回执：confirmed 不补发，rejected 仅退避重试最多额外 2 次，unknown 先对账不盲重。
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Receipt } from '../driver.ts';
import { verifyOutgoingPixels } from './image-sanitize.ts';

export type TransportMediaKind = 'image' | 'audio' | 'video' | 'file';

export const MEDIA_LIMITS = Object.freeze({
  maxAttachments: 4,
  image: 10 * 1024 * 1024,
  audio: 20 * 1024 * 1024,
  video: 50 * 1024 * 1024,
  file: 50 * 1024 * 1024,
});

export interface MediaTransportConfig {
  mode: 'base64_ws' | 'shared_dir' | 'unavailable';
  sharedUploadDir?: string;
  remoteUploadPrefix?: string;
  nativeAudio?: boolean;
  nativeVideo?: boolean;
  allowDowngradeToFile?: boolean;
  isRemoteEndpoint?: boolean;
}

export interface MediaUnitInput {
  unitId: string;
  artifactId?: string;
  kind: TransportMediaKind;
  name: string;
  mime: string;
  bytes: Buffer;
  preserveCustomMetadata?: boolean;
}

export interface UnitDeliveryResult {
  unitId: string;
  artifactId?: string;
  kind: TransportMediaKind;
  status: 'accepted' | 'rejected' | 'unknown' | 'skipped';
  attempts: number;
  messageId?: string;
  degradedToFile?: boolean;
  error?: string;
}

export interface MediaSendDriver {
  sendMediaUnit(params: {
    targetKind: 'group' | 'dm';
    targetId: string;
    mediaKind: TransportMediaKind;
    name: string;
    bytes?: Buffer;
    remoteFilePath?: string;
    replyTo?: string;
    signal?: AbortSignal;
  }): Promise<Receipt>;
}

export function detectTransportCapabilities(cfg: MediaTransportConfig, isIsolated: boolean, negotiated: readonly string[]) {
  const effectiveFileMode: 'base64_ws' | 'shared_dir' | 'unavailable' =
    cfg.isRemoteEndpoint && cfg.mode === 'base64_ws'
      ? 'base64_ws'
      : cfg.mode === 'shared_dir' && cfg.sharedUploadDir && cfg.remoteUploadPrefix
        ? 'shared_dir'
        : cfg.mode === 'base64_ws' && !cfg.isRemoteEndpoint
          ? 'base64_ws'
          : 'unavailable';
  const fileSupported = effectiveFileMode !== 'unavailable';
  const audioSupported = cfg.nativeAudio !== false || (cfg.allowDowngradeToFile === true && fileSupported);
  const videoSupported = cfg.nativeVideo !== false || (cfg.allowDowngradeToFile === true && fileSupported);

  const missingReasons: Record<string, string> = {};
  if (!isIsolated) missingReasons['deferred-delivery'] = '当前为标准或旧版模式，未协商隔离延迟交付能力';
  if (!fileSupported) missingReasons['file-upload'] = '远端接入端未配置共享目录映射，已禁止传输本地路径与公网临时链接';
  if (!negotiated.includes('attachments')) missingReasons['attachments'] = '对端未协商 attachments 扩展能力';
  if (!negotiated.includes('artifact-catalog')) missingReasons['artifact-catalog'] = '对端未协商 artifact-catalog 公共目录能力';

  const side = {
    image: true,
    audio: audioSupported,
    video: videoSupported,
    file: fileSupported,
    fileMode: effectiveFileMode,
    maxBytes: {
      image: MEDIA_LIMITS.image,
      audio: MEDIA_LIMITS.audio,
      video: MEDIA_LIMITS.video,
      file: MEDIA_LIMITS.file,
    },
    maxAttachments: MEDIA_LIMITS.maxAttachments,
  };
  return {
    mode: isIsolated ? 'isolated' as const : 'standard' as const,
    negotiatedCapabilities: [...negotiated],
    missingReasons,
    group: side,
    dm: { ...side },
    remotePathAllowed: false as const,
    tempPublicLinksAllowed: false as const,
  };
}

/** 校验单次附件数量（<=4）与各类型字节边界。 */
export function validateMediaBatch(units: readonly MediaUnitInput[]): { ok: true } | { ok: false; error: string } {
  if (units.length > MEDIA_LIMITS.maxAttachments) {
    return { ok: false, error: `单次附件数量超过上限（${units.length}/${MEDIA_LIMITS.maxAttachments}），请分批发送` };
  }
  for (const u of units) {
    const cap = MEDIA_LIMITS[u.kind];
    if (u.bytes.length > cap) {
      return { ok: false, error: `附件 ${u.name}（${u.kind}）超出大小上限（${u.bytes.length}/${cap} 字节）` };
    }
  }
  return { ok: true };
}

/**
 * 执行多单元媒体发送：
 * - 支持测试暂停钩子 beforePlatformSend（演练 3：暂停在读完副本准备发往平台之前，随后群管发 /静默）。
 * - 共享目录上传使用一次性随机文件名，finally 立即回收。
 * - 仅对明确 rejected 单元重试最多 maxRetries 次（默认 2 次）；unknown 绝不盲重。
 */
export async function sendMediaUnits(params: {
  driver: MediaSendDriver;
  transport: MediaTransportConfig;
  targetKind: 'group' | 'dm';
  targetId: string;
  units: readonly MediaUnitInput[];
  replyTo?: string;
  signal?: AbortSignal;
  maxRetries?: number;
  checkBeforeSend: () => { ok: true; replyTo?: string } | { ok: false; reason: string };
  acquireSendSlot?: () => { ok: true } | { ok: false; reason: string };
  onUnitAttempting?: (unit: UnitDeliveryResult) => void;
  onUnitSettled?: (unit: UnitDeliveryResult) => void;
  beforePlatformSendHook?: (unit: MediaUnitInput) => Promise<void> | void;
}): Promise<{ overall: 'accepted' | 'partial' | 'rejected' | 'unknown' | 'skipped'; results: UnitDeliveryResult[] }> {
  const batchCheck = validateMediaBatch(params.units);
  if (!batchCheck.ok) {
    return {
      overall: 'rejected',
      results: params.units.map(u => ({
        unitId: u.unitId, artifactId: u.artifactId, kind: u.kind, status: 'rejected', attempts: 0, error: batchCheck.error,
      })),
    };
  }

  const maxRetries = params.maxRetries ?? 2;
  const results: UnitDeliveryResult[] = [];
  const caps = detectTransportCapabilities(params.transport, true, ['attachments']);

  for (const unit of params.units) {
    let tempPathToClean: string | undefined;
    try {
      // 真正发送前暂停钩子（演练 3）
      if (params.beforePlatformSendHook) {
        await params.beforePlatformSendHook(unit);
      }
      // 不可逆外发前最后一道核验：静默、禁文件、撤权、代次、取消信号
      if (params.signal?.aborted) {
        results.push({ unitId: unit.unitId, artifactId: unit.artifactId, kind: unit.kind, status: 'skipped', attempts: 0, error: '已取消' });
        continue;
      }
      const pre = params.checkBeforeSend();
      if (!pre.ok) {
        results.push({ unitId: unit.unitId, artifactId: unit.artifactId, kind: unit.kind, status: 'skipped', attempts: 0, error: pre.reason });
        continue;
      }

      let safeBytes: Buffer;
      try {
        safeBytes = await verifyOutgoingPixels(unit.bytes, unit.mime, { preserveCustomMetadata: unit.preserveCustomMetadata });
        if (safeBytes.length > MEDIA_LIMITS[unit.kind]) throw new Error('size');
      } catch {
        results.push({ unitId: unit.unitId, artifactId: unit.artifactId, kind: unit.kind, status: 'rejected', attempts: 0, error: '图片清理复验失败或超限，已阻止发送' });
        continue;
      }
      let sendKind: TransportMediaKind = unit.kind;
      let degradedToFile = false;
      if (unit.kind === 'audio' && params.transport.nativeAudio === false) {
        if (params.transport.allowDowngradeToFile && caps.group.file) {
          sendKind = 'file';
          degradedToFile = true;
        } else {
          results.push({ unitId: unit.unitId, artifactId: unit.artifactId, kind: unit.kind, status: 'rejected', attempts: 0, error: '当前接入端不支持音频发送' });
          continue;
        }
      }
      if (unit.kind === 'video' && params.transport.nativeVideo === false) {
        if (params.transport.allowDowngradeToFile && caps.group.file) {
          sendKind = 'file';
          degradedToFile = true;
        } else {
          results.push({ unitId: unit.unitId, artifactId: unit.artifactId, kind: unit.kind, status: 'rejected', attempts: 0, error: '当前接入端不支持视频发送' });
          continue;
        }
      }
      if (sendKind === 'file' && caps.group.fileMode === 'unavailable') {
        results.push({ unitId: unit.unitId, artifactId: unit.artifactId, kind: unit.kind, status: 'rejected', attempts: 0, error: '远端接入端未配置共享上传目录映射' });
        continue;
      }

      let remoteFilePath: string | undefined;
      if (sendKind === 'file' && caps.group.fileMode === 'shared_dir' && params.transport.sharedUploadDir && params.transport.remoteUploadPrefix) {
        mkdirSync(params.transport.sharedUploadDir, { recursive: true });
        const safeTempName = `upload_${randomUUID().replace(/-/g, '')}_${unit.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
        tempPathToClean = join(params.transport.sharedUploadDir, safeTempName);
        writeFileSync(tempPathToClean, safeBytes, { mode: 0o600 });
        remoteFilePath = `${params.transport.remoteUploadPrefix.replace(/[\\/]+$/, '')}/${safeTempName}`;
      }

      let attempts = 0;
      let finalStatus: UnitDeliveryResult['status'] = 'rejected';
      let msgId: string | undefined;
      let errMsg: string | undefined;

      while (attempts <= maxRetries) {
        // R5: 每次实际尝试（首发 + 每次重试）都必须重验目标/策略并消费有效发送配额槽
        const livePre = params.checkBeforeSend();
        if (!livePre.ok || params.signal?.aborted) {
          finalStatus = 'skipped';
          errMsg = livePre.ok ? '已取消' : livePre.reason;
          break;
        }
        if (params.acquireSendSlot) {
          const slot = params.acquireSendSlot();
          if (!slot.ok) {
            if (attempts === 0) {
              finalStatus = 'skipped';
              errMsg = `发送配额不足，已暂缓（${slot.reason}）`;
            } else {
              errMsg = errMsg ?? `重试发送配额不足（${slot.reason}）`;
            }
            break;
          }
        }
        const effectiveReplyTo = 'replyTo' in livePre ? livePre.replyTo : params.replyTo;
        attempts++;
        params.onUnitAttempting?.({
          unitId: unit.unitId,
          artifactId: unit.artifactId,
          kind: unit.kind,
          status: 'unknown',
          attempts,
        });
        try {
          const receipt = await params.driver.sendMediaUnit({
            targetKind: params.targetKind,
            targetId: params.targetId,
            mediaKind: sendKind,
            name: unit.name,
            bytes: remoteFilePath ? undefined : safeBytes,
            remoteFilePath,
            replyTo: effectiveReplyTo,
            signal: params.signal,
          });
          if (receipt.kind === 'confirmed') {
            finalStatus = 'accepted';
            msgId = receipt.id;
            break;
          }
          if (receipt.kind === 'unknown') {
            // 未知回执严禁盲目重发（C06, C07）
            finalStatus = 'unknown';
            errMsg = '平台回执未知，已停止自动重发并等待对账';
            break;
          }
          // 明确 rejected：允许有限退避重试
          finalStatus = 'rejected';
          errMsg = '平台明确拒绝';
        } catch {
          finalStatus = 'unknown';
          errMsg = '发送异常，回执状态未知，不自动重发';
          break;
        }
      }

      const settledUnit: UnitDeliveryResult = {
        unitId: unit.unitId,
        artifactId: unit.artifactId,
        kind: unit.kind,
        status: finalStatus,
        attempts,
        ...(msgId ? { messageId: msgId } : {}),
        ...(degradedToFile ? { degradedToFile: true } : {}),
        ...(errMsg ? { error: errMsg } : {}),
      };
      params.onUnitSettled?.(settledUnit);
      results.push(settledUnit);
    } finally {
      // 上传临时副本立即回收（F03）
      if (tempPathToClean && existsSync(tempPathToClean)) {
        try { unlinkSync(tempPathToClean); } catch { /* ignore */ }
      }
    }
  }

  const confirmedCount = results.filter(r => r.status === 'accepted').length;
  const skippedCount = results.filter(r => r.status === 'skipped').length;
  const unknownCount = results.filter(r => r.status === 'unknown').length;
  const rejectedCount = results.filter(r => r.status === 'rejected').length;

  let overall: 'accepted' | 'partial' | 'rejected' | 'unknown' | 'skipped';
  if (confirmedCount === results.length) overall = 'accepted';
  else if (confirmedCount > 0) overall = 'partial';
  else if (unknownCount > 0) overall = 'unknown';
  else if (rejectedCount > 0) overall = 'rejected';
  else if (skippedCount === results.length) overall = 'skipped';
  else overall = 'unknown';

  return { overall, results };
}
