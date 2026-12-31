import { describeTools, type WorldDefinition } from 'cortico/world.ts';
import { connection, QQMOTE_DEFAULTS, type QQMoteConfigSection } from './config.ts';
import { QQMOTE_RESULT, QQMOTE_SCENE } from './events.ts';
import { QQMOTE_TOOL_DECLS } from './tools.ts';
import { QQMoteWorld } from './world.ts';

export const QQMOTE: WorldDefinition<QQMoteConfigSection> = {
  id: 'qqmote',
  label: 'QQ Mote',
  defaults: () => structuredClone(QQMOTE_DEFAULTS),
  preflight: ({ cfg }) => { connection(cfg); },
  create: ctx => new QQMoteWorld(ctx),
  describe: {
    tools: describeTools(QQMOTE_TOOL_DECLS, {
      qqmote_reply: {
        zh: '回复当前群聊或私聊触发消息，可随文字附一张本地表情。',
        en: 'Replies once to the triggering group or direct message with text and an optional local sticker.',
      },
      qqmote_skip: {
        zh: '决定本轮不回复并直接结束，适合对方在找本号的另一位使用者、话题无关或避免多机器人互刷时使用。',
        en: 'Ends the current turn silently without sending a message when no reply is appropriate.',
      },
      qqmote_summary: {
        zh: '只读查看本群今天、昨天或近 7 天已整理的阶段聊天摘要，用于回答群聊总结或回顾。',
        en: 'Reads periodic chat summaries of the current group for today, yesterday, or the past 7 days.',
      },
      qqmote_search: {
        zh: '只读检索本群近 7 天的纯文字流水账（按关键词或发言人），物理限定于当前群。',
        en: 'Searches redacted text-only chat history of the current group within the past 7 days.',
      },
      qqmote_targets: {
        zh: '只读查看已授权主动发消息的 QQ 群与好友名单（群名/群号、备注/昵称/QQ号），默认仅限白名单目标。',
        en: 'Lists allowlisted QQ groups and friends (names, remarks, nicknames, and IDs) authorized for proactive messaging.',
      },
      qqmote_send: {
        zh: '在非 QQ 现场回合（如桌面或控制台）按指定群号、QQ 号、群名或好友备注/昵称主动发送一条 QQ 消息。',
        en: 'Proactively sends a QQ message to an authorized group or friend by ID, group name, remark, or nickname.',
      },
    }),
    events: [QQMOTE_SCENE, QQMOTE_RESULT,{type:'qqmote.start',description:{
      zh:'核对聊天能力公告的本次启动标记，仅归档，不含消息正文。',
      en:'Archive-only run marker for checking a chat offer. Contains no chat message.',
    }}],
  },
};
