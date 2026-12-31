<p align="center">
  <img src="https://readme.sqnori.com/hero/qq-mote.webp" width="170" alt="cortico-world-qq-mote" />
</p>

<h1 align="center">QQ Mote · cortico-world-qq-mote</h1>

<p align="center">
  Bridge QQ groups and allowlisted DMs to Coo over local OneBot v11—with poke &amp; welcome responders, recall stop-loss, emoji decoding and reaction-only skips. Works standalone or paired with Mote for isolated turns.
</p>

<p align="center">
  <a href="./README.md">简体中文</a> ｜ English ｜ <a href="./compatibility.md">Compatibility</a> ｜ <a href="./chat-turn/README_en.md">Protocol</a> ｜ <a href="./CHANGELOG.md">Changelog</a>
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

> **Cortico Layer & Tags**: `kind = "world"` · `api = 6` · Tags: `im` · `qq` · `external-setup` · `unofficial-api` · Version `1.2.1` · Tested on Cortico `0.2.21`

---

<!-- UNNORI-GALLERY:START -->
<p align="center">
  <img src="https://img.sqnori.com/readme/screenshots/qq-mote/01-cover-en.webp" width="840" alt="QQ Mote Cover" />
</p>
<!-- UNNORI-GALLERY:END -->

## ✨ Highlights

- **Standard or isolated delivery**: Runs standalone with CorMini, CortiV or other Bots via a cross-channel FIFO standard queue, or negotiates `chat-turn/1` isolation with `cortico-bot-mote` `1.2.1`. Switch delivery mode directly from the Channels panel.
- **Proactive QQ messaging from desktop or console**: Outside active QQ turns, Coo can inspect allowlisted targets via `qqmote_targets` and send messages via `qqmote_send` by group ID, QQ ID, group name, friend remark, or nickname. **Tuning → Proactive Messaging** shows only the friends and listening groups already allowlisted on the Channels home tab (switching between all allowlisted or per-target checkboxes with hot reload), with automatic cross-group guards during active standard-mode QQ group turns.
- **Poke & welcome responders**: React to group pokes and new-member joins with `off`, zero-token random `fixed` phrases (registered as bot echoes so they never pollute memory), or `llm` replies with optional recent-chat context.
- **Recall stop-loss loop**: On group or DM recall notices, immediately cancels pending debounced wakes and queued turns, strips affected lines from live buffers and the 7-day text archive, and sends `invalidate-message` so compatible Bots suspend linked memories.
- **Natural group chat feel**: Decodes 260+ QQ QFace and `mface` stickers, opens a 35s follow-up window anchored to confirmed delivery, supports reaction-only skips via `qqmote_skip.react`, offers hot-reload multi-bubble splitting (2–6 parts; whole message by default on shared logins), and renders inbound GIFs as 2×2 four-frame vision grids.

## 🚀 30-Second Quick Start

Mount `cortico-world-qq-mote` (World ID `qqmote`) in an existing Bot deployment. It starts disabled. Pair with `cortico-bot-mote` `1.2.1` for isolated turns, member cards and recall-linked memory suspension.

1. Start a local OneBot v11 forward WebSocket server (pre-filled with `ws://127.0.0.1:3001`; shorthands like `127.0.0.1:3001` or `localhost:3001` are normalized automatically).
2. Enable the World and open **QQ Channels → OneBot Connection**: if your OneBot server requires an Access Token, enter it directly in the panel (saved to `.env` as `CORTICO_QQMOTE_TOKEN`, or leave blank if unset). Click **Save & enable**—blank `expectedSelfId` binds automatically on first login, and `chatMode` defaults to `auto`.
3. Refresh and check your groups, then click **Save listeners** to start listening immediately with no restart required.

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

## 🧭 Delivery Modes

| `worlds.qqmote.chatMode` | When to use |
| :--- | :--- |
| `standard` | Explicitly allow a shared main session. Uses ordinary events with cross-channel FIFO ordering; no probing. |
| `isolated` | Recommended for `chat-turn/1` Bots. Verifies the current run's offer and isolates each wake; stops if negotiation fails. |
| `auto` | Prefers isolation. Lets logins with no prior enhanced record fall back to standard when no offer exists or standard is returned. |
| `legacy` | For confirmed `mote-fork v2` Bots only; stops if negotiation fails. |

**Leaving it blank does not authorize standard mode.** QQ checks the current run's offer, saved selection and prior enhanced history; logins that previously used isolation must explicitly switch to `standard`. Restart after changing modes; pre-verification messages are never replayed. If the announcement fell outside the cursor window, copy the run code from Bot diagnostics, select `isolated`, paste it into `accessCode` and restart the World.

## 💬 Wakes, Interactions & Scene Mechanics

- **Batching & 35s follow-ups**: Ordinary wakes wait 0.8s, bare calls wait 5s, pictures wait 2.5s for a caption (8s first-turn cap). After a confirmed reply or clean skip with `followup` negotiated, the caller gets 35s to add one follow-up or image. Closing phrases (e.g. "ok thanks") or another member's `@` close the window immediately; rate limits still apply.
- **Poke & welcome (hot reload)**: Both `poke` and `welcome` support `off`, `fixed` (random preset phrase, zero model calls, echo-marked), and `llm` (with optional `includeContext` toggle to attach recent group chat).
- **Reaction-only skip & multi-bubble split**: `qqmote_skip` accepts `react` (`like` / `heart` / `laugh` / `doge` / `ok` / `party` / `hug`) to acknowledge without sending text. Hot-reload `split.*` settings divide replies by newline → sentence period → emotive punctuation (protecting code blocks, lists, URLs and decimals), capped at `maxParts` (2–6, default 3). Shared logins send whole messages by default, low quota auto-merges back to one bubble, and mechanical signatures attach once at the first or last bubble.
- **QFace, attachments & GIF grids**: Decodes 260+ native QFace and `mface` codes; allows up to 4 attachments per turn (10,000,000-byte input/model caps, 1,536px long edge) and converts inbound GIFs into 2×2 four-frame grids. Ambient turns remain text-only.
- **Local stickers & 7-day text archive**: The sticker library at `<botDir>/worlds/qqmote/stickers/` supports folders, vision auto-tagging (`CORTICO_QQMOTE_VISION_KEY`) and safe candidate collection. The 7-day text archive defaults on (0 tokens, 1–14 days, hot toggle) and unlocks isolated `qqmote_summary` and `qqmote_search` in direct group wakes.
- **Recall stop-loss**: Group and DM recall notices cancel unsent debounced wakes and queued turns, scrub matching text from buffers and archives, and send `invalidate-message` over `chat-turn/1`.

<details>
<summary>⏱️ Default limits & recovery</summary>

`limits` uses rolling windows: 10s per speaker (one quick follow-up allowed), 5 wakes per 180s and 20 per 40m; cooldown scales from 30s to 300s. Group cap: 20 per 10m. Deployment caps: 3 per 5s, 16 per minute and 12 send attempts per 5m. Daily speaker caps default off. Duplicate short wakes are filtered for 60s separately from anonymous repeats. Reconnects re-verify login and negotiated capabilities, expiring old send rights without deleting Core logs or recalling sent messages.

</details>

## 🛡️ Privacy & Security Boundaries

> <img src="https://img.sqnori.com/stickers/Nori_plead.webp" width="58" align="left" alt="Nori pleading reminder" />
> <strong>Security Note</strong>: OneBot tokens and vision keys are injected via host secrets and never written into scenes or plain config. Shared logins identify an account rather than its operator, so DMs on shared logins never unlock cross-platform private memories.<br clear="left" />

- **Loopback only**: WebSocket connections require `ws://127.0.0.1:port`. Secrets use `CORTICO_QQMOTE_TOKEN` and optional `CORTICO_QQMOTE_VISION_KEY`.
- **Locked targets & outbound guards**: QQ pins destination and quote target; `chat-turn/1` enforces one-shot tickets. Replies accept 1–500 plain-text chars and block URLs, credentials, CQ codes, reasoning tags and error dumps.
- **Opaque tokens & history isolation**: Scenes and searches omit raw QQ/group IDs. Revocations or audience shifts rotate the history partition so old quotes, media, summaries and archive rows stay isolated.
- **Honest delivery receipts**: Acceptance requires OneBot `status: ok`, `retcode: 0` and a valid message ID (never implies read status). Partial separate-sticker delivery and uncertain results never auto-retry.

## 🧩 Cortico Contract, Tags & Philosophy

> <img src="https://img.sqnori.com/stickers/Nori_idea.webp" width="58" align="left" alt="Nori lightbulb idea" />
> <strong>Design Note</strong>: A World keeps platform facts clean and delivery receipts honest—what to remember and how to speak belong to the Bot and to you.<br clear="left" />

- **Contract & layer**: `cortico.kind = "world"`, `api = 6`, with `describe.json` and `chat-turn/1`. Never reads or writes any Bot's memory DB directly; see [compatibility.md](./compatibility.md) for the seven-pair integration table.
- **Tag rationale (`TAGS.md`)**:
  - `im`: Bridges instant messaging groups and allowlisted DMs.
  - `qq`: Connects to QQ.
  - `external-setup`: Requires a local OneBot v11 service and host secret `CORTICO_QQMOTE_TOKEN`.
  - `unofficial-api`: Uses unofficial OneBot v11 rather than QQ's official Bot API.
- **Philosophy alignment**:
  - **Future-facing design**: Negotiates capabilities over `chat-turn/1` instead of coupling to a single Bot; standard and isolated paths share one safety baseline.
  - **Minimal prior intervention**: Enforces hard boundaries (loopback, allowlists, rate limits, outbound filtering, recall stop-loss) while leaving reply style, reaction skips and poke/welcome choices to you and Coo.
  - **Honest epistemology**: Never equates server acceptance with read receipts or fabricates unseen images; missing quotes, uncertain sends and recalled lines are clearly marked or cleared.

## ⚙️ Configuration

| Under `worlds.qqmote` | Default & behavior |
| :--- | :--- |
| `groupIds`, `listenGroups` | Primary group ID string and listener array; omit to follow primary, `[]` stops group listeners. |
| `expectedSelfId` | Required for extra groups or DMs; mismatched logins stop connection. |
| `dm.enabled`, `dm.allowUsers` | Off. Allowlisted peers only; default 20 wakes per 10m; DM backfill off. |
| `proactive.enabled`, `filterMode`, `allowGroups`, `allowUsers`, `allowUnlisted` | Hot-reload proactive messaging: enabled by default with `filterMode: "all"` (all listening groups & DM allowlist friends from Channels), or switch to `"custom"` for per-target checkboxes; `allowUnlisted` defaults off (allows explicit numeric IDs with `targetType`). |
| `dedicatedLogin`, `sharedAccount` | Both off. Shared status overrides dedicated status and requires per-group partner grants. |
| `ignoreUsers`, `sharedBotPeers` | Ignore list suppresses wakes without changing identity; matched shared-account Bot lines never wake or serve as evidence. |
| `wakeWords`, `wakeOnReply`, `backfill` | Empty wake words; quote wake and group backfill on by default (subject to history partitioning). |
| `poke`, `welcome` | `off` / `fixed` / `llm` with optional `includeContext` (default off; LLM prompts let Coo stay silent; hot reload). |
| `scene.maxLines`, `maxTokens`, `maxAgeHours` | Defaults 80 lines, 4,800 tokens, 12h (ranges 10–100, 800–12,000, 1–24). |
| `split.enabled`, `allowInSharedAccount` | Hot-reload multi-bubble splitting (default on; shared logins send whole messages by default; keeps legacy `scene.splitBubbles` fallback). |
| `split.maxParts`, `pace`, `maxTotalSec` | Default 3 parts (2–6), `normal` pace (`none`/`fast`/`normal`/`slow`), 8s max total pause (0–30s); hot reload. |
| `limits.*`, `groupLimits` | Rolling-window limits hot-reload live; WebUI adds Quiet / Daily / Active / Custom presets and per-group overrides. |
| `media.enabled`, `stickers.enabled` | Incoming media (with GIF 2×2 grids) defaults on; outgoing local stickers default off. |
| `archive.enabled`, `digest.enabled`, `ambient.enabled` | 7-day text archive defaults on (0 tokens); digests and ambient turns default off (require Bot support). |

Locale overrides live at `<dataDir>/qqmote/locales/<language>.json`.

## 📦 Upgrade & Rollback

Stop writes and back up the World package, configuration, data directory, sticker library and DB sidecars. Upgrade Mote first when possible (older Bot `0.8.0` requires `legacy`). Per-login delivery state lives at `<dataDir>/qqmote/delivery/`; use the mode selector instead of deleting records. To roll back, stop writes, save new data separately, then restore matching packages, configs, archive and delivery state together.

## 🧰 Tools, Events & Local Verification

<details>
<summary>📋 Expand tools, events & offline check commands</summary>

| Name | Kind / Tag | Access & purpose |
| :--- | :--- | :--- |
| `qqmote_reply` | Tool · `speak` | Replies to the current group or DM target (1–500 plain-text chars; optional `sticker` and `stickerFolder`). |
| `qqmote_skip` | Tool · `flow` | Ends silently without text; optional `react` (`like` / `heart` / `laugh` / `doge` / `ok` / `party` / `hug`) posts a light reaction. |
| `qqmote_summary` | Tool · `read` | Reads prepared group summaries (`today`, `yesterday`, `7d`) when archive is enabled on direct group wakes. |
| `qqmote_search` | Tool · `read` | Searches up to 7 days of redacted text-only archive in the current group by keyword or speaker. |
| `qqmote_targets` | Tool · `read` | Lists allowlisted QQ groups and friends (names, remarks, nicknames, and IDs) authorized for proactive messaging. |
| `qqmote_send` | Tool · `act` | Proactively sends a QQ message outside QQ turns by group ID, QQ ID, group name, remark, or nickname (optional local sticker). |
| `qqmote.scene` | Event · `snapshot` | Current conversation frame with up to 4 attachments. |
| `qqmote.result` | Event | Isolated-turn receipt and stage latency metrics. |
| `qqmote.start` | Internal event | Archive-only run marker for offer verification. |

- **Full local verification** (source checkout with dependencies): `pnpm run verify` (typechecks, WebUI build, contract checks and tests).
- **Standalone contract check** (works offline from the packed tarball): `node chat-turn/check.mjs`. See [chat-turn/schema.json](chat-turn/schema.json), [examples.json](chat-turn/examples.json) and [reference.mjs](chat-turn/reference.mjs).

</details>

<!-- 1. Adaptive four-pointed star divider -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/divider?mode=dark" />
    <img src="https://readme.sqnori.com/svg/divider?mode=light" alt="divider" width="100%" />
  </picture>
</p>

<!-- 2. Unnori Suite -->
<details>
<summary>✨ Unnori's Cortico Extension Suite</summary>

<!-- UNNORI-SUITE-EN:START -->
<p align="center">
  <a href="https://readme.sqnori.com/suite?lang=en&amp;from=cortico-world-qq-mote">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/suite?current=cortico-world-qq-mote&amp;mode=dark&amp;lang=en" />
      <img src="https://readme.sqnori.com/svg/suite?current=cortico-world-qq-mote&amp;mode=light&amp;lang=en" alt="Unnori's Cortico Extension Suite (Live Directory)" width="100%" />
    </picture>
  </a>
</p>
<p align="center"><sub>Live cloud directory — click the card above to open clickable GitHub &amp; npm links at <a href="https://readme.sqnori.com/suite?lang=en&amp;from=cortico-world-qq-mote">readme.sqnori.com/suite</a>.</sub></p>
<!-- UNNORI-SUITE-EN:END -->

</details>

<!-- 3. Random English studio note card -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/note/@qq-mote?mode=dark&amp;lang=en" />
    <img src="https://readme.sqnori.com/note/@qq-mote?mode=light&amp;lang=en" alt="Studio Note" />
  </picture>
</p>

<!-- 4. Custom OC visit counter -->
<p align="center">
  <img src="https://counter.sqnori.com/@Unnori.cortico-world-qq-mote?length=5&amp;height=112&amp;gap=2&amp;hd=1" alt="Visits" />
</p>

<!-- 5. Collapsible tip jar -->
<!-- UNNORI-TIP-EN:START -->
<details>
<summary>☕ Buy the Little Fox a Milk Tea (Afdian, WeChat Tip &amp; Credits)</summary>

<p align="center">
  <em>"Support with a tip if you can, or just stop by and say hi—no pressure at all, wishing you good health!"</em><br/>
  <strong>Recommended for international users — Afdian:</strong> <a href="https://ifdian.net/a/nori-studio">ifdian.net/a/nori-studio</a> (supports custom amounts &amp; messages; ~6% platform fee, whereas WeChat Pay below has <strong>0% fee</strong>).
</p>

<p align="center">
  <img src="https://img.sqnori.com/2026/11/d2f19471e015c047bdeaf020ac6a3ea8.jpg" width="210" alt="WeChat Tip QR Code" />
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://img.sqnori.com/stickers/Nori_love.webp" width="196" alt="Nori Love Sticker (Artist: MihuaShi @十一飒)" />
</p>

<p align="center">
  <strong>WeChat Pay (0% platform fee, straight to personal wallet):</strong> supports custom amounts, <strong>anonymous tips</strong>, and optional messages.<br/>
  Want to be in the credits? Leave your preferred display name in the message — otherwise I'll keep you anonymous to respect your privacy.
</p>

<p align="center">
  <a href="https://readme.sqnori.com/sponsor?lang=en&amp;from=cortico-world-qq-mote">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/credits?mode=dark&amp;lang=en" />
      <img src="https://readme.sqnori.com/svg/credits?mode=light&amp;lang=en" alt="Supporters &amp; Credits (Latest Only)" />
    </picture>
  </a>
</p>
<p align="center"><sub>Standalone sponsor &amp; full credits page: <a href="https://readme.sqnori.com/sponsor?lang=en&amp;from=cortico-world-qq-mote">readme.sqnori.com/sponsor</a></sub></p>

<p align="center">
  <sub>
    Sticker artist: MihuaShi <a href="https://www.mihuashi.com/profiles/368212">@十一飒</a> | Commissioner: @云纪 (Nori)<br/>
    Free for personal chat stickers; <strong>no AI training/generation, no claiming as your own OC, and no commercial use</strong>. See <a href="https://img.sqnori.com/stickers/LICENSE">stickers/LICENSE</a> &amp; <a href="./ASSETS_LICENSE.md">ASSETS_LICENSE.md</a>.
  </sub>
</p>

</details>
<!-- UNNORI-TIP-EN:END -->

<!-- 6. Thank-you line + English Studio Crest -->
<p align="center">
  <img src="https://img.sqnori.com/stickers/Nori_sparkle.webp" width="56" align="middle" alt="Nori Sparkle" />
  &nbsp;If this extension helped you out, a Star or a quick note makes all three of us super happy!
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://readme.sqnori.com/svg/crest?mode=dark&amp;lang=en" />
    <img src="https://readme.sqnori.com/svg/crest?mode=light&amp;lang=en" alt="Made with love by Nori, Yuni & Gemini" />
  </picture>
</p>

<p align="center">
  <sub>
    Code and technical docs: <a href="./LICENSE">MIT</a>. Commissioned Nori stickers (<code>Nori_*.webp</code>) by MihuaShi <a href="https://www.mihuashi.com/profiles/368212">@十一飒</a> (commissioned by @云纪, see <a href="https://img.sqnori.com/stickers/LICENSE">stickers/LICENSE</a>); UI icons are licensed separately. For icon terms and AI-assisted decorative images (including fan-art adaptations), see <a href="./ASSETS_LICENSE.md">ASSETS_LICENSE.md</a>.
  </sub>
</p>
