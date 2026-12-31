# chat-turn/1 · Integration guide

[中文](README.md) · [Draft-07 schema](schema.json) · [Synthetic examples](examples.json) · [Reference tool](reference.mjs) · [Contract checks](check.mjs)

This is an agreement between extensions on Cortico 0.2.21. The World owns platform identities, wake rules and delivery. The Bot owns model calls, memory and permissions. Each package includes the complete kit. There is no shared runtime dependency.

## 🧭 Choose an entry point

Keep existing events and native tools for ordinary delivery. See the [compatibility report](../compatibility.md) for tested limits. To identify conversations and candidates, put the `ordinary` example in `meta.chat` and keep readable `text` on the external event. Omit `session`. Optional access to the bound speaker’s public details also requires `implementation`, `turn`, a verified `replyTool` taking only `turn` and `text`, one message and explicit local permission. These batches leave no tail.

For independent context, implement the exchange below. Start with one live text message and `capabilities: []`. A World never needs to implement memory tools. Choose one delivery path per trigger.

## 📨 From announcement to reply

The example `event` shows the **stored** envelope. Replace synthetic values, use real millisecond timestamps and generate fresh random values. Encode requests as JSON strings in `CognitionRequest.brief`. Check for `error` before decoding `CognitionResult.text`.

| Step | Contract |
|---|---|
| Announce | In `onStart`, the Bot uses `core.store.append` with `source: persona`, both `senderKey` and `type` set to `persona.chat_turn`, `origin: internal`, `contextDelivery: archive-only` and the `offer` example as `meta`. Do not wake `main`. |
| Discover | If `host.cognition` exists, look back at most 4,096 cursors for that internal source and sender. Archive a content-free internal start marker with `{deliver:false}`. Require exactly one well-formed announcement from the marker’s `run`. A manual `{run,v,offer}` replaces the lookup only. Never probe an unknown Bot. |
| Negotiate | Send `hello` with `tools:[replyTool]`. Supply `generation` or use the nonce as its default. Check version and nonce. Use the returned `session`, negotiated capabilities and `maxSlots` (1–8) only for `isolated`. Require local consent for `standard`. Stop on `denied`, conflict or missing required isolation. Negotiate again on reconnect. |
| Archive | Freeze login, connection, destination, thread, message and deadline on receipt. Call `pushEvent` with `origin: external`, a short marker for `text`, structured content and `{deliver:false}`. The host supplies `run`, `cursor` and `contextDelivery`. |
| Request | Send the `turn` request with that archive reference, a fresh `replyTicket` and the World’s selected tools. The Bot checks `ctx.worldId`, mount, permissions, freshness and stored fields. Rebuild the model input from structure. Block isolated frames, stale runs and mixed audiences from `main`, including after a restart. |
| Send | The public `turn` only identifies the attempt. Expose `text` to the model. The Bot rechecks the lease and inserts the secret ticket as the native tool’s `turn`. The World claims its frozen target before any await and rechecks permission, cancellation and expiry immediately before sending. |
| Finish | Return a `receipt` and revoke the ticket. On cancellation, stop local sends first, then send `cancel`. Keep tickets out of archives, prompts, logs, tails, tool results and receipts. |

Use one non-streaming `speak` tool with `endsTurn:true`, an object schema and `additionalProperties:false`. Reject routing parameters. Choose any valid tool name outside the `mote_` prefix. `stickers` permits two additional string fields, `sticker` and `stickerFolder`. Map auxiliary names to `skip` (terminal `flow`) or `archive` (read-only `read`). Request 1–4 tools including the reply.

## 🔎 Messages and identity

- Use stable opaque strings for the identity `namespace`, `platform`, tenant or `instance`, and login `account`. `implementation.package/version/identity` is self-reported. Core checks the calling World and its tools, not package authenticity. Verify the installed implementation locally.
- With `member-actors`, `member` uses the same identity keys as legacy `human`. Neither proves a human operator. `sharedPeer:true` identifies an external shared account; `peerBot:true` excludes only that history row from memory evidence. Otherwise retain the old format. Paired QQ may send `fresh:true` on initial `history` to start memory only if local records are also empty. It cannot override an existing grant.
- Set `conversation.thread:null` only when there is no subthread. A DM must identify its sole `peer` by actor reference and declare `localAudience`. Personal DM access requires a dedicated login, `noCopies:true`, one non-shared peer, a verified binding and local permission.
- Actor scope is `account`, `room` or `thread`. Never promote a room-local identifier. References are temporary. A `shared` speaker can trigger a group turn only; shared login recognition also requires `echoChecked` and complete direct text.
- Order messages by receipt. The final row alone is `live`; its `ref` must match `trigger`, and its stable `id` must match `triggerKey` in isolated mode. Keep row references and IDs unique. `replyTo` names an earlier row; `mentions` names actors. Anonymous repeats have no actor. Quotes, forwards, transcripts and truncated text are not complete first-person evidence.
- Limits: 100 rows, 1,500 actors, 4 attachments and 12,000 estimated tokens after rendering. Validate ordinary structured events within 30 seconds of local receipt, isolated scenes within 60 seconds. Execution lasts at most 90 seconds. Direct evidence requires complete original speech, at most 4,096 code points and less than 60 seconds of clock skew. Check references, uniqueness, age, budgets and permissions in code in addition to validating the schema.

## 🧩 Optional capabilities and retries

| Capability | Rule |
|---|---|
| `history` | Request a `historyToken` before collecting history, or obtain one in the first live receipt. Match it in both archive and request for history, attachments, references, forwards, retrieval or incremental input. Start a new segment on rotation. Never relabel old data. Without agreement, send only current live text. |
| `local-detail` | For local group receipts, send `generation`, `detailCursor` (scene cursor) and `detailTurn` with `history`. Require `detailAllowed:true`, a turn accepted under the same uninterrupted grant and a matching group archive entry before displaying an earlier segment. This does not apply to DMs or change model history. |
| `archive`, `warm` | Both require `history`. Search only this segment and return plain text without tickets or attachments. Mote rechecks access on return and records only success or failure in the tool log. Warm slots start at `seq:1`. Reuse only a matching `id` and sequence with `kept:true`. Set `sealAfter:true` for media or follow-ups. |
| `receipt` | Encode the `delivery` example in tool result `text`. `accepted` means platform acceptance. Other values: `queued`, `rejected`, `unknown`, `partial`. A success string or missing `failed` flag proves nothing. The Boolean `accepted` on the turn refers to Bot admission. Silence and cancellation use `skipped` and `cancelled`. |
| `invalidate-message` | An approved World can report edits or withdrawals by original conversation, message ID and `version:1`. Block pending saves or suspend dependent memories. Duplicates are idempotent. Without notifications, evidence reflects what was known at save time. |
| `ambient`, `followup`, `skip`, `stickers` | Negotiate ambient participation, limited follow-ups, silence and styling separately. Ambient and follow-up turns cannot write cards or keepsakes. |
| `legacy-keys`, `legacy-tasks` | Optional compatibility. Key adoption needs local verification. Legacy v2 background jobs cannot send. New integrations can omit both. |
| `attachments` (1.1) | Only after negotiation may the reply tool declare optional short-ref `attachments` (`A1..An`/`P1..Pn`, max 4) and emit per-unit `items` / `messageId` in delivery receipts. Omitted prior to negotiation to preserve 1.0 compatibility. |
| `deferred-delivery` (1.1) | Allows the channel to initiate an isolated `op:"delivery-turn"` for a durable binding (reply + skip only; no ACT or memory writes). Backlogs >=24h set `askConfirmationOnly:true`. |
| `artifact-catalog` (1.1) | Read-only paginated catalog search returning sanitized short refs (`P1..Pn`) without disk paths; revocation bumps `catalogEpoch` to invalidate old refs. |
| `room-policy` (1.1) | Channel-initiated `op:"message-revoked"` notification to invalidate pending confirmations and published artifact resend mappings alongside real-time room policy checks. |

Only `{error:"Turn busy"}` explicitly signals a retryable refusal within the original deadline. `resetHistory:true` and `warmReset:true` share a single rebuild allowance before admission, with `ok:false`, `calls:0`, `delivery:"skipped"` and no actual send. Keep the trigger key, replace the turn, archive and ticket. After history rotation, strip all earlier rows, quoted bodies, deltas, attachments and expansions. Stop if the current text cannot be separated. Never replay admitted attempts, platform actions, timeouts or uncertain outcomes.

## 🧪 Run the checks

From the package root run `node chat-turn/check.mjs` on Node ≥22.13. No network, dependencies or account required. Copy the directory into your own project and run `node chat-turn/check.mjs ./adapter.mjs` to exercise your adapter. Export `implementation`, `createReply({send,now,name})`, `admits(events,req,binding)` and `deliveryOf(outcome)` as in the reference. Connect the real adapter to the synthetic transport, check `valid()` just before dispatch and call `revoke()` on completion.

The example covers a single text row, ticket handling and receipts. Also exercise restart replay, tool isolation and revocation in Core. Passing offline checks neither confirms live delivery nor grants memory access.
