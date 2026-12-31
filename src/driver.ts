import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { idOf, isRecord, normalize, redact, type Line } from './normalize.ts';
import { formatFaceSegment, formatMfaceSegment } from './qface-map.ts';

type Frame = Record<string, unknown>;
export type Receipt = { kind: 'confirmed'; id: string } | { kind: 'rejected' } | { kind: 'unknown' };

export const MAX_FORWARD_DEPTH = 2;
export const MAX_FORWARD_NODES = 12;
export const MAX_FORWARD_CHARS = 520;
const MAX_FORWARD_NODE_CHARS = 90;

const FORWARD_PLACEHOLDERS = new Map<string, string>([
  ['image', '[图片]'], ['face', '[表情]'], ['record', '[语音]'], ['video', '[视频]'],
  ['file', '[文件]'], ['json', '[卡片]'], ['xml', '[卡片]'],
]);

function extractForwardList(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  if (!isRecord(data)) return [];
  const list = data.messages ?? data.message;
  return Array.isArray(list) ? list : [];
}

function forwardSubId(data: Record<string, unknown>): string | undefined {
  const raw = data.id ?? data.resid ?? data.res_id;
  if (typeof raw !== 'string' && typeof raw !== 'number') return;
  const id = String(raw).trim();
  if (!id || id.length > 256 || /[\s\u0000-\u001f\u007f-\u009f]/.test(id)) return;
  return id;
}

function cleanForwardText(raw: string): string {
  return redact(raw)
    .replace(/\[CQ:[^\]]*\]/gi, '[文本段]')
    .replace(/\s+/g, ' ')
    .trim();
}

function senderLabelOf(node: Record<string, unknown>): string {
  const sender = isRecord(node.sender) ? node.sender : undefined;
  const raw = [sender?.card, sender?.nickname, node.nickname, node.name]
    .find((v): v is string => typeof v === 'string' && v.trim().length > 0);
  const safe = raw ? cleanForwardText(raw) : '';
  return safe ? [...safe].slice(0, 12).join('') : '群友';
}

/** 递归展开合并转发节点并实施深度/环路/条数/字数/脱敏五重约束，绝不赋予唤醒或写卡权限。 */
export async function expandForwardWithLoader(
  forwardId: string,
  loader: (id: string) => Promise<unknown>,
  maxChars = MAX_FORWARD_CHARS,
): Promise<string | undefined> {
  const visited = new Set<string>();
  const charCap = Math.max(80, Math.min(MAX_FORWARD_CHARS, Math.floor(maxChars)));

  const renderNodeBody = async (content: unknown, depth: number): Promise<string> => {
    if (typeof content === 'string') return cleanForwardText(content);
    if (!Array.isArray(content)) return '';
    const pieces: string[] = [];
    for (const seg of content.slice(0, 24)) {
      if (!isRecord(seg) || typeof seg.type !== 'string') continue;
      const data = isRecord(seg.data) ? seg.data : {};
      if (seg.type === 'text' && typeof data.text === 'string') {
        const s = cleanForwardText(data.text);
        if (s) pieces.push(s);
      } else if (seg.type === 'at') {
        pieces.push(data.qq === 'all' ? '@全体' : '@某人');
      } else if (seg.type === 'forward') {
        const subId = forwardSubId(data);
        if (subId && depth < MAX_FORWARD_DEPTH && !visited.has(subId)) {
          const nested = await expandLevel(subId, depth + 1, Math.min(180, Math.floor(charCap / 2)));
          pieces.push(nested ?? '[嵌套转发]');
        } else {
          pieces.push('[嵌套转发]');
        }
      } else if (seg.type === 'node') {
        const inner = isRecord(seg.data) ? seg.data : seg;
        const innerBody = await renderNodeBody(inner.message ?? inner.content, depth + 1);
        if (innerBody) pieces.push(`${senderLabelOf(inner)}: ${innerBody}`);
      } else if (seg.type === 'face') {
        pieces.push(formatFaceSegment(data));
      } else if (seg.type === 'mface') {
        pieces.push(formatMfaceSegment(data));
      } else {
        pieces.push(FORWARD_PLACEHOLDERS.get(seg.type) ?? '[其他]');
      }
    }
    return pieces.join(' ').replace(/\s+/g, ' ').trim();
  };

  const expandLevel = async (id: string, depth: number, budget: number): Promise<string | undefined> => {
    if (!id || depth > MAX_FORWARD_DEPTH || visited.has(id)) return;
    visited.add(id);
    let data: unknown;
    try { data = await loader(id); } catch { return; }
    const rawList = extractForwardList(data);
    if (!rawList.length) return;
    const total = rawList.length;
    const prefix = depth === 0 ? `[转发(${total}条): ` : `[嵌套转发(${total}条): `;
    const entries: string[] = [];
    let usedChars = [...prefix].length + 1; // +1 for closing ']'
    let truncated = total > MAX_FORWARD_NODES;

    for (const rawItem of rawList.slice(0, MAX_FORWARD_NODES)) {
      if (!isRecord(rawItem)) continue;
      const node = rawItem.type === 'node' && isRecord(rawItem.data)
        ? rawItem.data
        : (!rawItem.message && !rawItem.content && isRecord(rawItem.data) ? rawItem.data : rawItem);
      const who = senderLabelOf(node);
      const bodyRaw = await renderNodeBody(node.message ?? node.content, depth);
      if (!bodyRaw) continue;
      const bodyChars = [...bodyRaw];
      const body = bodyChars.length > MAX_FORWARD_NODE_CHARS
        ? `${bodyChars.slice(0, MAX_FORWARD_NODE_CHARS - 1).join('')}…`
        : bodyRaw;
      const item = `${who}: ${body}`;
      const sepLen = entries.length ? 3 : 0; // ' | '
      const itemLen = [...item].length;
      if (usedChars + sepLen + itemLen > budget) {
        if (!entries.length) {
          const room = Math.max(12, budget - usedChars - 1);
          entries.push(`${[...item].slice(0, room).join('')}…`);
        }
        truncated = true;
        break;
      }
      entries.push(item);
      usedChars += sepLen + itemLen;
    }

    if (!entries.length) return;
    const suffix = truncated ? ' …]' : ']';
    return `${prefix}${entries.join(' | ')}${suffix}`;
  };

  return expandLevel(forwardId, 0, charCap);
}

export function receipt(frame?: Frame): Receipt {
  if (frame?.status === 'ok' && frame.retcode === 0 && isRecord(frame.data)) {
    const id = idOf(frame.data.message_id, true);
    if (id) return { kind: 'confirmed', id };
  }
  if (frame?.status === 'failed' && Number.isSafeInteger(frame.retcode) && frame.retcode !== 0
      && !(isRecord(frame.data) && idOf(frame.data.message_id, true))) {
    return { kind: 'rejected' };
  }
  return { kind: 'unknown' };
}

export const DEFAULT_HEARTBEAT_INTERVAL_MS = 45_000;
export const DEFAULT_HEARTBEAT_TIMEOUT_MS = 5_000;

export interface OneBotOptions {
  /** 静默超过该时长后主动发一次探活（默认 45s；传 0 关闭）。 */
  heartbeatIntervalMs?: number;
  /** 探活超时时间（默认 5s；超时则主动 terminate 触发自动重连）。 */
  heartbeatTimeoutMs?: number;
}

/** 多群共用连接。按随机 echo 结清各自的请求，断线不重放；内置静默心跳看门狗防半开僵尸连接。 */
export class OneBot {
  private socket?: WebSocket;
  private readonly pending = new Map<string, (frame?: Frame) => void>();
  private readonly heartbeatIntervalMs: number;
  private readonly heartbeatTimeoutMs: number;
  private heartbeatTimer?: NodeJS.Timeout;
  private lastActivityAt = 0;
  private probing = false;
  private emojiLikeUnsupported = false;
  private readonly memberNameCache = new Map<string, { name: string; at: number }>();

  constructor(
    private readonly onEvent: (event: Frame) => void,
    private readonly onDisconnect: () => void,
    opts: OneBotOptions = {},
  ) {
    const interval = opts.heartbeatIntervalMs;
    this.heartbeatIntervalMs = interval === 0 ? 0 : Math.max(50, interval ?? DEFAULT_HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimeoutMs = Math.max(50, opts.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS);
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }
    this.probing = false;
  }

  private startHeartbeat(ws: WebSocket) {
    this.stopHeartbeat();
    if (this.heartbeatIntervalMs <= 0) return;
    const checkMs = Math.max(25, Math.min(15_000, Math.floor(this.heartbeatIntervalMs / 2)));
    this.heartbeatTimer = setInterval(() => {
      if (this.socket !== ws || ws.readyState !== WebSocket.OPEN) {
        this.stopHeartbeat();
        return;
      }
      if (this.probing || Date.now() - this.lastActivityAt < this.heartbeatIntervalMs) return;
      this.probing = true;
      void this.call('get_login_info', {}, undefined, this.heartbeatTimeoutMs).then(res => {
        if (this.socket !== ws) return;
        this.probing = false;
        if (res?.status === 'ok' && res.retcode === 0) {
          this.lastActivityAt = Date.now();
          return;
        }
        ws.terminate();
      });
    }, checkMs);
    this.heartbeatTimer.unref();
  }

  async start(url: string, token: string): Promise<string> {
    this.stopHeartbeat();
    const prevSocket = this.socket;
    this.socket = undefined;
    if (prevSocket) {
      for (const finish of this.pending.values()) finish();
      prevSocket.terminate();
    }
    let connectError: string | undefined;
    const setConnectError = (msg: string) => { if (!connectError) connectError = msg; };
    const ws = this.socket = new WebSocket(url, {
      handshakeTimeout: 5_000, maxPayload: 1024 * 1024, perMessageDeflate: false,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    ws.on('unexpected-response', (_req, res) => {
      const code = res.statusCode ?? 0;
      if (code === 401 || code === 403) {
        setConnectError(`OneBot 鉴权失败（HTTP ${code}）：请在连接面板填写或核对鉴权密钥（Access Token）`);
      } else if (code === 404) {
        setConnectError('OneBot 路径不存在（HTTP 404）：请尝试加上或去掉 /onebot/v11/ws');
      } else {
        setConnectError(`OneBot 握手异常（HTTP ${code || '未知'}）`);
      }
      ws.terminate();
    });
    ws.on('error', (err: NodeJS.ErrnoException) => {
      if (err?.code === 'ECONNREFUSED') {
        setConnectError('无法连接本机 OneBot（端口未监听）：请确认 NapCat / OneBot 正向 WebSocket 已开启并核对端口');
      } else if (err?.code === 'ETIMEDOUT') {
        setConnectError('连接本机 OneBot 超时，请检查端口与服务状态');
      }
      ws.terminate();
    });
    ws.on('pong', () => {
      if (this.socket === ws) this.lastActivityAt = Date.now();
    });
    ws.on('close', () => {
      if (this.socket === ws) {
        this.stopHeartbeat();
        for (const finish of this.pending.values()) finish();
        this.socket = undefined;
        this.onDisconnect();
      }
    });
    ws.on('message', raw => {
      let frame: unknown;
      try { frame = JSON.parse(raw.toString()); } catch { return; }
      if (this.socket !== ws || !isRecord(frame)) return;
      this.lastActivityAt = Date.now();
      if ('echo' in frame) {
        if (typeof frame.echo === 'string') this.pending.get(frame.echo)?.(frame);
      } else if (frame.post_type) {
        this.onEvent(frame);
      }
    });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => {
        this.lastActivityAt = Date.now();
        resolve();
      });
      ws.once('close', (code, reasonBuf) => {
        const reasonText = reasonBuf ? reasonBuf.toString('utf8') : '';
        if (!connectError && (code === 1008 || /auth|token|unauthorized|forbidden/i.test(reasonText))) {
          setConnectError('OneBot 鉴权失败：请在连接面板填写或核对鉴权密钥（Access Token）');
        }
        const err = new Error(connectError ?? 'OneBot 连接失败');
        (err as Error & { onebotConnect?: boolean }).onebotConnect = true;
        reject(err);
      });
    });
    const login = await this.call('get_login_info', {});
    const self = login?.status === 'ok' && login.retcode === 0 && isRecord(login.data)
      ? idOf(login.data.user_id) : undefined;
    if (!self || this.socket !== ws) {
      const err = new Error(login?.retcode === 1403 || /token|auth/i.test(String(login?.wording ?? login?.message ?? ''))
        ? 'OneBot 鉴权失败：请在连接面板填写或核对鉴权密钥（Access Token）'
        : 'OneBot 登录身份未确认');
      (err as Error & { onebotConnect?: boolean }).onebotConnect = true;
      throw err;
    }
    this.lastActivityAt = Date.now();
    this.startHeartbeat(ws);
    return self;
  }

  async send(group: string, trigger: string | undefined, text: string, signal?: AbortSignal, image?: Buffer, mentionUser?: string): Promise<Receipt> {
    return receipt(await this.call('send_group_msg', {
      group_id: Number(group),
      message: [
        ...(trigger ? [{ type: 'reply', data: { id: trigger } }] : []),
        ...(mentionUser && /^[1-9]\d*$/.test(mentionUser)
          ? [{ type: 'at', data: { qq: mentionUser } }, { type: 'text', data: { text: ' ' } }]
          : []),
        { type: 'text', data: { text } },
        ...(image ? [{ type: 'image', data: { file: `base64://${image.toString('base64')}` } }] : []),
      ],
    }, signal, image ? 15_000 : 8_000));
  }

  /** 非标 OneBot 贴表情回应（set_msg_emoji_like）；协议端明确不支持后自动静默降级不再重调。 */
  async setEmojiLike(messageId: string, emojiId: string, signal?: AbortSignal): Promise<boolean> {
    if (this.emojiLikeUnsupported || !/^[1-9]\d*$/.test(messageId) || !/^\d+$/.test(emojiId)) return false;
    const frame = await this.call('set_msg_emoji_like', {
      message_id: Number(messageId),
      emoji_id: emojiId,
      set: true,
    }, signal, 1_500);
    if (!frame) return false;
    if (frame.status === 'ok' && frame.retcode === 0) return true;
    const msg = typeof frame.message === 'string' ? frame.message : typeof frame.wording === 'string' ? frame.wording : '';
    if (frame.retcode === 1404 || /unsupported|not found|unknown|不存在|不支持/i.test(msg)) {
      this.emojiLikeUnsupported = true;
    }
    return false;
  }

  /** 实时强制刷新查询群成员角色与禁言状态（no_cache: true），专供群管命令核权（E02）。 */
  async groupMemberRole(
    group: string,
    user: string,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; role?: 'owner' | 'admin' | 'member'; shutUpUntilSec?: number }> {
    if (!/^[1-9]\d*$/.test(group) || !/^[1-9]\d*$/.test(user)) return { ok: false };
    const frame = await this.call('get_group_member_info', {
      group_id: Number(group),
      user_id: Number(user),
      no_cache: true,
    }, signal, 2_000);
    if (frame?.status !== 'ok' || frame.retcode !== 0 || !isRecord(frame.data)) return { ok: false };
    const rawRole = frame.data.role;
    const role = rawRole === 'owner' || rawRole === 'admin' || rawRole === 'member' ? rawRole : undefined;
    if (!role) return { ok: false };
    const shutUpUntilSec = typeof frame.data.shut_up_timestamp === 'number' && Number.isFinite(frame.data.shut_up_timestamp)
      ? frame.data.shut_up_timestamp
      : undefined;
    return { ok: true, role, shutUpUntilSec };
  }

  async getMessage(messageId: string, signal?: AbortSignal): Promise<{ ok: boolean; raw?: Frame }> {
    if (!messageId) return { ok: false };
    const frame = await this.call('get_msg', { message_id: /^\d+$/.test(messageId) ? Number(messageId) : messageId }, signal, 1_500);
    if (frame?.status !== 'ok' || frame.retcode !== 0 || !isRecord(frame.data)) return { ok: false };
    return { ok: true, raw: frame.data };
  }

  /** 发送单单元媒体附件（普通图片绝不打 sub_type=1 / '[动画表情]' 标签，与表情包严格分流 D06）。 */
  async sendMediaUnit(params: {
    targetKind: 'group' | 'dm';
    targetId: string;
    mediaKind: 'image' | 'audio' | 'video' | 'file';
    name: string;
    bytes?: Buffer;
    remoteFilePath?: string;
    replyTo?: string;
    signal?: AbortSignal;
  }): Promise<Receipt> {
    if (!/^[1-9]\d*$/.test(params.targetId)) return { kind: 'rejected' };
    const fileRef = params.remoteFilePath
      ? params.remoteFilePath
      : params.bytes
        ? `base64://${params.bytes.toString('base64')}`
        : undefined;
    if (!fileRef) return { kind: 'rejected' };

    if (params.mediaKind === 'file') {
      const action = params.targetKind === 'group' ? 'upload_group_file' : 'upload_private_file';
      const idKey = params.targetKind === 'group' ? 'group_id' : 'user_id';
      const frame = await this.call(action, {
        [idKey]: Number(params.targetId),
        file: fileRef,
        name: params.name,
      }, params.signal, 25_000);
      if (frame?.status === 'ok' && frame.retcode === 0) {
        const fid = isRecord(frame.data) ? idOf(frame.data.file_id ?? frame.data.message_id, true) : undefined;
        // R05: 缺少真实平台回执 ID 时按 unknown 处理，绝不伪造 file_xxx
        return fid ? { kind: 'confirmed', id: fid } : { kind: 'unknown' };
      }
      if (frame?.status === 'failed' && Number.isSafeInteger(frame.retcode) && frame.retcode !== 0) {
        return { kind: 'rejected' };
      }
      return { kind: 'unknown' };
    }

    const segType = params.mediaKind === 'audio' ? 'record' : params.mediaKind;
    const message: Frame[] = [
      ...(params.replyTo ? [{ type: 'reply', data: { id: params.replyTo } }] : []),
      { type: segType, data: { file: fileRef } },
    ];
    const action = params.targetKind === 'group' ? 'send_group_msg' : 'send_private_msg';
    const idKey = params.targetKind === 'group' ? 'group_id' : 'user_id';
    return receipt(await this.call(action, { [idKey]: Number(params.targetId), message }, params.signal, 20_000));
  }

  /** 查询群成员名片/昵称（带 256 条 10 分钟内存缓存），仅用于迎新/拍一拍称呼展示。 */
  async groupMemberName(group: string, user: string, signal?: AbortSignal): Promise<string | undefined> {
    if (!/^[1-9]\d*$/.test(group) || !/^[1-9]\d*$/.test(user)) return;
    const key = `${group}\0${user}`;
    const now = Date.now();
    const hit = this.memberNameCache.get(key);
    if (hit && now - hit.at < 10 * 60_000) return hit.name;
    const frame = await this.call('get_group_member_info', {
      group_id: Number(group),
      user_id: Number(user),
      no_cache: false,
    }, signal, 1_200);
    if (frame?.status !== 'ok' || frame.retcode !== 0 || !isRecord(frame.data)) return;
    const raw = [frame.data.card, frame.data.nickname].find((v): v is string => typeof v === 'string' && v.trim().length > 0);
    if (!raw) return;
    const name = [...redact(raw).replace(/[\r\n\t]+/g, ' ').trim()].slice(0, 16).join('');
    if (!name) return;
    this.memberNameCache.delete(key);
    this.memberNameCache.set(key, { name, at: now });
    if (this.memberNameCache.size > 256) this.memberNameCache.delete(this.memberNameCache.keys().next().value!);
    return name;
  }

  async sendPrivate(user: string, text: string, signal?: AbortSignal, image?: Buffer, trigger?: string): Promise<Receipt> {
    return receipt(await this.call('send_private_msg', {
      user_id: Number(user),
      message: [
        ...(trigger ? [{ type: 'reply', data: { id: trigger } }] : []),
        { type: 'text', data: { text } },
        ...(image ? [{ type: 'image', data: { file: `base64://${image.toString('base64')}` } }] : []),
      ],
    }, signal, image ? 15_000 : 8_000));
  }

  /** 独立动画表情气泡发送：带 sub_type=1 与 summary='[动画表情]' 贴近 QQ 原生大表情渲染。 */
  async sendSticker(group: string, image: Buffer, signal?: AbortSignal): Promise<Receipt> {
    return receipt(await this.call('send_group_msg', {
      group_id: Number(group),
      message: [{
        type: 'image',
        data: { file: `base64://${image.toString('base64')}`, sub_type: 1, summary: '[动画表情]' },
      }],
    }, signal, 15_000));
  }

  async sendPrivateSticker(user: string, image: Buffer, signal?: AbortSignal): Promise<Receipt> {
    return receipt(await this.call('send_private_msg', {
      user_id: Number(user),
      message: [{
        type: 'image',
        data: { file: `base64://${image.toString('base64')}`, sub_type: 1, summary: '[动画表情]' },
      }],
    }, signal, 15_000));
  }

  async groups() {
    const frame = await this.call('get_group_list', {});
    if (frame?.status !== 'ok' || frame.retcode !== 0 || !Array.isArray(frame.data)) throw Error('groups');
    const names = new Map<string, string>();
    for (const row of frame.data) {
      if (!isRecord(row)) continue;
      const id = idOf(row.group_id);
      if (id) names.set(id, typeof row.group_name === 'string' ? redact(row.group_name).slice(0, 128) : '');
    }
    return [...names].map(([id, name]) => ({ id, name }));
  }

  async friends() {
    const frame = await this.call('get_friend_list', {}, undefined, 2_500);
    if (frame?.status !== 'ok' || frame.retcode !== 0 || !Array.isArray(frame.data)) throw Error('friends');
    const list = new Map<string, { name: string; nickname: string; remark: string }>();
    for (const row of frame.data) {
      if (!isRecord(row)) continue;
      const id = idOf(row.user_id);
      if (!id) continue;
      const remark = typeof row.remark === 'string' ? redact(row.remark).trim().slice(0, 64) : '';
      const nickname = typeof row.nickname === 'string' ? redact(row.nickname).trim().slice(0, 64) : '';
      const name = remark || nickname || id;
      list.set(id, { name, nickname, remark });
    }
    return [...list].map(([id, info]) => ({ id, ...info }));
  }

  async history(group: string, self: string, signal: AbortSignal, owner?: string, count = 50): Promise<Line[]> {
    const limit = Math.max(10, Math.min(100, count));
    const frame = await this.call('get_group_msg_history', {
      group_id: Number(group), message_seq: 0, count: limit,
    }, signal, 1_500);
    if (frame?.status !== 'ok' || frame.retcode !== 0) return [];
    const rows = isRecord(frame.data) ? frame.data.messages : frame.data;
    if (!Array.isArray(rows)) return [];
    const history: Line[] = [];
    for (const raw of rows.slice(-limit)) {
      if (!isRecord(raw)) continue;
      // 部分历史接口缺事件类型。账号、群、发送者、消息 ID 仍须通过正常接收校验。
      const line = normalize({ post_type: 'message', message_type: 'group', ...raw }, group, self, '', owner);
      if (line) history.push(line);
    }
    return history;
  }

  async quotedMessage(id: string, group: string, self: string, signal: AbortSignal, owner?: string) {
    const frame = await this.call('get_msg', { message_id: Number(id) }, signal, 1_000);
    if (frame?.status !== 'ok' || frame.retcode !== 0 || !isRecord(frame.data)) return;
    const row = normalize({ post_type: 'message', message_type: 'group', ...frame.data }, group, self, '', owner ?? '本号');
    if (row?.id !== id) return;
    if (row.shared && !owner) return { ...row, shared: false, bot: true, sender: self, label: '你' };
    return row;
  }

  async quotedImage(id: string, group: string, self: string, signal: AbortSignal, owner?: string) {
    const row = await this.quotedMessage(id, group, self, signal, owner);
    if (row?.media?.some(m => m.type === 'image')) return row;
  }

  async forward(forwardId: string, signal?: AbortSignal, maxChars = MAX_FORWARD_CHARS): Promise<string | undefined> {
    return expandForwardWithLoader(forwardId, async id => {
      const frame = await this.call('get_forward_msg', { id, message_id: id }, signal, 1_500);
      if (frame?.status !== 'ok' || frame.retcode !== 0) return undefined;
      return frame.data;
    }, maxChars);
  }

  private call(action: string, params: Frame, signal?: AbortSignal, timeoutMs = 5_000): Promise<Frame | undefined> {
    const ws = this.socket;
    if (ws?.readyState !== WebSocket.OPEN || this.pending.size >= 64 || signal?.aborted) return Promise.resolve(undefined);
    const echo = randomUUID();
    return new Promise(resolve => {
      const cancel = () => finish();
      const timer = setTimeout(cancel, timeoutMs);
      const finish = (frame?: Frame) => {
        if (!this.pending.delete(echo)) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        resolve(frame);
      };
      this.pending.set(echo, finish);
      signal?.addEventListener('abort', cancel, { once: true });
      ws.send(JSON.stringify({ action, params, echo }), error => { if (error) finish(); });
    });
  }

  stop(): void {
    this.stopHeartbeat();
    const ws = this.socket;
    this.socket = undefined;
    for (const finish of this.pending.values()) finish();
    ws?.terminate();
  }
}

const FORWARD_CACHE_MAX = 128;

/**
 * 仅在唤醒派发时按需展开触发句、被引用句及近 4 条历史中的合并转发（每轮至多 2 条）：
 * 命中缓存零开销，返回浅拷贝行，不污染 SceneBuffer 内部对象。
 */
export async function expandSceneForwards(
  line: Line,
  history: readonly Line[],
  driver: OneBot,
  cache: Map<string, string>,
  signal?: AbortSignal,
): Promise<{ line: Line; history: readonly Line[] }> {
  const candidates: Array<{ row: Line; budget: number }> = [];
  const seenRow = new Set<string>();
  const push = (row: Line | undefined, budget: number) => {
    if (!row || !row.forwards?.length || seenRow.has(row.id)) return;
    seenRow.add(row.id);
    candidates.push({ row, budget });
  };
  push(line, MAX_FORWARD_CHARS);
  if (line.reply) push(history.find(r => r.id === line.reply), 260);
  for (let i = history.length - 1; i >= Math.max(0, history.length - 4); i--) {
    push(history[i], 260);
  }
  if (!candidates.length) return { line, history };

  const selected = candidates.slice(0, 2);
  const replaced = new Map<string, Line>();

  for (const { row, budget } of selected) {
    if (signal?.aborted) break;
    let nextParts: Line['parts'] | undefined;
    for (const fwd of row.forwards ?? []) {
      if (signal?.aborted) break;
      const cacheKey = `${fwd.id}:${budget}`;
      let summary = cache.get(cacheKey);
      if (summary === undefined) {
        summary = await driver.forward(fwd.id, signal, budget);
        if (summary) {
          cache.delete(cacheKey);
          cache.set(cacheKey, summary);
          if (cache.size > FORWARD_CACHE_MAX) cache.delete(cache.keys().next().value!);
        }
      }
      if (summary && fwd.part < row.parts.length) {
        nextParts ??= [...row.parts];
        nextParts[fwd.part] = summary;
      }
    }
    if (nextParts) replaced.set(row.id, { ...row, parts: nextParts });
  }

  if (!replaced.size) return { line, history };
  return {
    line: replaced.get(line.id) ?? line,
    history: history.map(r => replaced.get(r.id) ?? r),
  };
}
