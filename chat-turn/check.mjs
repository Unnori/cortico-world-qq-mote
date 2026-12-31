import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

const example = JSON.parse(readFileSync(new URL('examples.json', import.meta.url)));
const adapter = process.argv[2] ? pathToFileURL(resolve(process.argv[2])) : new URL('reference.mjs', import.meta.url);
const {createReply, admits, deliveryOf, implementation} = await import(adapter.href);
for (const k of ['package','version','identity','namespace']) assert.equal(typeof implementation[k], 'string', k);
const {event, turn, hello, negotiated} = example;
const binding = {worldId: event.source, run: event.run, generation: hello.generation, session: negotiated.session,
  namespace: hello.namespace, historyToken: example.historyResult.historyToken, now: event.meta.chat.receivedAtMs};
assert.equal(admits([event], turn, binding), true);
assert.equal(admits([event, {...event, source:'other'}], turn, binding), false);
for (const edit of [{run:'old'}, {worldId:'other'}, {session:'old'}, {generation:'old'},
  {historyToken:'rotated'}, {now:binding.now + 60_000}]) {
  assert.equal(admits([event], turn, {...binding, ...edit}), false, Object.keys(edit)[0]);
}
assert.equal(admits([{...event, contextDelivery:'deliver'}], turn, binding), false);
assert.equal(admits([{...event, text:turn.replyTicket}], turn, binding), false);
assert.equal(admits([event], {...turn, cursor:turn.cursor + 1}, binding), false);

let clock = binding.now;
let permitted = true;
let status = 'accepted';
const actions = [];
const port = createReply({
  now: () => clock, name: hello.replyTool,
  async send(target, text, signal, valid) {
    await Promise.resolve();
    if (signal.aborted || !valid()) return 'rejected';
    actions.push([target, text]);
    if (status === 'timeout') throw Error('No acknowledgement');
    return status;
  }
});
const {tool} = port;
assert.equal(tool.name, hello.replyTool);
assert.deepEqual(tool.tags, ['speak']);
assert(tool.endsTurn && !tool.streamsOutput);
assert.equal(tool.parameters.additionalProperties, false);
assert.deepEqual(Object.keys(tool.parameters.properties).sort(), ['text','turn']);
assert.deepEqual([...tool.parameters.required].sort(), ['text','turn']);
const target = {account:'login-a', conversation:{id:'A', thread:'one'}, message:'msg-43'};
const issue = () => port.issue(target, clock + 5000, () => permitted);
const speak = async (ticket, more={}, signal) => deliveryOf(await tool.handler({turn:ticket, text:'hello', ...more}, {signal}));
const first = issue();
assert(first.ticket.length >= 24 && first.ticket !== turn.turn);
target.conversation.id = 'B';
assert.equal(await speak(turn.turn), 'rejected');
for (const k of ['to','target','conv','room','recipient','action']) assert.equal(await speak(first.ticket, {[k]:'B'}), 'rejected', k);
assert.deepEqual(await Promise.all([speak(first.ticket), speak(first.ticket)]), ['accepted','rejected']);
assert.equal(await speak(first.ticket), 'rejected');
assert.deepEqual(actions, [[{...target, conversation:{id:'A', thread:'one'}}, 'hello']]);
const stale = issue();
clock += 5000;
assert.equal(await speak(stale.ticket), 'rejected');
const revoked = issue();
const pending = speak(revoked.ticket);
revoked.revoke();
assert.equal(await pending, 'rejected');
assert.equal(await speak(issue().ticket, {}, AbortSignal.abort()), 'rejected');
permitted = false;
assert.equal(await speak(issue().ticket), 'rejected');
assert.equal(actions.length, 1);
permitted = true;
for (status of ['queued','partial','unknown','rejected','timeout','looks good']) {
  const {ticket} = issue();
  assert.equal(await speak(ticket), ['timeout','looks good'].includes(status) ? 'unknown' : status);
  assert.equal(await speak(ticket), 'rejected');
}
assert.equal(actions.length, 7);
for (const text of ['OK', '{"delivery":"accepted"}', '{"protocol":"chat-turn","v":2,"delivery":"accepted"}'])
  assert.equal(deliveryOf({text}), 'unknown');
// 1.1 capability negotiation & short-ref compatibility assertions
const v11Ops = ['resolveArtifact', 'resolveArtifactResult', 'deliveryTurn', 'deliveryTurnResult', 'messageRevoked'];
for (const key of v11Ops) assert.equal(example[key].protocol, 'chat-turn', key);
assert.match(example.resolveArtifact.ref, /^[AP]\d+$/);
assert.equal(example.deliveryTurnResult.delivery, 'queued');
assert.equal(Object.hasOwn(example.delivery, 'items'), false, 'base delivery stays compatible with 1.0 schema');
assert.equal(deliveryOf({text: JSON.stringify({protocol:'chat-turn',v:1,delivery:'partial',items:[{unitId:'u_1',kind:'image',status:'accepted',attempts:1},{unitId:'u_2',kind:'image',status:'unknown',attempts:1}]})}), 'partial');
console.log('chat-turn/1 OK:', implementation.package, implementation.version, implementation.identity, implementation.namespace, tool.name,
  '· archive, isolation, target, replay, expiry, cancellation, delivery, v1.1-extensions');
