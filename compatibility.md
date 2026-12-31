# QQ Mote Lightweight Core (L1) · Bot 兼容性 / Bot compatibility

[中文说明](README.md) · [English guide](README_en.md) · [chat-turn/1](chat-turn/README.md) · [Protocol in English](chat-turn/README_en.md)

## 轻量版能力协商与回退 / L1 Capability Negotiation

- `chat-turn/1` 新增 `attachments`、`deferred-delivery`、`artifact-catalog`、`room-policy` 4 项可选能力；默认保留 1.0.0 基础 `qqmote_reply` schema（仅字符串字段），只有在协商成功后才暴露 `attachments` 数组与扩展回执。
- `chatMode: "isolated"` 下若未能完成 `chat-turn/1` 协商，严格停止投递，不静默回退到 `standard`。
- `StandardHub` 标准模式已接入群秩序固定命令与静默控制（及只读遗留禁表情），不开放私有成果延迟交付。

2026-12-20 · Cortico 0.2.21 · Node.js 22.23.5 · World API 6 · `qqmote` · `onebot.qq.opaque.v1` · `qqmote_reply`

## 📋 实际 Core 联调 / Real Core runs

实际挂载 Bot 和 World，使用脚本模型及本机回环 OneBot v11。每组从空部署开始，核对所有模型角色和最终群号。**七组启动时均为零次模型调用。** 下表统计启动后脚本完成前的模型请求与模拟平台确认，不能折算为真人消息数或费用。

Real Bots and Worlds ran against scripted model responses and a loopback OneBot v11 server. Each case started with a clean deployment. We checked all model roles and the group in the outbound request. **All seven combinations made zero startup model calls.** Counts below cover the scripted runs, not user message counts or billing.

| Bot | QQ Mote | 路径 / Path | 模型请求 / Model calls | 模拟确认 / Mock sends |
|---|---|---|---|---|
| Cormini · Cortico 0.2.21 fixture | 0.10.0 | auto → standard | 3 main | 2 |
| CortiV · Cortico 0.2.21 fixture | 0.10.0 | auto → standard | 3 main | 2 |
| Mote 0.9.0 | 0.10.0 | auto → chat-turn/1 | 4 group | 3 |
| Mote 0.8.0 基线 / baseline | 0.10.0 | legacy → v2 | 2 group | 2 |
| Mote 0.8.0 伙伴副本 / partner build | 0.10.0 | legacy → v2 | 2 group | 2 |
| Mote 0.9.0 | 0.9.0 基线 / baseline | v2 | 2 group | 2 |
| Mote 0.9.0 | 0.9.0 伙伴副本 / partner build | v2 | 2 group | 2 |

旧版基线和伙伴副本版本号相同，按源码清单分别装载。旧协议每次唤醒只有一条旧现场，不混入新协议。0.9.0 World 基线没有伙伴直接证据；伙伴副本另有 `partnerVisit`。标准路径的受众与交接取决于 Bot。新版组合在模拟共号群里先保存一条托付再确认，收窄到本人私聊后，群聊模型请求不含原话和旧摘要。

The baseline and partner builds share version numbers but were loaded from separate verified source manifests. Each v2 wake produced one legacy scene without a new protocol frame. The original 0.9.0 World lacks direct partner proof; the partner fixture includes `partnerVisit`. The Bot controls standard-mode audiences and handoffs. In the new pairing, a shared speaker’s request was saved before confirmation. Its original text and prior summary stayed out of group prompts after narrowing access to personal DMs.

## 🔬 协议与重启 / Protocol and restarts

| 验证方式 / Method | 实际结果 / Result |
|---|---|
| 只实现新协议的合成 Bot，模拟 WorldHost 与 OneBot / Protocol-only test Bot with a mock host and OneBot | 自定义对端不需要 v2。忙碌重试、历史重建、匿名复读、旁听、媒体、引用、共用私聊、一次续接、部分成功、未知结果及重连能力缩减通过。14 次受理、15 个发送动作（含分开发图）。换目标、公开轮次号、旧凭据和重复回复均被拒。<br>No v2 required. Verified busy retry, history rebuild, anonymous repeats, ambient turns, attachments, quotes, shared-login DMs, one follow-up, partial and uncertain delivery and reduced capabilities after reconnect. Fourteen admitted turns, fifteen send actions including a separate sticker. Retargeting, public turn IDs, stale tickets and replay were rejected. |
| 启动公告与登录状态 / Offers and login state | 无公告、旧代、畸形、冲突、超窗口均未向未知 Bot 发探针。核对手动接入码、旧增强记录、不同登录账号及显式切换。<br>Missing, stale, malformed, conflicting or out-of-window offers did not trigger blind probes. Checked manual codes, prior enhanced records, different logins and explicit switches. |
| 清空旧归档再升级 / Upgrade with a cleared event store | 在上述 0.9.0 基线测试后清空临时部署的 Core 事件，换用 0.10.0 和 Cormini。模式留空时 QQ 停止投递；明确选标准后，只回复新群消息一次。两次登录确认前送入的私聊都未补发。<br>After the 0.9.0 baseline run, we cleared the fixture’s Core events and switched to 0.10.0 with Cormini. Blank mode blocked delivery. Explicit standard mode answered one fresh group message once. Neither pre-login DM was replayed. |
| 同一部署连续五进程 / Five processes, one deployment | 保存私聊记忆并回复 → 解绑封存 → 独立模式重启 → 再次重启 → 切换标准与旧版。旧私聊回复、引用、摘要和证据未进入后续模型、发送及消化；新分区可积累、搜索、消化并跨重启读取。<br>After a private reply, the account was unbound and memories archived. Two isolated restarts and explicit standard and legacy switches kept old replies, quotes, summaries and evidence out of subsequent model inputs, sends and digests. New history remained searchable across restarts. |

首代合成 Bot 协商了历史、回执、旁听、续接、温槽、表情、沉默和归档，但未协商旧键或旧任务，因此没有获得旧键检索工具或后台同步请求。第二代只接受回执，只收到单条实时正文。`chat-turn/1` 能力分别协商；接入码不代表记忆授权。

The first synthetic Bot negotiated history, receipts, ambient participation, follow-ups, warm slots, stickers, skip and archive. Without legacy keys or tasks it received neither legacy lookup tools nor synchronization jobs. The second generation accepted receipts only and received one live text row. A run code does not authorize memory.

## 📍 实测边界 / Limits

以下七组联调表基于 `0.10.0` 基线实测，同样适用于 `1.0.0`。未用真实 QQ 账号、远端 OneBot 服务或真实模型。平台接受以模拟回执中的有效消息号为准；未验证客户端收件、实网断线恢复和语义判断。`1.0.0` 已在收到 OneBot 撤回通知时接入 `invalidate-message` 停用关联记忆证据；OneBot v11 本身不推送消息编辑通知，因此编辑后仍无法自动跟踪。普通 Bot 的长期记忆和跨群隔离由对应实现决定。

The seven-pair table above was recorded on the `0.10.0` baseline and remains applicable to `1.0.0`. No live QQ login, remote OneBot service or production model was used. Mock acceptance required a message ID. Client delivery, real network recovery and language judgments remain untested. `1.0.0` adds `invalidate-message` on OneBot message-recall notices; OneBot v11 does not push message-edit notices. Other Bots determine their own long-term memory and cross-group isolation.
