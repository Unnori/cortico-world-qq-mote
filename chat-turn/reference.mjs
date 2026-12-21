import { randomUUID } from 'node:crypto';

export const implementation = {package:'garden-example', version:'1.0.0', identity:'1', namespace:'garden.people.v1'};

// Strings accepted by the transport callback after it checks the platform response.
const outcomes = new Set(['accepted', 'queued', 'partial', 'rejected', 'unknown']);
function result(delivery) {
  return {text: JSON.stringify({protocol: 'chat-turn', v: 1, delivery}),
    ...(delivery === 'rejected' ? {failed: true} : {})};
}

// Create one per connection. Never pass the ticket map to the model or serialize it.
export function createReply({send, now = Date.now, name = 'garden_answer'}) {
  const targets = new Map();
  const tool = {
    name, tags: ['speak'], endsTurn: true, description: 'Reply to this message only.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['turn', 'text'],
      properties: {turn: {type: 'string'}, text: {type: 'string', minLength: 1}}
    },
    async handler(args, ctx) {
      if (!args || typeof args.text !== 'string' || !args.text.trim()
          || !Object.hasOwn(args, 'turn') || !Object.hasOwn(args, 'text')
          || Object.keys(args).length !== 2) return result('rejected');
      const entry = targets.get(args.turn);
      if (!entry || entry.used) return result('rejected');
      entry.used = true; // claim before the first await
      const signal = ctx.signal ? AbortSignal.any([entry.signal, ctx.signal]) : entry.signal;
      const valid = () => !signal.aborted && now() < entry.deadline && entry.allowed();
      try {
        if (!valid()) return result('rejected');
        // The transport rechecks valid() immediately before the irreversible action.
        const status = await send(entry.target, args.text, signal, valid);
        return result(outcomes.has(status) ? status : 'unknown');
      } catch {
        return result('unknown');
      } finally {
        targets.delete(args.turn);
      }
    }
  };
  return {
    tool,
    issue(target, deadline, allowed) {
      const ttl = deadline - now();
      if (!Number.isSafeInteger(ttl) || ttl <= 0 || ttl > 90_000 || typeof allowed !== 'function')
        throw Error('Invalid lease');
      const ticket = randomUUID();
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(ttl)]);
      targets.set(ticket, {target: structuredClone(target), deadline, allowed, signal, used: false});
      signal.addEventListener('abort', () => targets.delete(ticket), {once: true});
      return {ticket, revoke() { controller.abort(); }};
    }
  };
}

// A minimal Bot-side gate for one live text row, after schema validation.
// The caller supplies the trusted binding and run, not fields copied out of the event.
export function admits(events, req, binding) {
  if (events.length !== 1 || req.op !== 'turn' || req.protocol !== 'chat-turn' || req.v !== 1) return false;
  const [event] = events;
  const chat = event.meta?.chat;
  const row = chat?.messages?.[0];
  return !!row && event.source === binding.worldId && event.origin === 'external'
    && event.contextDelivery === 'archive-only' && !event.blobs?.length
    && event.run === binding.run && req.run === binding.run && event.cursor === req.cursor
    && chat.namespace === binding.namespace && chat.generation === binding.generation
    && chat.session === binding.session && req.session === binding.session && req.turn === chat.turn
    && typeof req.replyTicket === 'string' && req.replyTicket.length >= 24 && req.replyTicket !== req.turn
    && !JSON.stringify(event).includes(req.replyTicket) && chat.messages.length === 1
    && chat.historyToken === binding.historyToken && req.historyToken === binding.historyToken
    && !req.warm && !row.replyTo && !row.quoted && !row.forwarded
    && row.kind === 'live' && row.id === chat.triggerKey && row.ref === chat.trigger
    && binding.now >= chat.receivedAtMs && binding.now - chat.receivedAtMs < 60_000;
}

export function deliveryOf(outcome) {
  if (outcome?.failed) return 'rejected';
  try {
    const r = JSON.parse(outcome.text);
    if (r.protocol === 'chat-turn' && r.v === 1 && outcomes.has(r.delivery)) return r.delivery;
  } catch { /* A human-readable success string does not confirm delivery. */ }
  return 'unknown';
}
