<p align="center">
  <img src="https://readme.sqnori.com/hero/qq-mote.webp" width="170" alt="cortico-world-qq-mote" />
</p>

<h1 align="center">QQ Mote · 微尘 QQ · cortico-world-qq-mote</h1>

<p align="center">
  通过本机 OneBot v11 把 QQ 群聊和白名单私聊轻巧接给 Coo；支持拍一拍迎新、撤回闭环、小黄脸解码与表情贴图，既能独立搭配普通 Bot，也可与 Mote 协商独立对话。
</p>

<p align="center">
  简体中文 ｜ <a href="./README_en.md">English</a> ｜ <a href="./compatibility.md">兼容实测</a> ｜ <a href="./chat-turn/README.md">接入协议</a> ｜ <a href="./CHANGELOG.md">变更记录</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/badge?label=Cortico&amp;value=World%20API%20v6&amp;tone=lavender&amp;mode=dark" />
    <img src="https://readme.sqnori.com/svg/badge?label=Cortico&amp;value=World%20API%20v6&amp;tone=lavender&amp;mode=light" alt="Cortico World API v6" />
  </picture>
  <a href="https://www.npmjs.com/package/cortico-world-qq-mote">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/npm/cortico-world-qq-mote?mode=dark" />
      <img src="https://readme.sqnori.com/svg/npm/cortico-world-qq-mote?mode=light" alt="npm version" />
    </picture>
  </a>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/badge?label=Code&amp;value=MIT&amp;tone=sky&amp;mode=dark" />
    <img src="https://readme.sqnori.com/svg/badge?label=Code&amp;value=MIT&amp;tone=sky&amp;mode=light" alt="Code: MIT" />
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/badge?label=Node&amp;value=%3E%3D22.13&amp;tone=mint&amp;mode=dark" />
    <img src="https://readme.sqnori.com/svg/badge?label=Node&amp;value=%3E%3D22.13&amp;tone=mint&amp;mode=light" alt="Node >= 22.13" />
  </picture>
</p>

> **Cortico 分层与标签**：`kind = "world"` · `api = 6` · Tags：`im` · `qq` · `external-setup` · `unofficial-api` · 当前版本 `1.2.1` · 验证宿主 `0.2.21`

---

<!-- UNNORI-GALLERY:START -->
<p align="center">
  <img src="https://img.sqnori.com/readme/screenshots/qq-mote/01-cover.webp" width="840" alt="QQ Mote · 微尘 QQ 宣传首图" />
</p>
<!-- UNNORI-GALLERY:END -->

## ✨ 核心能力

- **标准与独立双轨交付**：既可独立搭配 CorMini、CortiV 等普通 Bot 走跨通道 FIFO 串行的标准主会话，也可与 `cortico-bot-mote` `1.2.1` 自动协商 `chat-turn/1` 独立对话，并在「QQ 通道」面板直接切换交付方式。
- **桌面/控制台主动发 QQ 消息**：在非 QQ 现场回合下，Coo 可通过 `qqmote_targets` 查看白名单授权的群聊与好友，再用 `qqmote_send` 按群号、QQ 号、群名、好友备注或昵称主动发送消息；「策略与偏好 → 主动发消息」仅展示首页已配置的白名单好友与监听群，支持「全部白名单」或「逐项勾选」（热生效），标准模式群聊回合自动拦截跨群调用。
- **拍一拍与入群迎新**：群内被拍一拍或有新成员入群时，可分别设为关闭、零模型调用的固定短语随机回复（自动记为本号回声），或调用模型即时生成（可选是否附带近期群聊背景）。
- **消息撤回止损闭环**：收到群聊或私聊撤回通知后，即时撤掉未发出的防抖唤醒与排队轮次、清理现场缓冲与本地 7 天流水账对应文本，并经 `invalidate-message` 通知 Bot 停用关联记忆证据。
- **贴近真人群聊的轻互动**：内置 260+ QQ 原生小黄脸与商城大表情语义解码；首轮确认回复后开启 35 秒同人追听；`qqmote_skip` 支持不发文字只贴轻量回应表情；日常短回复支持独立热生效「分段发送」（最多 2–6 条，共号默认整条发送）；入站 GIF 自动拼出 2×2 四帧预览送入视觉模型。

## 🚀 30 秒连接第一个群

在已有 Bot 的部署中挂载 World 包 `cortico-world-qq-mote`（ID `qqmote`），默认关闭。可独立搭配普通 Bot，也可搭配推荐搭档 `cortico-bot-mote` `1.2.1` 获得逐轮隔离、群友卡与撤回记忆联动。

1. 准备本机 OneBot v11 正向 WebSocket 服务（默认预填 `ws://127.0.0.1:3001`，也支持简写 `127.0.0.1:3001` / `localhost:3001`）。
2. 直接开启 World 并打开 **QQ 通道 → OneBot 连接与状态**：如 NapCat 设了鉴权密钥，直接填入「鉴权密钥」输入框（自动写入部署 `.env` 的 `CORTICO_QQMOTE_TOKEN`）；无密钥留空即可。点击「保存并启用连接」后，未填的登录 QQ 号会自动绑定并在线识别当前 Bot 交付方式（默认 `auto`）。
3. 展开群管理刷新并勾选监听群，点击「保存监听」即可**免重启实时开始接收消息**。

```json
{
  "worlds": {
    "qqmote": {
      "enabled": true,
      "chatMode": "auto",
      "wsUrl": "ws://127.0.0.1:3001",
      "expectedSelfId": "90001",
      "groupIds": "10001",
      "listenGroups": ["10001"]
    }
  }
}
```

## 🧭 聊天交付方式

| `worlds.qqmote.chatMode` | 何时使用 |
| :--- | :--- |
| `standard` 仅标准 | 明确允许共享主会话。使用普通事件并按跨通道 FIFO 串行调度，不探测增强协议。 |
| `isolated` 要求增强 | 推荐用于支持 `chat-turn/1` 的 Bot。核对本次运行公告后协商，每次唤醒独立处理；失败则停止投递。 |
| `auto` 自动 | 优先协商独立对话；允许从未走过增强的账号在无公告或对端明确返回标准时回落到共享主会话。 |
| `legacy` 旧版增强 | 仅当确认对端只支持 `mote-fork v2` 时选择；协商失败停止。 |

**留空不代表同意标准模式。** 扩展会核对本次启动公告、本机已选模式和该登录号的旧增强记录；曾走增强的账号须显式切回 `standard`。变更后重启生效，登录身份核实前的消息不补发。若启动公告已移出最近游标，可在 Bot 接入诊断区复制接入码，选 `isolated` 粘贴到 `accessCode` 后重启 World。

## 💬 唤醒、互动与现场机制

- **唤醒、合批与 35 秒追听**：普通群唤醒默认等 0.8 秒，纯呼叫等 5 秒，补图留 2.5 秒等说明，首轮最多等 8 秒。协商 `followup` 后，首轮回复发送确认（或干净沉默）起 35 秒内，同群原呼叫者可再追问或补图一次；遇到告别短语（如「好的谢谢」）或他人 `@` 立即收起，仍受限流约束。
- **拍一拍与入群迎新（热生效）**：`poke` 与 `welcome` 均可设为 `off`（关闭）、`fixed`（从候选短语随机抽一条发送，零模型开销并记入回声防误判）或 `llm`（由模型生成；可通过 `includeContext` 选择是否附带近期群聊背景）。
- **贴表情跳过与分段发送**：`qqmote_skip` 支持传入 `react`（`like` / `heart` / `laugh` / `doge` / `ok` / `party` / `hug`），不刷文字仅轻贴一个表情。独立热生效的 `split.*` 配置支持按换行 → 句号 → 情绪标点机械切分（保护代码块、列表、网址与小数），最多 `maxParts`（2–6，默认 3）条；共号默认整条发送，额度不足时自动合并回整条原文，机械签名仅在首条开头或末条末尾拼接一次。
- **小黄脸、附件与 GIF 四帧**：自动解码 260+ QQ 原生小黄脸与商城大表情语义；每轮最多 4 个附件（读取与送模各 ≤ 10,000,000 字节，图片最长边 1,536px），入站 GIF 动图自动抽取 `2×2` 四帧拼图以呈现动作变化。旁听轮仅用文字。
- **本地表情库与 7 天流水账**：表情库位于 `<botDir>/worlds/qqmote/stickers/`，支持目录分类、视觉自动打标（`CORTICO_QQMOTE_VISION_KEY`）与安全偷图候选池；7 天纯文字滚动流水账默认开启（0 Token，可设 1–14 天或热关闭），在直唤群聊提供物理隔离的 `qqmote_summary` 与 `qqmote_search`。
- **撤回止损**：收到群聊或私聊撤回通知后，即时撤销未发送的待唤醒/排队轮次、清除现场与流水账对应正文，并向支持 `chat-turn/1` 的 Bot 发送 `invalidate-message` 停用相关记忆证据。

<details>
<summary>⏱️ 默认限流与断线恢复</summary>

`limits` 按滑动窗口统计：个人间隔 10 秒（允许紧接着追问一次）、180 秒 5 次、40 分钟 20 次；超限冷却从 30 秒指数增至 300 秒。群内 10 分钟 20 次；部署 5 秒 3 次、每分钟 16 次、5 分钟最多尝试发送 12 次。个人日限默认关闭。重复短句默认 60 秒内去重，与匿名复读分开处理。断线后自动重连并重新核对登录号与能力；重连前发送权失效，清空现场不会删除 Core 归档或撤回已发消息。

</details>

## 🛡️ 隐私边界与安全防护

> <img src="https://img.sqnori.com/stickers/Nori_plead.webp" width="58" align="left" alt="Nori 拜托提醒" />
> <strong>安全提示</strong>：OneBot 令牌与视觉接口密钥均通过宿主密钥注入，绝不写入聊天现场或配置明文。共号只能识别到账号、无法分辨背后操作者；共用登录端的私聊不会开放跨平台私密记忆。<br clear="left" />

- **仅限本机回环**：WebSocket 强制校验 `ws://127.0.0.1:端口`，不直接暴露到公网；密钥读取 `CORTICO_QQMOTE_TOKEN` 与可选 `CORTICO_QQMOTE_VISION_KEY`。
- **目标锁定与出站过滤**：发送目标与引用由 QQ 端锁定，`chat-turn/1` 只认一次性凭据。回复限定 1–500 字纯文本，拒发链接、凭证、CQ 代码、思考标记及常见报错回显。
- **不透明代号与分区隔离**：现场和搜索结果不写原始 QQ 号或群号；权限代次变更或撤权后立即切换新历史分区，旧引用、附件、摘要和流水账不再拼回。
- **回执诚实结算**：仅 `status: ok`、`retcode: 0` 且带有效消息号的响应计为接受（不代表对方已读）；分开发图部分成功与结果不明均不自动重发。

## 🧩 Cortico 契约、Tags 与 Philosophy 对齐

> <img src="https://img.sqnori.com/stickers/Nori_idea.webp" width="58" align="left" alt="Nori 亮起小灯泡" />
> <strong>设计小思路</strong>：World 只管把群里真实发生的事整理干净、把回执如实带回来；谁该记住什么、怎么开口聊，全交给 Bot 和你决定。<br clear="left" />

- **分层与契约**：`cortico.kind = "world"`，`api = 6`，附 `describe.json` 自描述与 `chat-turn/1` 协商协议。不直接读写任何 Bot 内部记忆库，可随时单独搭配其他 Bot 使用；7 组核心联调记录见 [compatibility.md](./compatibility.md)。
- **Tags 依据（对齐官方 `TAGS.md`）**：
  - `im`：面向即时通讯群聊与白名单私聊的消息桥接。
  - `qq`：接入目标平台为 QQ。
  - `external-setup`：需自行在本机运行 OneBot v11 服务并填写宿主密钥 `CORTICO_QQMOTE_TOKEN`。
  - `unofficial-api`：通过非官方 OneBot v11 协议连接 QQ，而非 QQ 官方 Bot 平台。
- **Philosophy 三原则落点**：
  - **面向未来设计**：通过 `chat-turn/1` 按能力按需协商，不把 World 锁死在单一 Bot 实现里；标准与独立模式共享同一套平台与安全基线。
  - **最小先验干预**：只把守回环地址、白名单、限流、出站脱敏和撤回止损等硬边界；日常聊天、是否贴表情跳过、是否回应拍一拍均由你配置或由 Coo 自然决定。
  - **诚实的认知论**：不把发送接受说成对方已读，不把无图占位编造成画面内容；缺引用、未确认或已被撤回的信息如实标注或清理，绝不伪造现场。

## ⚙️ 常用配置项

| `worlds.qqmote` 下的配置 | 默认值与行为 |
| :--- | :--- |
| `groupIds`、`listenGroups` | 主群号字符串与监听群数组；缺省沿用主群，`[]` 停止群监听。 |
| `expectedSelfId` | 多群、附加群或私聊必填；登录号不符立即停止连接。 |
| `dm.enabled`、`dm.allowUsers` | 默认关闭；仅接白名单对端，默认每 10 分钟 20 次，私聊补史默认关闭。 |
| `proactive.enabled`、`filterMode`、`allowGroups`、`allowUsers`、`allowUnlisted` | 主动发消息热生效配置：默认开启且 `filterMode` 为 `all`（跟随首页监听群与私聊白名单好友），可切 `custom` 逐项勾选；`allowUnlisted` 默认关闭（开启后允许填任意数字号码并指定 `targetType`）。 |
| `dedicatedLogin`、`sharedAccount` | 专用登录与共号开关均默认关闭；共号优先于专用声明，需逐群核对伙伴授权。 |
| `ignoreUsers`、`sharedBotPeers` | 免唤醒名单仅控唤醒、不决定身份；第三方共号命中 Bot 特征的消息不唤醒、不作记忆证据。 |
| `wakeWords`、`wakeOnReply`、`backfill` | 唤醒词默认空；引用唤醒与群补史默认开启（受历史分区约束）。 |
| `poke`、`welcome` | 拍一拍与入群迎新，均支持 `off` / `fixed` / `llm` 及 `includeContext`（默认关闭，LLM 提示词允许模型自主选择沉默，热生效）。 |
| `scene.maxLines`、`maxTokens`、`maxAgeHours` | 默认 80 行、4,800 估算 Token、12 小时（范围 10–100、800–12,000、1–24）。 |
| `split.enabled`、`allowInSharedAccount` | 独立热生效分段发送（默认开启；共号默认整条发送，平滑兼容旧 `scene.splitBubbles`）。 |
| `split.maxParts`、`pace`、`maxTotalSec` | 默认最多 3 条（2–6）、停顿 `normal`（`none`/`fast`/`normal`/`slow`）、单次最长停顿 8 秒（0–30），热生效。 |
| `limits.*`、`groupLimits` | 滑动窗口限流全部热生效；面板提供安静陪伴 / 日常聊天 / 活跃互动 / 自定义四档预设及按群独立覆盖。 |
| `media.enabled`、`stickers.enabled` | 入站附件（含 GIF 四帧拼图）默认开启；出站本地表情默认关闭（放图后开启）。 |
| `archive.enabled`、`digest.enabled`、`ambient.enabled` | 7 天纯文字滚动流水账默认开启（0 Token）；后台消化与主动旁听默认关闭（需 Bot 能力支持）。 |

界面语言覆写位于 `<dataDir>/qqmote/locales/<language>.json`。

## 📦 升级与回退

升级前先停写，备份 World 包、配置、数据目录、表情库与数据库旁文件。搭配旧版微尘时建议先升级 Bot（旧 Bot `0.8.0` 须选 `legacy`）。各登录账号的交付状态位于 `<dataDir>/qqmote/delivery/`，请通过交付模式选择器切换，勿通过删除记录改变模式。回退时停写并另存新数据，再成套恢复匹配的旧包、配置、流水账与交付状态。

## 🧰 全部暴露工具、事件与本地验证

<details>
<summary>📋 展开查看工具、事件与离线校验命令</summary>

| 名称 | 类型 / 标签 | 权限与用途 |
| :--- | :--- | :--- |
| `qqmote_reply` | 工具 · `speak` | 回复当前群聊或私聊目标（1–500 字纯文本，可选附一张本地表情 `sticker` 与目录 `stickerFolder`）。 |
| `qqmote_skip` | 工具 · `flow` | 决定本轮不发文字直接结束；可选 `react` 仅贴一个轻量表情（`like` / `heart` / `laugh` / `doge` / `ok` / `party` / `hug`）。 |
| `qqmote_summary` | 工具 · `read` | 只读查看本群今天、昨天或近 7 天已整理的阶段摘要（需开启流水账且在直唤群聊可用）。 |
| `qqmote_search` | 工具 · `read` | 按关键词或发言人检索本群近 7 天纯文字流水账，物理隔离于当前群。 |
| `qqmote_targets` | 工具 · `read` | 只读查看已授权主动发消息的 QQ 群与好友名单（群名/群号、备注/昵称/QQ 号），默认仅限白名单目标。 |
| `qqmote_send` | 工具 · `act` | 在非 QQ 现场回合按群号、QQ 号、群名或好友备注/昵称主动发送一条 QQ 消息（可附本地表情）。 |
| `qqmote.scene` | 事件 · `snapshot` | 携带当前唤醒现场与至多 4 个附件。 |
| `qqmote.result` | 事件 | 记录独立对话回执与各阶段耗时指标。 |
| `qqmote.start` | 内部事件 | 仅归档的本次启动标记，用于核对能力公告。 |

- **本地全量验证**（源码根目录、依赖齐备）：`pnpm run verify`（类型检查、WebUI 类型与构建、契约检查及单元测试）。
- **独立契约校验**（随包离线可跑）：`node chat-turn/check.mjs`；协议说明见 [chat-turn/schema.json](chat-turn/schema.json)、[examples.json](chat-turn/examples.json) 与 [reference.mjs](chat-turn/reference.mjs)。

</details>

<!-- 1. 明暗自适应四角星渐隐分割线 -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/divider?mode=dark" />
    <img src="https://readme.sqnori.com/svg/divider?mode=light" alt="divider" width="100%" />
  </picture>
</p>

<!-- 2. 云纪的 Cortico 扩展家族（Unnori Suite） -->
<details>
<summary>✨ 云纪的 Cortico 扩展家族（Unnori Suite）</summary>

<!-- UNNORI-SUITE:START -->
<p align="center">
  <a href="https://readme.sqnori.com/suite?from=cortico-world-qq-mote">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/suite?current=cortico-world-qq-mote&amp;mode=dark" />
      <img src="https://readme.sqnori.com/svg/suite?current=cortico-world-qq-mote&amp;mode=light" alt="云纪的 Cortico 扩展家族（实时目录）" width="100%" />
    </picture>
  </a>
</p>
<p align="center"><sub>云端实时热更新 — 点击上方卡片打开可点击的 GitHub / npm 传送门：<a href="https://readme.sqnori.com/suite?from=cortico-world-qq-mote">readme.sqnori.com/suite</a></sub></p>
<!-- UNNORI-SUITE:END -->

</details>

<!-- 3. 专属动态小纸条卡片 -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/note/@qq-mote?mode=dark" />
    <img src="https://readme.sqnori.com/note/@qq-mote?mode=light" alt="Cat Note" />
  </picture>
</p>

<!-- 4. 自制 OC 举牌计数器 -->
<p align="center">
  <img src="https://counter.sqnori.com/@Unnori.cortico-world-qq-mote?length=5&amp;height=112&amp;gap=2&amp;hd=1" alt="Visits" />
</p>

<!-- 5. 折叠赞赏区 -->
<!-- UNNORI-TIP:START -->
<details>
<summary>☕ 请小狐狸喝杯奶茶（微信赞赏 · 爱发电与鸣谢名单）</summary>

<p align="center">
  <em>“有钱的捧个钱场，没钱的捧个人场～啥都不捧也可以～祝身体倍儿棒！”</em><br/>
  <strong>优先推荐微信赞赏（0% 平台抽成，直接到账个人钱包）</strong>；微信扫码可<strong>自定义金额</strong>并选择<strong>匿名</strong>或<strong>留言</strong>。
</p>

<p align="center">
  <img src="https://img.sqnori.com/2026/11/d2f19471e015c047bdeaf020ac6a3ea8.jpg" width="210" alt="米诺Minus 的微信赞赏码" />
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://img.sqnori.com/stickers/Nori_love.webp" width="196" alt="云纪递爱心表情包（画师：米画师 @十一飒）" />
</p>

<p align="center">
  也可前往官方爱发电支持（约 6% 平台抽成，同样支持自定义与留言）：<a href="https://ifdian.net/a/nori-studio">ifdian.net/a/nori-studio</a><br/>
  想上鸣谢名单的朋友，请在打赏/发电留言中写下希望展示的昵称；未留言则默认匿名致谢（保护隐私）。
</p>

<p align="center">
  <a href="https://readme.sqnori.com/sponsor?from=cortico-world-qq-mote">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/credits?mode=dark" />
      <img src="https://readme.sqnori.com/svg/credits?mode=light" alt="鸣谢名单（仅展示最新几位）" />
    </picture>
  </a>
</p>
<p align="center"><sub>独立赞助与完整鸣谢页（双语同步）：<a href="https://readme.sqnori.com/sponsor?from=cortico-world-qq-mote">readme.sqnori.com/sponsor</a></sub></p>

<p align="center">
  <sub>
    右侧表情包画师：米画师 <a href="https://www.mihuashi.com/profiles/368212">@十一飒</a> ｜ 约稿人：@云纪<br/>
    允许日常聊天用作表情包，<strong>严禁 AI 生图/训练投喂、冒作个人 OC 或任何商业用途</strong>，完整条款见 <a href="https://img.sqnori.com/stickers/LICENSE">stickers/LICENSE</a> 与 <a href="./ASSETS_LICENSE.md">ASSETS_LICENSE.md</a>。
  </sub>
</p>

</details>
<!-- UNNORI-TIP:END -->

<!-- 6. 轻量撒花感谢语 + 三 OC 联名署名章 + 分层版权一行说明 -->
<p align="center">
  <img src="https://img.sqnori.com/stickers/Nori_sparkle.webp" width="56" align="middle" alt="Nori 抱爱心撒花" />
  &nbsp;如果这个小扩展正好帮到你，欢迎点颗 Star 或在赞赏栏留句话，三只小家伙都会超开心～
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/crest?mode=dark" />
    <img src="https://readme.sqnori.com/svg/crest?mode=light" alt="Made with love by 云纪 & 云洄 & Gemini" />
  </picture>
</p>

<p align="center">
  <sub>
    代码与技术文档遵循 <a href="./LICENSE">MIT</a>；云纪表情包（<code>Nori_*.webp</code>）画师：米画师 <a href="https://www.mihuashi.com/profiles/368212">@十一飒</a>（约稿人 @云纪，见 <a href="https://img.sqnori.com/stickers/LICENSE">stickers/LICENSE</a>）；界面图标另行许可，AI 辅助生成的装饰配图含二创改造形象，详见 <a href="./ASSETS_LICENSE.md">ASSETS_LICENSE.md</a>。
  </sub>
</p>
