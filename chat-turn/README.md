# chat-turn/1 · 接入指南

[English](README_en.md) · [Draft-07 结构](schema.json) · [合成数据](examples.json) · [参考工具](reference.mjs) · [契约检查](check.mjs)

这是 Cortico 0.2.21 上的扩展间约定。World 认平台账号、判断唤醒、固定收件人；Bot 管理模型、记忆和权限。两包各自带齐这份资料，运行时无需共同 SDK。

## 🧭 选到够用的一步

1. 已有普通事件和原生回复工具，可以照旧使用。Bot 能识别到哪一步见[本包兼容报告](../compatibility.md)。
2. 只想让 Bot 分清话题或找到候选人：把示例的 `ordinary` 放入 `meta.chat`，用正常的外部事件投递，可读正文照常写进 `text`。不要带 `session`。若要申请普通入口的本人公开资料，另给 `implementation`、`turn` 和 `replyTool`，原生工具只能接收 `turn` 与 `text`。还须本地核验、单条本人来信、明确授权和有效绑定。该批不存短尾。
3. 需要独立上下文：实现下述握手和固定回复。最小实现只发一条实时文字，`capabilities: []`，无须写消化、续接或任何记忆工具。一个触发只走一条路。

## 📨 从公告到回复

示例按字段名分段，`event` 是**宿主归档后的样子**。接入时替换所有合成值，时间用真实毫秒，随机数、轮次和凭据每次重建。请求对象编码成 `CognitionRequest.brief` 中的 JSON 字符串，结果从 `CognitionResult.text` 解码；先检查是否有 `error`。

| 步骤 | 谁做什么 |
|---|---|
| 发现 | Bot 在 `onStart` 用 `core.store.append` 追加一条 `source: persona`、`type` 与 `senderKey` 都是 `persona.chat_turn`、`origin: internal`、`contextDelivery: archive-only` 的记录。`meta` 见 `offer`。不唤醒主会话。 |
| 同代核对 | World 只在有 `host.cognition` 时查最近 4,096 个游标，按来源、发件键、内部事件筛选。再用 `pushEvent` 和 `{deliver:false}` 归档不含用户内容的内部启动标记。只接受同一 `run` 唯一且格式正确的公告。手填 `{run,v,offer}` 只替代查找步骤。找不到时不发探针。 |
| 协商 | 发 `hello`，同时传 `tools:[replyTool]`。显式给 `generation`，省略时用 `nonce`。回包必须同版本、同随机数；只在 `isolated` 模式使用新 `session`、能力交集和 `maxSlots`（1–8）。`standard` 需用户允许；`denied`、冲突或要求隔离却未获准时停止。重连重新协商。 |
| 归档 | 收到来信时冻结登录账号、连接代次、目标、话题、原消息号和期限。外部消息保持 `origin: external`，正文写在结构化数据中，`text` 只放简短标记。用 `{deliver:false}`，`run`、`cursor`、`contextDelivery` 由宿主生成。 |
| 发起 | 按 `turn` 样例传真实归档引用和仅本次有效的 `replyTicket`，`tools` 点名本轮本 World 的工具。Bot 用 `ctx.worldId`、挂载、授权版本、归档内容和时效核对，从结构重建独立会话。禁止把独立帧、旧运行记录或混批送入普通主会话，重启补投也要检查。 |
| 发送 | `turn` 是公开轮次号。模型仅填 `text`；Bot 的工具包装器在执行前核权，向原生工具的 `turn` 参数填入**一次性凭据**。World 只认该凭据对应的固定目标，异步准备前先占用，发出前再核对权限、取消信号和期限。 |
| 结束 | 归还 `receipt`，撤销凭据。取消时先停本地发送再发 `cancel`。禁止把凭据写入归档、模型、日志、短尾、查询结果或回执。 |

原生回复是唯一的 `speak` 工具，要求 `endsTurn:true`，禁用流式副作用，参数为 `additionalProperties:false` 的对象。拒绝任何额外目的地。协议工具名由 World 决定，避开 `mote_` 前缀。QQ 的 `stickers` 可增加 `sticker`、`stickerFolder` 两个样式参数。`auxiliary` 按工具名声明 `skip`（结束型 `flow`）或 `archive`（只读 `read`）；每次请求含回复在内共 1–4 个工具。

## 🔎 消息与身份

- `namespace` 标识身份方案，`platform`、`instance` 和 `account` 分别指平台、实例或租户、登录账号。用稳定不透明字符串。`implementation.package/version/identity` 是实现自报；Core 校验认知请求的 World 和工具，不能认证安装包。授权以本地核对为准。
- 协商 `member-actors` 后，`member` 表示可定位的成员，沿用旧 `human` 的身份键，两者都不证明操作者是真人。`sharedPeer:true` 标明外部共号；历史行 `peerBot:true` 仅标记该句，不能作为记忆证据。未协商时沿用原格式。配套 QQ 首次 `history` 可声明 `fresh:true`，仅在本地也无原资料时开通新记忆，不能覆盖旧授权。
- `conversation.thread:null` 表示确认没有话题。`dm` 必须标明唯一对端的 `peer` 引用和 `localAudience`。只有独占登录端 `dedicated`、确认无转发 `noCopies:true`、唯一非共号对端和有效绑定等条件都满足，才可能使用本人私聊资料。
- `actors[].scope` 取 `account`、`room` 或 `thread`。只在本群有效的号不能升成全平台号。引用号是本次现场的局部名字，不能持久用来认人。共号 `shared` 只能在群内触发，须有单独的 `echoChecked` 和完整原话才可请求共号授权。
- `messages` 按接收顺序排列，只有最后一条是 `live`；其 `ref` 等于 `trigger`，稳定 `id` 等于独立轮次的 `triggerKey`。行号和消息号各自不重复，`replyTo` 只指向前文，`mentions` 指向主体。匿名复读行无主体。引用、转发、识别文字及截断均不得伪装成完整自述。
- 最多 100 行、1,500 个主体、4 个附件；渲染后最多 12,000 估算 Token。普通结构化事件在本机收到后 30 秒内核对，独立现场 60 秒内，执行至多 90 秒。直接证据要求本人实时原文完整、不超过 4,096 码点且平台时间与接收时间差小于 60 秒。Schema 检查结构，跨字段一致性、唯一性、时间、预算及权限由运行时另查。

## 🧩 可选能力与重试

| 能力 | 约束 |
|---|---|
| `history` | 开始收集前发 `history`，或从首条实时轮次回执取得 `historyToken`。有历史、媒体、引用、转发、检索或增量时，归档与请求必须带同一有效代号。代号变更后另起分区，旧材料不能换个代号继续用。未协商时只送当前实时正文。 |
| `local-detail` | 本机查看群聊动态时，`history` 可带 `generation`、`detailCursor`（现场游标）和 `detailTurn`。仅 `detailAllowed:true` 允许核对该条往期记录；须在同一授权期内有受理凭据，且原群流水账可核对。不适用于私聊，不改变模型可用的历史。 |
| `archive`、`warm` | 均依赖 `history`。检索只看当前分区，返回纯文字，不能回显凭据或附带文件。微尘在取回结果时再次核权，工具日志只记检索成败。温槽用 `id/seq`，首轮 `seq:1`，只在回执同号同序且 `kept:true` 时续用。媒体或续接后 `sealAfter:true`。 |
| `receipt` | 工具结果 `text` 为 `delivery` 示例所示的 JSON。`accepted` 表示平台接受，另有 `queued/rejected/unknown/partial`。仅有成功字样或缺少 `failed` 不能确认。轮次回执的 `accepted` 是 Bot 是否受理，与发送分开。沉默和取消分别记 `skipped`、`cancelled`。 |
| `invalidate-message` | 已获准来源可按原场景、消息号和 `version:1` 报编辑或撤回。阻止旧证据提交或暂停相关记忆，重复通知幂等。无此能力时按保存当时所知为准。 |
| `ambient`、`followup`、`skip`、`stickers` | 分别允许旁听、有限续接、主动沉默和发送样式。旁听、续接不能写卡或珍藏。 |
| `legacy-keys`、`legacy-tasks` | 可选旧实现兼容。旧键另需本地确认；后台任务沿用旧 v2，不能用来发送。新作者可以都省略。 |
| `attachments`（1.1） | 仅在双方协商后，允许 `qqmote_reply` 声明可选 `attachments` 短引用数组（最多 4 件，`A1..An`/`P1..Pn`），并在发送回执中附带分单元 `items` 与 `messageId`。协商前严格省略，确保旧端 1.0 校验通过。 |
| `deferred-delivery`（1.1） | 支持渠道端基于已持久化长期归属发起 `op:"delivery-turn"` 独立交付回合（仅挂载 `reply` 与 `skip`，禁 ACT 与写卡）。满 24 小时积压置 `askConfirmationOnly:true` 先询问，超过 7 天过期不发。 |
| `artifact-catalog`（1.1） | 只读分页检索实例管理者配置的公共资料目录，返回净化短引用 `P1..Pn` 与元数据，不暴露真实路径；撤权推进 `catalogEpoch` 立即失效旧引用。 |
| `room-policy`（1.1） | 支持渠道端通知 `op:"message-revoked"` 以冻结相关未提交委托确认单并撤销已公开作品映射；配合群内五项限制与实时 `no_cache:true` 群管核权。 |

忙碌且明确未受理（`{error:"Turn busy"}`）才可在原期限内重试。`resetHistory:true` 和 `warmReset:true` 合计只重建一次，必须是未受理、`ok:false`、`calls:0`、`delivery:"skipped"` 且没有实际发送。保持触发键，换轮次、归档和凭据。历史失效时只保留可独立分离的本次实时正文，清掉旧引用、增量、附件和展开内容；无法分离就结束。已受理、已有平台动作、超时或结果不明均不重投。

## 🧪 本地检查

在扩展根目录用 Node ≥22.13 运行 `node chat-turn/check.mjs`。无需联网、安装依赖或登录。可把 `chat-turn` 整个复制到自己的项目，执行 `node chat-turn/check.mjs ./adapter.mjs`。适配模块导出 `implementation`、`createReply({send,now,name})`、`admits(events,req,binding)` 和 `deliveryOf(outcome)`，形状见参考实现。用真实适配器连接合成传输；回调在提交前调用 `valid()`，结束时 `revoke()`。

参考实现只示范单条文字、凭据和回执。通过这些断言不代表真实平台已送达，也不替代实际 Core 的重启补投、工具隔离、授权和撤权测试。独立对话与记忆权限分开授予。
