import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BotDefinition } from 'cortico/bot.ts';
import { Core } from 'cortico/core/core.ts';
import { unknownMeters } from 'cortico/core/generation.ts';
import type { CoreConfig, EventEnvelope, WorldHost } from 'cortico/core/types.ts';
import { nullLogger } from 'cortico/core/util.ts';
import { fakeLoadedConfig, fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { createResponse } from 'cortico/protocol/open-responses/index.ts';
import { registerProviderModules } from 'cortico/providers/registry.ts';
import { ArchiveStore } from '../src/archive.ts';
import type { MonitorDetail } from '../src/monitor.ts';
import definition from '../src/index.ts';
import { opaqueId } from '../src/scene.ts';
import { QQMoteWorld } from '../src/world.ts';
import { discover,selectDelivery } from '../src/chat-turn.ts';
import { StickerLibrary } from '../src/stickers.ts';

interface MockOneBot {
  port: number;
  url: string;
  sent: Array<{ action: string; params: Record<string, unknown> }>;
  sockets: Set<WebSocket>;
  selfId: number;
  result?:'unknown'|'reject-image';
  push(frame: Record<string, unknown>): void;
  dropAll(): void;
  close(): Promise<void>;
}

async function startMockOneBot(initialSelfId = 90001): Promise<MockOneBot> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>(resolve => wss.once('listening', resolve));
  const address = wss.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  let seq = 1000;
  const bot: MockOneBot = {
    port,
    url: `ws://127.0.0.1:${port}`,
    sent: [],
    sockets: new Set(),
    selfId: initialSelfId,
    push(frame) {
      const payload = JSON.stringify(frame);
      for (const ws of bot.sockets) if (ws.readyState === ws.OPEN) ws.send(payload);
    },
    dropAll() {
      for (const ws of bot.sockets) ws.terminate();
    },
    close: () => new Promise(resolve => {
      bot.dropAll();
      wss.close(() => resolve());
    }),
  };
  wss.on('connection', ws => {
    bot.sockets.add(ws);
    ws.on('close', () => bot.sockets.delete(ws));
    ws.on('message', raw => {
      const frame = JSON.parse(raw.toString()) as { action: string; params: Record<string, unknown>; echo?: string };
      if (frame.action === 'get_login_info') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: bot.selfId }, echo: frame.echo }));
        return;
      }
      if (frame.action === 'get_group_list') {
        ws.send(JSON.stringify({
          status: 'ok', retcode: 0,
          data: [{ group_id: 1001, group_name: '测试群A' }, { group_id: 2002, group_name: '测试群B' }],
          echo: frame.echo,
        }));
        return;
      }
      if (frame.action === 'get_group_msg_history') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { messages: [] }, echo: frame.echo }));
        return;
      }
      if (frame.action === 'get_friend_list') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: [], echo: frame.echo }));
        return;
      }
      if (frame.action === 'send_group_msg' || frame.action === 'send_private_msg') {
        bot.sent.push({ action: frame.action, params: frame.params });
        if(bot.result==='unknown') {
          ws.send(JSON.stringify({status:'async',retcode:1,data:null,echo:frame.echo}));
          return;
        }
        if(bot.result==='reject-image' && JSON.stringify(frame.params.message).includes('"image"')) {
          ws.send(JSON.stringify({status:'failed',retcode:100,echo:frame.echo}));
          return;
        }
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: ++seq }, echo: frame.echo }));
      }
    });
  });
  return bot;
}

function fakeHost(cognition?: WorldHost['cognition']) {
  const events: EventEnvelope[] = [];
  let cursor = 0;
  const host: WorldHost = {
    store: {
      latestCursor: () => cursor,
      get: (c: number) => events.find(e => e.cursor === c),
      range: (q?: { source?: string; senderKey?: string; fromCursor?: number; toCursor?: number; limit?: number }) => {
        let out = events.filter(e =>
          (!q?.source || e.source === q.source)
          && (!q?.senderKey || e.senderKey === q.senderKey)
          && (q?.fromCursor === undefined || e.cursor >= q.fromCursor)
          && (q?.toCursor === undefined || e.cursor <= q.toCursor));
        if (q?.limit !== undefined) out = out.slice(-q.limit);
        return out;
      },
    } as unknown as WorldHost['store'],
    pushEvent: async (input: Parameters<WorldHost['pushEvent']>[0], opts?: Parameters<WorldHost['pushEvent']>[1]) => {
      const { blobs: _blobs, ...rest } = input;
      const ev: EventEnvelope = {
        ...rest,
        ...(_blobs?{blobs:_blobs.map((b,i)=>({handle:`b${i}`,mime:'mime' in b?b.mime:'image/jpeg',fallbackText:b.fallbackText}))}:{}),
        origin: input.origin ?? 'external',
        run: 'run-test-1',
        cursor: ++cursor,
        contextDelivery: opts?.deliver === false ? 'archive-only' : 'deliver',
      };
      events.push(ev);
      return ev;
    },
    pushDeferred: async () => ({}),
    blob: { put: async () => ({ handle: 'b1', mime: 'image/jpeg', bytes: 0, fallbackText: '' }), get: async () => null },
    reportUsage: () => {},
    drainPendingEvents: async () => [],
    modelFacts: { accepts: () => true } as unknown as WorldHost['modelFacts'],
    log: nullLogger(),
    ...(cognition ? { cognition } : {}),
  } as unknown as WorldHost;
  return { host, events };
}

async function waitFor(fn: () => boolean, timeoutMs = 4_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return;
    await new Promise(r => setTimeout(r, 20));
  }
  throw new Error('waitFor timed out');
}

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

const offer={source:'persona',type:'persona.chat_turn',origin:'internal' as const,senderKey:'persona.chat_turn',
  ts:new Date().toISOString(),text:'chat-turn/1',meta:{protocol:'chat-turn',v:1,offer:'one-run'}};
it('does not probe a missing, stale, ambiguous, malformed or out-of-window offer; pins delivery per actual login',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'chat-discovery-'));
  cleanups.push(()=>rmSync(dir,{recursive:true,force:true}));
  const cfg=fakeWorldContext(definition,{scratchDir:dir}).cfg;
  let calls=0;
  const {host,events}=fakeHost({request:async req=>{
    calls++;
    return {text:JSON.stringify({protocol:'chat-turn',v:1,mode:'isolated',nonce:JSON.parse(req.brief).nonce,session:'one',capabilities:[],maxSlots:1})};
  }});
  expect(await discover(host,cfg)).toBeUndefined();
  const o=await host.pushEvent(offer,{deliver:false});
  o.run='old-run';
  expect(await discover(host,cfg)).toBeUndefined();
  o.run='run-test-1';
  o.meta={...offer.meta,v:2};
  await expect(discover(host,cfg)).rejects.toThrow();
  o.meta=offer.meta;
  await host.pushEvent(offer,{deliver:false});
  await expect(discover(host,cfg)).rejects.toThrow();
  for(let i=0;i<4096;i++) await host.pushEvent({...offer,source:'other'},{deliver:false});
  expect(await discover(host,cfg)).toBeUndefined();
  cfg.chatMode='isolated';
  cfg.accessCode=JSON.stringify({run:'old-run',v:1,offer:'one-run'});
  await expect(discover(host,cfg)).rejects.toThrow();
  expect(calls).toBe(0);
  cfg.accessCode=JSON.stringify({run:o.run,v:1,offer:'one-run'});
  expect((await discover(host,cfg))?.maxSlots).toBe(1);
  expect(calls).toBe(1);
  const choose=(mode:''|'auto'|'standard'|'isolated',isolated=false,login='90001')=>selectDelivery(dir,login,host,mode,isolated);
  expect(()=>choose('')).toThrow();
  await host.pushEvent({...offer,source:'qqmote',origin:'external',meta:{temporary:true,accountScope:opaqueId('90001','account')}},{deliver:false});
  expect(()=>choose('auto')).toThrow();
  choose('isolated',true);
  events.length=0;
  expect(()=>choose('auto')).toThrow();
  expect(choose('auto',false,'90002').next.isolated).toBe(false);
  const next=choose('standard').next;
  expect(next.fenced).toBe(true);
  expect(choose('').next.segment).toBe(next.segment);
  expect(choose('auto',true).next.segment).not.toBe(next.segment);
  expect(choose('isolated',true,'90003').fresh).toBe(true);
  expect(choose('isolated',true,'90003').fresh).toBe(false);
  writeFileSync(join(dir,'qqmote','archive.sqlite'),'');
  expect(choose('isolated',true,'90004').fresh).toBe(false);
});

it('delivers to an independent chat-turn Bot with one-shot targets, new history segments, media and real platform results',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'chat-other-bot-'));
  cleanups.push(()=>rmSync(dir,{recursive:true,force:true}));
  const onebot=await startMockOneBot();
  cleanups.push(()=>onebot.close());
  const ctx=fakeWorldContext(definition,{scratchDir:dir});
  const stickers=join(ctx.botDir,'worlds','qqmote','stickers');
  mkdirSync(stickers,{recursive:true});
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  writeFileSync(join(stickers,'ok.png'),png);
  const lib=new StickerLibrary(ctx.botDir);
  lib.save(lib.scan().revision,'ok.png',{tags:['开心'],desc:'开心',tone:'cute'});
  lib.close();
  vi.stubGlobal('fetch',async()=>new Response(png,{headers:{'content-type':'image/png'}}));
  cleanups.push(()=>{vi.unstubAllGlobals();});
  Object.assign(ctx.cfg,{chatMode:'auto',enabled:true,wsUrl:onebot.url,expectedSelfId:'90001',groupIds:'1001',
    listenGroups:['1001','2002'],wakeWords:'小尘',wakeOnReply:true,backfill:false,dedicatedLogin:true,media:{enabled:true},
    sharedBotPeers:JSON.stringify([{userId:'5001',markers:['~tail~']}]),
    sharedAccount:{enabled:true,label:'号主',wakeOnOwner:true},
    archive:{enabled:true,retentionDays:7},dm:{enabled:true,allowUsers:'7001',maxPer10Minutes:20,backfill:false},
    limits:{...ctx.cfg.limits,minIntervalSec:0,repeatSec:0,maxGroupPer10Minutes:30,maxGlobalPer5Sec:20,
      maxPer180Sec:20,maxPer40Minutes:30,maxSendsPer5Minutes:30,maxGlobalPerMinute:40},
    stickers:{...ctx.cfg.stickers,enabled:true,minTextGap:0,deliveryMode:'separate'},
    ambient:{enabled:true,groups:'2002',keywords:'猫粮',hours:'',cooldownMin:30,maxPerDay:3,minSpeakers:3,minMessages:4,
      fallbackChance:0,ownerQuietSec:120,settleMs:10,silentCooldownMin:10}});
  const world=new QQMoteWorld(ctx,undefined,{reconnectBaseMs:50,reconnectMaxMs:100,burst:{bareMs:10,normalMs:5,maxMs:15},
    stickerSeparatePauseMs:5,ambientRng:()=>0.99});
  cleanups.push(()=>world.stop());
  let generation=0,history='first',rotate=false,busy=true;
  const tickets:string[]=[],bodies:string[]=[],deliveries:string[]=[],denied:boolean[]=[],errors:string[]=[];
  const {host,events}=fakeHost({request:async req=>{
    const cmd=JSON.parse(req.brief);
    const result=(data:object)=>({text:JSON.stringify({protocol:'chat-turn',v:1,...data})});
    if(cmd.protocol!=='chat-turn') {errors.push(cmd.op);return {error:'Unknown'};}
    if(cmd.op==='hello') return result({mode:'isolated',nonce:cmd.nonce,session:`s-${++generation}`,maxSlots:3,
      capabilities:generation===1?['history','receipt','ambient','followup','warm','stickers','skip','archive']:['receipt']});
    if(cmd.op==='history')return result({historyToken:history,allowed:true,legacy:true});
    if(cmd.op!=='turn') {errors.push(cmd.op);return {error:'Unknown'};}
    const ev=host.store.get(cmd.cursor)!;
    const chat=ev.meta!.chat as {messages:{body:string}[];reason:string;session:string};
    if(ev.contextDelivery!=='archive-only'||chat.session!==`s-${generation}`)errors.push('stale');
    const body=chat.messages.at(-1)!.body;
    if(generation===2 && (cmd.warm || chat.reason==='followup'||req.tools?.length!==1)) errors.push('capability retained');
    if(req.tools?.some(t=>t==='qqmote_search'||t==='qqmote_summary')) errors.push('unnegotiated legacy keys');
    if(generation===2 && (ev.blobs?.length || 'historyToken' in chat || 'historyToken' in cmd || chat.messages.length!==1))
      errors.push('history without agreement');
    tickets.push(cmd.replyTicket);
    if(busy){busy=false;return {error:'Turn busy'};}
    if(rotate) {
      rotate=false;history='next';
      return result({turn:cmd.turn,accepted:false,ok:false,calls:0,delivery:'skipped',resetHistory:true,historyToken:history});
    }
    bodies.push(JSON.stringify(chat));
    const send=async(turn:string,extra={})=>{
      const out=await world.tools()[0].handler({turn,text:`answer-${bodies.length}`,...extra},{role:'group',log:nullLogger()});
      return typeof out==='string'?{text:out,failed:false}:out;
    };
    denied.push(!!(await send(cmd.turn)).failed,!!(await send(cmd.replyTicket,{target:'2002'})).failed);
    if(tickets.length>1)denied.push(!!(await send(tickets.at(-2)!)).failed);
    const out=await send(cmd.replyTicket,body.includes('气泡')?{sticker:'开心'}:{});
    const status=JSON.parse(out.text).delivery;
    deliveries.push(status);
    denied.push(!!(await send(cmd.replyTicket)).failed);
    if(body.includes('不重试'))return {error:'Turn busy'};
    return result({turn:cmd.turn,accepted:true,ok:true,delivery:status,calls:1,historyToken:history,
      ...(cmd.warm?{warm:{...cmd.warm,kept:!cmd.warm.sealAfter}}:{})});
  }});
  await host.pushEvent(offer,{deliver:false});
  await world.start(host);
  const emit=(id:number,body:string,uid=5001,gid=1001,extra:object[]=[])=>onebot.push({post_type:'message',
    message_type:gid?'group':'private',group_id:gid||undefined,user_id:uid,self_id:90001,message_id:id,
    time:Math.floor(Date.now()/1000),sender:{card:`member-${uid}`},message:[...extra,{type:'text',data:{text:body}}]});
  const traces=()=>events.filter(e=>e.type==='qqmote.result').map(e=>e.meta?.trace as {state:string;warm?:{seq:number}});
  const resultAt = (i: number) => events.filter(e => e.type === 'qqmote.result')[i];
  const detail = async (i: number) => {
    const ev = resultAt(i);
    return await world.webUi().invoke!('channels', 'detail', [(ev.meta!.trace as MonitorDetail).scope, ev.cursor]) as MonitorDetail;
  };
  const done=(n:number)=>waitFor(()=>traces().length>=n);
  for(let i=0;i<4;i++) emit(10+i,['午饭','猫粮','吃饭','散步'][i],6100+i,2002);
  await done(1);
  expect(bodies[0]).toContain('"reason":"ambient"');
  expect(onebot.sent[0].params.group_id).toBe(2002);
  expect(await detail(0)).toMatchObject({mode:'ambient', archiveReply:'answer-1'});
  for(let i=0;i<3;i++)emit(21+i,'匿名接龙',6000+i);
  emit(24,'小尘 ~tail~');
  emit(30,'小尘 OLD_MARKER');
  await done(2);
  const legacy=JSON.parse(bodies[1]);
  expect(legacy.messages.find((m:{body:string})=>m.body.includes('~tail~'))).toMatchObject({
    kind:'notice',complete:false,actor:legacy.messages.at(-1).actor,body:'小尘 ~tail~'});
  expect(bodies[1]).not.toMatch(/"member"|"sharedPeer"|"peerBot"/);
  expect(bodies[1]).toContain('"kind":"repeat"');
  expect(bodies[1]).not.toMatch(/member-600/);
  expect(traces()[1].warm?.seq).toBe(1);
  const first = await detail(1);
  expect(first).toMatchObject({trigger:{body:'小尘 OLD_MARKER'}, archiveReply:'answer-2'});
  expect(first.context).toContainEqual(expect.objectContaining({sender:'',body:'匿名接龙'}));
  expect(first.context).toContainEqual(expect.objectContaining({body:'小尘 ~tail~'}));
  expect(JSON.stringify(first)).not.toMatch(/historyToken|triggerKey|member-600|chat-turn\/1/);
  expect(JSON.stringify(resultAt(1).meta)).not.toMatch(/answer-2|OLD_MARKER/);
  expect(JSON.stringify(await world.webUi().invoke!('channels','feed',[]))).not.toMatch(/answer-2|OLD_MARKER/);
  const meta = resultAt(1).meta!;
  const link = meta.reply as {atMs:number;key:string};
  meta.reply = {...link,key:'0'.repeat(32)};
  const mismatch = await detail(1);
  expect(mismatch.archiveReply).toBeUndefined();
  expect(mismatch.sameSecond).toBeUndefined();
  delete meta.reply;
  // Anchor the historical sample to the recorded second, even if the
  // platform confirmation landed just before the local clock ticked over.
  const summary = meta.trace as MonitorDetail;
  const received = (host.store.get(summary.cursor)!.meta!.scene as {receivedAtMs:number}).receivedAtMs;
  const confirmed = summary.confirmedMs;
  summary.confirmedMs = link.atMs + 999 - received;
  const oldDetail = await detail(1);
  expect(oldDetail.archiveReply).toBeUndefined();
  expect(oldDetail.sameSecond).toBe('answer-2');
  summary.confirmedMs = confirmed;
  meta.reply = link;
  emit(31,'小尘 第二次');
  await done(3);
  expect(traces()[2].warm?.seq).toBe(2);
  expect((await detail(1)).archiveReply).toBe('answer-2');
  expect((await detail(2)).archiveReply).toBe('answer-3');
  emit(32,'小尘 看图',5001,1001,[{type:'image',data:{url:'https://multimedia.nt.qq.com.cn/1?key=NEVER'}}]);
  await done(4);
  expect(events.filter(e=>e.meta?.chat).at(-1)?.blobs).toHaveLength(1);
  emit(33,'私聊验证',7001,0);
  await done(5);
  expect(bodies[4]).toContain('"localAudience":"shared"');
  expect(onebot.sent[4]).toMatchObject({action:'send_private_msg',params:{user_id:7001}});
  expect(await detail(4)).toMatchObject({trigger:{body:'私聊验证'},mode:'dm'});
  expect(JSON.stringify(await detail(4))).not.toContain('answer-5');
  emit(34,'引用',5001,1001,[{type:'reply',data:{id:'1004'}}]);
  await done(6);
  expect(bodies[5]).toMatch(/answer-4.*"replyTo"/);
  rotate=true;
  emit(35,'小尘 新窗口',5001,1001,[{type:'reply',data:{id:'1004'}}]);
  await done(8);
  expect(bodies[6]).not.toMatch(/OLD_MARKER|answer-4|replyTo/);
  expect(JSON.parse(bodies[6]).messages).toMatchObject([{kind:'live',body:'小尘 新窗口',complete:false}]);
  expect(bodies[6]).toContain('"historyToken":"next"');
  // This independent Bot has no local-detail grant. Neither group nor DM may cross the boundary.
  expect(JSON.stringify(await detail(1))).not.toMatch(/OLD_MARKER|answer-2/);
  expect(JSON.stringify(await detail(4))).not.toMatch(/私聊验证|answer-5/);
  emit(36,'新一代话题',5055);
  onebot.result='reject-image';
  emit(37,'小尘 气泡',5001);
  await done(9);
  expect(bodies[7]).toContain('新一代话题');
  expect(deliveries[7]).toBe('partial');
  expect(traces()[8].state).toBe('partial');
  expect(await detail(8)).toMatchObject({state:'partial', archiveReply:'answer-8'});
  onebot.result='unknown';
  emit(38,'小尘 不重试');
  await done(10);
  expect(deliveries.at(-1)).toBe('unknown');
  expect(traces()[9].state).toBe('uncertain');
  expect((await detail(9)).archiveReply).toBeUndefined();
  onebot.result=undefined;
  emit(41,'小尘');
  await done(11);
  emit(42,'陌生人可以续接吗？',5002);
  emit(43,'我刚才想问周六几点出发？');
  await done(12);
  expect(bodies.at(-1)).toContain('"reason":"followup"');
  expect(bodies.at(-1)).toContain('周六几点出发');
  emit(44,'可以再续接吗？');
  emit(45,'小尘 再见',5003);
  await done(13);
  expect(bodies.filter(b=>b.includes('"reason":"followup"'))).toHaveLength(1);
  onebot.dropAll();
  await waitFor(()=>generation===2&&world.webUi().lamps?.[0].state==='online');
  emit(46,'小尘',5002);
  await done(14);
  expect(bodies.at(-1)).not.toMatch(/OLD_MARKER|answer-4|新一代话题/);
  emit(47,'还能再问一句吗？',5002);
  emit(48,'小尘 重连',5003,1001,[{type:'image',data:{url:'https://multimedia.nt.qq.com.cn/no-history'}}]);
  await done(15);
  expect(bodies.at(-1)).toContain('小尘 重连');
  expect(bodies.at(-1)).not.toMatch(/还能再问|answer-|no-history/);
  expect(traces().at(-1)?.warm).toBeUndefined();
  expect(await world.webUi().invoke!('tuning','digestNow',['1001'])).toMatchObject({ok:false,reason:'unsupported'});
  expect(errors).toEqual([]);
  expect(denied.every(Boolean)).toBe(true);
  expect(new Set(tickets).size).toBe(tickets.length);
  expect(onebot.sent.length).toBe(15);
  expect(deliveries).toHaveLength(14);
  expect(JSON.stringify(events)).not.toMatch(/NEVER|replyTicket/);
  for(const ticket of tickets)expect(JSON.stringify(events)).not.toContain(ticket);
},15000);

it('reports missing source trust at startup without falling back to a standard OneBot connection', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqmote-auth-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const onebot = await startMockOneBot();
  cleanups.push(() => onebot.close());
  const ctx = fakeWorldContext(definition, { scratchDir: dir });
  Object.assign(ctx.cfg, { chatMode:'legacy',enabled: true, wsUrl: onebot.url, expectedSelfId: '90001', groupIds: '1001' });
  const world = new QQMoteWorld(ctx);
  cleanups.push(() => world.stop());
  const { host } = fakeHost({ request: async () => ({ error: 'mote-fork: source not in mote.sceneSources' }) });
  await expect(world.start(host)).rejects.toThrow(/qqmote.*mote\.sceneSources/);
  expect(onebot.sockets.size).toBe(0);
  expect(world.webUi().lamps?.[0].state).toBe('error');
});

it('retries only unaccepted turns on the same scene and charges one wake for one confirmed send', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqmote-admit-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const onebot = await startMockOneBot();
  cleanups.push(() => onebot.close());
  const ctx = fakeWorldContext(definition, { scratchDir: dir });
  Object.assign(ctx.cfg, {
    chatMode:'legacy',
    enabled: true, wsUrl: onebot.url, expectedSelfId: '90001', groupIds: '1001', backfill: false,
    limits: { ...ctx.cfg.limits, maxGlobalPer5Sec: 1, maxDaily: 1 },
  });
  const world = new QQMoteWorld(ctx, undefined, { burst: { normalMs: 0, bareMs: 0 } });
  cleanups.push(() => world.stop());
  const attempts: string[] = [];
  const { host, events } = fakeHost({
    async request(req) {
      const cmd = JSON.parse(req.brief);
      if (cmd.op === 'probe') return { text: JSON.stringify({ v: 2, protocol: 'mote-fork', maxSlots: 1 }) };
      if (cmd.op !== 'turn') return { error: 'Unsupported' };
      attempts.push(req.brief);
      if (attempts.length === 1) return { error: 'mote-fork: source not in mote.sceneSources' };
      if (attempts.length === 2) return { error: 'Turn busy' };
      await world.tools()[0].handler({ turn: cmd.turn, text: '收到' }, { role: 'group', log: nullLogger() });
      // 即便对端在发送后错误地上报忙碌，也必须以平台已确认的事实为准。
      return { error: 'Turn busy' };
    },
  });
  await world.start(host);
  const send = (message_id: number) => onebot.push({
    post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001,
    message_id, time: Math.floor(Date.now() / 1000), sender: { card: '甲' },
    message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '下午好' } }],
  });
  const usage = world.webUi('zh').storage!.find(s => s.key === 'qqmote.limits')!;
  send(71);
  await waitFor(() => events.length === 2);
  expect(events[1].meta?.trace).toMatchObject({ state: 'failed', reason: 'untrusted', calls: 0 });
  expect(usage.stat()).toContain('唤醒 0 次');
  send(72);
  await waitFor(() => events.length === 4);
  expect(attempts).toHaveLength(3);
  expect(attempts[2]).toBe(attempts[1]);
  expect(events[3].meta?.trace).toMatchObject({ state: 'confirmed', sent: '收到' });
  expect(usage.stat()).toContain('唤醒 1 次');
  expect(onebot.sent).toHaveLength(1);
});

// 单包可独立运行；两包同在作坊时，直接联测当前 Bot 与 World 的协议，只有模型和平台使用脚本。
const botDir = join(import.meta.dirname, '..', '..', 'cortico-bot-mote');
const botEntry = join(botDir, 'index.ts');
it.runIf(existsSync(botEntry))('opens fresh paired chat without setup and keeps card, shared-peer and message identities distinct',async()=>{
  const { default: mote }: { default: BotDefinition<CoreConfig> } = await import(pathToFileURL(botEntry).href);
  const scratchDir=mkdtempSync(join(tmpdir(),'qqmote-defaults-'));
  cleanups.push(()=>rmSync(scratchDir,{recursive:true,force:true}));
  const onebot=await startMockOneBot();
  cleanups.push(()=>onebot.close());
  const ctx=fakeWorldContext(definition,{scratchDir});
  Object.assign(ctx.cfg,{enabled:true,wsUrl:onebot.url,expectedSelfId:'90001',groupIds:'1001',listenGroups:['1001'],
    backfill:false,archive:{enabled:true,retentionDays:7},ignoreUsers:'5002',sharedBotPeers:JSON.stringify([{userId:'5003',markers:['~tail~']}]),
    limits:{...ctx.cfg.limits,minIntervalSec:0,repeatSec:0,pauseAfterError:false,maxGlobalPer5Sec:20,maxPer180Sec:20,maxGroupPer10Minutes:30},
    dm:{enabled:true,allowUsers:'5003',maxPer10Minutes:20,backfill:false},dedicatedLogin:true});
  const world=new QQMoteWorld(ctx,undefined,{burst:{normalMs:5,bareMs:10,maxMs:25},reconnectBaseMs:50,reconnectMaxMs:100});
  const config=mote.defaults();
  config.logging.stdout='error';
  config.activeProvider='test';
  config.providers={test:{kind:'qqmote-fresh',baseUrl:'http://127.0.0.1:1',spec:{model:'fake',thinking:false}}};
  const loaded={...fakeLoadedConfig(config,{scratchDir,packageDir:botDir}),config};
  const inputs:string[]=[];
  const origin={instance:'test',module:'qqmote-fresh',model:'fake',compatibilityDomain:'fake'};
  registerProviderModules([{id:'qqmote-fresh',title:'Test',serviceTiers:[],reasoningTiers:[],
    create:()=>({client:{async respond(req) {
      inputs.push(JSON.stringify(req.input));
      const id=`response${inputs.length}`,response=createResponse(id,req);
      response.status='completed';
      response.output.push({type:'function_call',id,call_id:id,name:'qqmote_reply',arguments:JSON.stringify({text:'收到'}),status:'completed'});
      return {response,origin,attempts:[{id,generationId:id,ordinal:1,origin,startedAt:new Date().toISOString(),elapsedMs:5,
        requestId:null,responseId:id,outcome:'completed',status:200,serviceTier:null,meters:unknownMeters(),charges:[]}]};
    }}})}]);
  const parts=mote.build(loaded,[world]);
  const core=new Core(loaded,{worlds:[world],persona:parts.persona,llm:parts.llm});
  cleanups.push(async()=>{await core.stop();await parts.onStop?.();});
  await parts.onStart?.({core,loaded,port:null});
  expect(await core.start()).toEqual([]);
  const ui=parts.persona.webUi!('zh');
  const page=await ui.invoke!('compatibility','get',[]) as {domains:{id:string;access:string;legacy:number}[]};
  expect(page.domains).toMatchObject([{access:'isolated',legacy:1}]);
  const scope=opaqueId('90001','1001');
  const {openStore}=await import(pathToFileURL(join(botDir,'memory/store.ts')).href);
  const db=openStore(loaded.memoryDir);
  try {
    db.correct({source:'qqmote',scope,id:opaqueId(scope,'5001')},0,
      {name:'',aliases:[],jokes:[],accountKind:'bot',allowAutoMemory:true});
  } finally {db.close();}
  const send=(id:number,user:number,text:string,mention=false,dm=false)=>onebot.push({
    post_type:'message',message_type:dm?'private':'group',group_id:dm?undefined:1001,user_id:user,self_id:90001,
    message_id:id,time:Math.floor(Date.now()/1000),sender:{nickname:`sender${user}`},
    message:[...(mention?[{type:'at',data:{qq:'90001'}}]:[]),{type:'text',data:{text}}]});
  // The new admin classification rotates history. The first turn rebuilds
  // from live text; the next one should carry only the new segment.
  send(10,5001,'first',true);
  await waitFor(()=>onebot.sent.length===1);
  expect(inputs).toHaveLength(1);
  expect(inputs[0]).toContain('sender5001');
  const before=core.store.latestCursor();
  send(1,5003,'DM ~tail~',false,true);
  send(2,5002,'no wake',true);
  send(3,5003,'robot ~tail~',true);
  send(4,5003,'normal');
  send(5,5001,'hello',true);
  await waitFor(()=>onebot.sent.length>=2);
  const scenes=core.store.range({source:'qqmote',fromCursor:before+1}).filter(e=>e.type==='qqmote.scene');
  expect(scenes).toHaveLength(1);
  expect(onebot.sent[1].params.group_id).toBe(1001);
  const chat=scenes[0].meta!.chat as {actors:{kind:string;label:string}[];messages:{body:string;peerBot?:boolean}[]};
  expect(chat.actors.find(a=>a.label==='sender5002')).toMatchObject({kind:'member'});
  expect(chat.actors.find(a=>a.label==='sender5003')).toMatchObject({kind:'member',sharedPeer:true});
  expect(chat.messages.filter(m=>m.peerBot).map(m=>m.body)).toEqual([expect.stringContaining('robot ~tail~')]);
  expect(inputs[1]).toContain('sender5003');
  expect(inputs[1]).toContain('robot ~tail~');
  const switchAccess=async(access:string)=>{
    const current=await ui.invoke!('compatibility','get',[]) as {version:number};
    await ui.invoke!('compatibility','book',[current.version,{op:'authorize',id:page.domains[0].id,access,verified:true,legacy:false}]);
    expect(await ui.invoke!('compatibility','get',[])).toMatchObject({domains:[{access,legacy:1}]});
  };
  // A history reset can also emit a result before the rebuilt turn is sent.
  const confirmed=()=>core.store.range({source:'qqmote'}).filter(e=>e.type==='qqmote.result'
    && (e.meta?.trace as {state?:string})?.state==='confirmed');
  const finished=(n:number)=>waitFor(()=>confirmed().length>=n);
  await finished(2);
  const review=async(n:number)=>world.webUi().invoke!('channels','detail',[scope,confirmed()[n].cursor]) as Promise<MonitorDetail>;
  expect(await review(1)).toMatchObject({trigger:{body:expect.stringContaining('hello')},archiveReply:'收到'});
  // A card edit rotates the model segment but does not revoke the local group receipt.
  const editor=openStore(loaded.memoryDir);
  try {
    editor.correct({source:'qqmote',scope,id:opaqueId(scope,'5002')},0,
      {name:'',aliases:[],jokes:[],accountKind:'bot'});
  } finally {editor.close();}
  send(11,5001,'new segment',true);
  await finished(3);
  expect(inputs[2]).not.toMatch(/robot ~tail~|hello/);
  // The live message rebuilt on the first rotation occurs in two archive buckets.
  expect(await review(0)).toMatchObject({trigger:{body:expect.stringContaining('first')},archiveReply:'收到'});
  const prior=await review(1);
  expect(prior).toMatchObject({trigger:{body:expect.stringContaining('hello')},archiveReply:'收到'});
  expect(prior.context?.some(line=>line.body.includes('robot ~tail~'))).toBe(true);
  expect(JSON.stringify(prior)).not.toMatch(/historyToken|triggerKey|detailAllowed/);
  // Reconnecting with a changed audience rotates only the World bucket, not the Bot token.
  ctx.cfg.dedicatedLogin=false;
  const lastCursor=core.store.latestCursor();
  onebot.dropAll();
  await waitFor(()=>core.store.latestCursor()>lastCursor && world.webUi().lamps?.[0].state==='online');
  expect(await review(2)).toMatchObject({trigger:{body:expect.stringContaining('new segment')},archiveReply:'收到'});
  expect(await review(1)).toMatchObject({trigger:prior.trigger,context:prior.context,archiveReply:'收到'});
  expect(inputs).toHaveLength(3);
  await switchAccess('observed');
  expect((world as unknown as {chat:{archives:boolean}}).chat.archives).toBe(false);
  expect(world.webUi().lamps?.[0].state).toBe('online');
  expect(await world.webUi().invoke!('tuning','load',[])).toMatchObject({digestSupported:false,digestBlocker:'archive'});
  expect(JSON.stringify(await review(1))).not.toMatch(/hello|收到|robot ~tail~/);
  expect(JSON.stringify(await review(2))).not.toMatch(/new segment|收到/);
  send(6,5001,'CHAT_ONLY_MARKER',true);
  await finished(4);
  expect(inputs[3]).toContain('CHAT_ONLY_MARKER');
  expect(inputs[3]).not.toMatch(/第三方Bot|robot ~tail~/);
  await switchAccess('isolated');
  expect((world as unknown as {chat:{archives:boolean}}).chat.archives).toBe(true);
  expect(await world.webUi().invoke!('tuning','load',[])).toMatchObject({digestSupported:true,digestBlocker:''});
  expect(inputs).toHaveLength(4);
  send(7,5001,'back again',true);
  await finished(5);
  expect(inputs[4]).toContain('back again');
  expect(inputs[4]).not.toContain('CHAT_ONLY_MARKER');
  expect(JSON.stringify(await review(1))).not.toMatch(/hello|收到|robot ~tail~/);
  expect(JSON.stringify(await review(3))).not.toMatch(/CHAT_ONLY_MARKER|收到/);
  expect(await review(4)).toMatchObject({archiveReply:'收到'});
  for(const input of inputs) {
    expect(input).not.toMatch(/\((human|member|bot|shared|unknown)\)|第三方Bot|账号形态|\[共号\]|\[本号共用者\]|\[疑似Bot\]/);
  }
  expect(onebot.sent).toHaveLength(5);
});

it.runIf(existsSync(botEntry))('keeps real Mote chats live across digest work, hot resizing, truncation and unmount', async () => {
  type Config = CoreConfig & { mote: { sceneSources: string[]; maxConcurrentTurns: number; warmSlot: boolean } };
  const { default: mote }: { default: BotDefinition<Config> } = await import(pathToFileURL(botEntry).href);
  const scratchDir = mkdtempSync(join(tmpdir(), 'qqmote-bridge-'));
  cleanups.push(() => rmSync(scratchDir, { recursive: true, force: true }));
  const onebot = await startMockOneBot();
  cleanups.push(() => onebot.close());
  const ctx = fakeWorldContext(definition, { scratchDir });
  Object.assign(ctx.cfg, {
    chatMode:'legacy',
    enabled: true, wsUrl: onebot.url, expectedSelfId: '90001', groupIds: '1001', listenGroups: ['1001', '2002'],
    dm: { enabled: true, allowUsers: '7001', maxPer10Minutes: 20, backfill: false }, backfill: false,
    archive: { enabled: true, retentionDays: 7 }, wakeOnReply: true,
    limits: { ...ctx.cfg.limits, maxGlobalPer5Sec: 10, minIntervalSec: 0, repeatSec: 0, pauseAfterError: false },
  });
  const scope = opaqueId('90001', '1001');
  const archive = new ArchiveStore(ctx.dataDir, ctx.timezone);
  try {
    for (let i = 0; i < 6; i++) {
      archive.appendMessage(scope, '1001', {
        id: String(i + 1), sender: '5001', label: '甲', parts: [`今天喝乌龙茶 ${i}`],
        atMs: Date.now(), called: false, mention: false, intact: true,
      }, { backfill: true });
    }
  } finally { archive.close(); }
  const world = new QQMoteWorld(ctx, undefined, { burst: { normalMs: 10, bareMs: 40, maxMs: 100 } });
  const config = mote.defaults();
  config.mote.sceneSources = ['qqmote'];
  config.mote.maxConcurrentTurns = 3;
  config.mote.warmSlot = true;
  config.logging.stdout = 'error';
  config.activeProvider = 'test';
  config.providers = { test: { kind: 'qqmote-test', baseUrl: 'http://127.0.0.1:1', spec: { model: 'fake', thinking: false } } };
  const loaded = { ...fakeLoadedConfig(config, { scratchDir, packageDir: botDir }), config };
  let releaseChat!: () => void, releaseDigest!: () => void;
  const pendingChat = new Promise<void>(resolve => { releaseChat = resolve; });
  const pendingDigest = new Promise<void>(resolve => { releaseDigest = resolve; });
  let chats = 0, digests = 0;
  let digestSignal: AbortSignal | undefined;
  const origin = { instance: 'test', module: 'qqmote-test', model: 'fake', compatibilityDomain: 'fake' };
  registerProviderModules([{
    id: 'qqmote-test', title: 'Test', serviceTiers: [], reasoningTiers: [],
    create: () => ({ client: {
      async respond(req, opts) {
        const id = `r${chats + digests}`;
        const response = createResponse(id, req);
        response.status = 'completed';
        if (opts?.role === 'digest') {
          const first = ++digests === 1;
          if (!first) {
            digestSignal = opts.signal;
            await pendingDigest;
          }
          response.output.push({ type: 'message', id, role: 'assistant', status: 'completed', content: [{
            type: 'output_text', annotations: [], text: JSON.stringify(first ? { unrelated: 'test' } : {
              summary: '甲喝乌龙茶', members: [], glossary: [],
            }),
          }] });
        } else {
          const turn = [...JSON.stringify(req.input).matchAll(/turn=([\w-]+)/g)].at(-1)?.[1];
          const index = ++chats;
          if (index === 1) await pendingChat;
          if (index === 3) response.status = 'incomplete';
          if (index !== 4) response.output.push({ type: 'function_call', id, call_id: id, name: 'qqmote_reply',
            arguments: JSON.stringify({ turn, text: `回复${index}` }), status: 'completed' });
        }
        return { response, origin, attempts: [{
          id, generationId: id, ordinal: 1, origin, startedAt: new Date().toISOString(), elapsedMs: 5,
          requestId: null, responseId: id, outcome: response.status === 'incomplete' ? 'incomplete' : 'completed',
          status: 200, serviceTier: null,
          meters: unknownMeters(), charges: [],
        }] };
      },
    } }),
  }]);
  const worlds = [world];
  const parts = mote.build(loaded, worlds);
  const core = new Core(loaded, { worlds, persona: parts.persona, llm: parts.llm });
  cleanups.push(async () => {
    releaseChat();
    releaseDigest();
    await core.stop();
    await parts.onStop?.();
  });
  await parts.onStart?.({ core, loaded, port: null });
  expect(await core.start()).toEqual([]);
  const ui = world.webUi('zh');
  const digest = () => ui.invoke!('tuning', 'digestNow', ['1001']);
  expect(await digest()).toMatchObject({ ok: false, archiveStats: { groups: { '1001': { undigested: 6 } } } });
  const late = digest();
  await waitFor(() => !!digestSignal);
  const send = (id: number, group?: number) => onebot.push({
    post_type: 'message', message_type: group ? 'group' : 'private', group_id: group,
    user_id: group ? 5000 + id : 7001, message_id: id, time: Math.floor(Date.now() / 1000), sender: { nickname: '甲' },
    message: [...(group ? [{ type: 'at', data: { qq: '90001' } }] : []), { type: 'text', data: { text: `问${id}` } }],
  });
  const traces = () => core.store.range({ source: 'qqmote' }).filter(e => e.type === 'qqmote.result').map(e => e.meta!.trace);
  core.config.mote.maxConcurrentTurns = 1;
  for (const id of [101, 102, 103, 104]) onebot.push({
    post_type: 'message', message_type: 'group', group_id: 2002, user_id: 5000 + id,
    message_id: id, time: Math.floor(Date.now() / 1000), sender: { nickname: id === 103 ? '插话者' : `接龙者${id}` },
    message: [{ type: 'text', data: { text: id === 103 ? '聊点别的' : '海上生明月' } }],
  });
  send(11, 2002);
  await waitFor(() => chats === 1);
  const event = core.store.range({ source: 'qqmote' }).find(e => e.type === 'qqmote.scene')!;
  expect(event.text).toContain('[群体复读×3]');
  expect(event.text.match(/海上生明月/g)).toHaveLength(1);
  expect(event.text).toContain('插话者');
  expect(JSON.stringify(event)).not.toMatch(/接龙者|"externalId":"510[124]"/);
  send(12);
  await vi.waitFor(async () => {
    expect(await ui.invoke!('channels', 'feed', [])).toMatchObject({ stats: { waiting: 1, running: 1 } });
  });
  expect(chats).toBe(1);
  core.config.mote.maxConcurrentTurns = 2;
  await waitFor(() => onebot.sent.length === 1);
  expect(onebot.sent[0]).toMatchObject({ action: 'send_private_msg', params: { user_id: 7001 } });
  releaseChat();
  await waitFor(() => traces().length === 2);
  expect(onebot.sent[1]).toMatchObject({ action: 'send_group_msg', params: { group_id: 2002 } });
  expect(traces()).toEqual([expect.objectContaining({ state: 'confirmed' }), expect.objectContaining({ state: 'confirmed' })]);
  send(13, 2002);
  await waitFor(() => traces().length === 3);
  expect(traces()[2]).toMatchObject({ state: 'failed', reason: 'incomplete', calls: 1 });
  send(14, 2002);
  await waitFor(() => traces().length === 4);
  expect(traces()[3]).toMatchObject({ state: 'silent', calls: 1, warm: { seq: 1, kept: true } });
  const lastWake=async()=>{
    const feed=await ui.invoke!('channels','feed',['',null,'ambient']) as {channels:{id:string;lastWake?:{state:string;cursor:number}}[]};
    return feed.channels.find(c=>c.id==='2002')?.lastWake;
  };
  expect(await lastWake()).toMatchObject({state:'silent'});
  expect(onebot.sent).toHaveLength(2);
  const pushExtra = (id: number, message: unknown[], shift = 0) => onebot.push({
    post_type: 'message', message_type: 'group', group_id: 2002, user_id: 5015,
    message_id: id, time: Math.floor(Date.now() / 1000) - shift, sender: { nickname: '甲' }, message,
  });
  pushExtra(15, [{ type: 'at', data: { qq: '90001' } }]);
  await waitFor(() => traces().length === 5);
  expect(traces()[4]).toMatchObject({ state: 'confirmed', sent: '回复5' });
  const direct=await lastWake();
  expect(direct).toMatchObject({state:'confirmed'});
  expect(direct).not.toHaveProperty('sent');
  pushExtra(16, [{ type: 'text', data: { text: '帮我看看这行报错' } }]);
  await waitFor(() => traces().length === 6);
  expect(traces()[5]).toMatchObject({ state: 'confirmed', followup: true, sent: '回复6' });
  expect(await lastWake()).toEqual(direct);
  expect(onebot.sent[3].params.message).toContainEqual({ type: 'reply', data: { id: '16' } });
  // QQ 追问时间比本机发送确认早 14 秒，仍应定位上轮答复；前面的私聊也占了一个平台 ID。
  pushExtra(17, [{ type: 'reply', data: { id: '1004' } }, { type: 'text', data: { text: '你说的对吗？' } }], 14);
  await waitFor(() => traces().length === 7);
  const quoted = core.store.range({ source: 'qqmote' }).filter(e => e.type === 'qqmote.scene').at(-1)!;
  expect(quoted.text).toContain('回复6');
  expect(quoted.text).toMatch(/\[引用m\d+\]"你说的对吗？"/);
  expect(traces()[6]).toMatchObject({ state: 'confirmed', sent: '回复7' });
  expect(await core.unmountWorld('qqmote')).toBeNull();
  expect(digestSignal?.aborted).toBe(true);
  const wal = `${archive.location}-wal`;
  expect(existsSync(wal)).toBe(false);
  releaseDigest();
  expect(await late).toEqual({ ok: false, reason: 'cancelled' });
  expect(existsSync(wal)).toBe(false);
  const reopened = new ArchiveStore(ctx.dataDir, ctx.timezone);
  try {
    expect(reopened.undigestedCount(scope)).toBe(6);
    expect(reopened.stats().totalDigests).toBe(0);
  } finally { reopened.close(); }
}, 15_000);

describe('QQMoteWorld 0.5.0 dual-mode, reconnect, DM & ambient', () => {
  it('auto-adapts to cognition v2 mote-fork for multi-group concurrency, monitor, DM & ambient', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qqmote-050-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const onebot = await startMockOneBot(90001);
    cleanups.push(() => onebot.close());

    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode:'legacy',
      enabled: true,
      wsUrl: onebot.url,
      expectedSelfId: '90001',
      groupIds: '1001',
      listenGroups: ['1001', '2002'],
      wakeWords: '猫猫',
      backfill: false,
      limits: { ...ctx.cfg.limits, maxGlobalPer5Sec: 6 },
      dm: { enabled: true, allowUsers: '7001', maxPer10Minutes: 20, backfill: false },
      ambient: {
        enabled: true, groups: '1001', keywords: '猫粮', hours: '',
        cooldownMin: 30, maxPerDay: 3, minSpeakers: 3, minMessages: 4,
        fallbackChance: 0, ownerQuietSec: 120, settleMs: 10, silentCooldownMin: 10,
      },
    });

    const cancelledTurns: string[] = [];
    let world!: QQMoteWorld;
    const { host, events } = fakeHost({
      request: async req => {
        const cmd = JSON.parse(req.brief) as { v: number; op: string; turn?: string; cursor?: number; ambient?: boolean };
        if (cmd.op === 'probe') {
          return { text: JSON.stringify({ v: 2, protocol: 'mote-fork', maxSlots: 3 }) };
        }
        if (cmd.op === 'cancel' && cmd.turn) {
          cancelledTurns.push(cmd.turn);
          return { text: JSON.stringify({ v: 2, cancelled: true }) };
        }
        if (cmd.op === 'turn' && cmd.turn && cmd.cursor) {
          const ev = events.find(e => e.cursor === cmd.cursor)!;
          const tool = world.tools()[0];
          const replyText = cmd.ambient ? '猫粮我也爱吃' : `收到:${ev.senderKey}:${cmd.cursor}`;
          const out = await tool.handler({ turn: cmd.turn, text: replyText }, { role: cmd.ambient ? 'ambient' : 'group', log: nullLogger() });
          return {
            text: JSON.stringify({
              v: 2, ok: true, session: `sess-${cmd.cursor}`,
              calls: 1, input: 120, output: 18, providerMs: 42,
              receipts: [`qqmote_reply: ${typeof out === 'string' ? out : out.text}`],
            }),
          };
        }
        return { error: 'Unknown' };
      },
    });

    world = new QQMoteWorld(ctx, undefined, { reconnectBaseMs: 50, reconnectMaxMs: 200, ambientRng: () => 0.99 });
    cleanups.push(() => world.stop());
    await world.start(host);
    expect(world.webUi().lamps?.[0].state).toBe('online');

    const ts = Math.floor(Date.now() / 1000);
    // 1. Concurrent mentions in two different groups
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 11, time: ts,
      sender: { card: '甲' }, message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '你好A' } }],
    });
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 2002, user_id: 5002, message_id: 12, time: ts,
      sender: { card: '乙' }, message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '你好B' } }],
    });
    await waitFor(() => onebot.sent.length >= 2);
    expect(onebot.sent.map(s => s.params.group_id).sort()).toEqual([1001, 2002]);
    // Direct group replies include reply quote
    expect((onebot.sent[0].params.message as Array<{ type: string }>)[0].type).toBe('reply');

    // 2. Allowlisted DM succeeds; non-whitelisted stranger DM is silently ignored
    onebot.push({
      post_type: 'message', message_type: 'private', user_id: 7999, message_id: 20, time: ts,
      sender: { nickname: '路人' }, message: [{ type: 'text', data: { text: '嗨' } }],
    });
    onebot.push({
      post_type: 'message', message_type: 'private', user_id: 7001, message_id: 21, time: ts,
      sender: { nickname: '云纪' }, message: [{ type: 'text', data: { text: '私聊测试' } }],
    });
    await waitFor(() => onebot.sent.some(s => s.action === 'send_private_msg'));
    const dms = onebot.sent.filter(s => s.action === 'send_private_msg');
    expect(dms).toHaveLength(1);
    expect(dms[0].params.user_id).toBe(7001);

    // 3. Verify 3-panel WebUI contract (channels / stickers / tuning)
    const ui = world.webUi('zh');
    expect(ui.panels?.map(p => p.id)).toEqual(['channels', 'stickers', 'tuning']);
    const overview = await ui.invoke!('channels', 'overview', []) as {
      hasMonitor: boolean;
      channels: Array<{ id: string; name: string; group: string; scope: string; kind: string }>;
      groupsPage: { groups?: Array<{ id: string; name: string }> | null; selected: string[] };
    };
    expect(overview.hasMonitor).toBe(true);
    expect(overview.groupsPage.groups?.some(g => g.id === '1001' && g.name === '测试群A')).toBe(true);
    expect(overview.channels.some(c => c.id === '1001' && c.name === '测试群A')).toBe(true);
    expect(overview.channels.some(c => c.group.includes('私聊 7001'))).toBe(true);

    const feed = await ui.invoke!('channels', 'feed', ['', null, '']) as {
      rows: Array<{ scope: string; result: number; state: string; calls: number; providerMs?: number; mode?: string }>;
      channels: Array<{ group: string; scope: string }>;
    };
    expect(feed.rows.length).toBeGreaterThanOrEqual(3);
    expect(feed.rows.every(r => r.state === 'confirmed' && r.calls === 1 && r.providerMs === 42)).toBe(true);
    const dmFeed = await ui.invoke!('channels', 'feed', ['', null, 'dm']) as {
      rows: Array<{ mode?: string }>;
    };
    expect(dmFeed.rows).toHaveLength(1);
    expect(dmFeed.rows[0].mode).toBe('dm');
    const detail = await ui.invoke!('channels', 'detail', [feed.rows[0].scope, feed.rows[0].result]) as { sent?: string; text: string };
    expect(detail.sent).toBeTruthy();
    expect(detail.text).toContain('turn=');

    const tuningSnap = await ui.invoke!('tuning', 'load', []) as {
      enabled: boolean;
      cfg: { wakeWords: string; ignoreUsers: string; stickers: { minTextGap: number } };
      groups: Array<{ id: string; name: string; listening: boolean }>;
    };
    expect(tuningSnap.enabled).toBe(true);
    expect(tuningSnap.cfg.wakeWords).toBe('猫猫');
    expect(tuningSnap.cfg.ignoreUsers).toBe('');
    expect(tuningSnap.groups.some(g => g.id === '1001' && g.name === '测试群A' && g.listening)).toBe(true);

    // 4. Test ambient interjection on a fresh group without recent direct wake (group 1001 on fresh world)
    await world.stop();
    const world2 = new QQMoteWorld(ctx, undefined, { reconnectBaseMs: 50, reconnectMaxMs: 200, ambientRng: () => 0.99 });
    world = world2;
    cleanups.push(() => world2.stop());
    onebot.sent.length = 0;
    await world2.start(host);
    const ts2 = Math.floor(Date.now() / 1000);
    for (const [mid, uid, text] of [
      [101, 6001, '大家中午吃什么'],
      [102, 6002, '今天买猫粮了'],
      [103, 6003, '我也囤了两袋'],
      [104, 6001, '哈哈哈不错'],
    ] as const) {
      onebot.push({
        post_type: 'message', message_type: 'group', group_id: 1001, user_id: uid, message_id: mid, time: ts2,
        sender: { card: `群友${uid}` }, message: [{ type: 'text', data: { text } }],
      });
    }
    await waitFor(() => onebot.sent.length >= 1);
    expect(onebot.sent[0].action).toBe('send_group_msg');
    expect(onebot.sent[0].params.group_id).toBe(1001);
    // Ambient reply has NO reply quote segment
    const segments = onebot.sent[0].params.message as Array<{ type: string; data: { text?: string } }>;
    expect(segments.every(seg => seg.type !== 'reply')).toBe(true);
    expect(segments[0].data.text).toBe('猫粮我也爱吃');
    expect(cancelledTurns).toEqual([]);
  });

  it('sends cognition v2 cancel when an in-flight turn is aborted by world.stop()', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qqmote-cancel-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const onebot = await startMockOneBot(90001);
    cleanups.push(() => onebot.close());

    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode:'legacy',
      enabled: true, wsUrl: onebot.url, expectedSelfId: '90001',
      groupIds: '1001', listenGroups: ['1001'], backfill: false,
    });

    const cancelled: string[] = [];
    let releaseTurn!: () => void;
    let turnStarted = false;
    const { host } = fakeHost({
      request: async req => {
        const cmd = JSON.parse(req.brief) as { op: string; turn?: string };
        if (cmd.op === 'probe') return { text: JSON.stringify({ v: 2, protocol: 'mote-fork', maxSlots: 2 }) };
        if (cmd.op === 'cancel' && cmd.turn) {
          cancelled.push(cmd.turn);
          releaseTurn();
          return { text: JSON.stringify({ v: 2, cancelled: true }) };
        }
        if (cmd.op === 'turn') {
          turnStarted = true;
          await new Promise<void>(resolve => { releaseTurn = resolve; });
          return { text: JSON.stringify({ v: 2, ok: false, cancelled: true, calls: 0, input: 0, output: 0, providerMs: 0, receipts: [] }) };
        }
        return { error: 'bad' };
      },
    });
    const world = new QQMoteWorld(ctx, undefined, { reconnectBaseMs: 50, reconnectMaxMs: 120 });
    cleanups.push(() => world.stop());
    await world.start(host);
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 501,
      time: Math.floor(Date.now() / 1000), sender: { card: '甲' },
      message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '停机取消' } }],
    });
    await waitFor(() => turnStarted);
    await world.stop();
    expect(cancelled).toHaveLength(1);
  });

  it('supports qqmote_skip silent termination and suppresses auto-@ replies quoting shared-account owner', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qqmote-skip-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const onebot = await startMockOneBot(90001);
    cleanups.push(() => onebot.close());

    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode:'legacy',
      enabled: true, wsUrl: onebot.url, expectedSelfId: '90001',
      groupIds: '1001', listenGroups: ['1001'], wakeWords: '猫猫', backfill: false,
      sharedAccount: { enabled: true, label: '毛球' },
      limits: { ...ctx.cfg.limits, maxGlobalPer5Sec: 6 },
    });

    let world!: QQMoteWorld;
    let cogCalls = 0;
    const { host } = fakeHost({
      request: async req => {
        const cmd = JSON.parse(req.brief) as { op: string; turn?: string };
        if (cmd.op === 'probe') return { text: JSON.stringify({ v: 2, protocol: 'mote-fork', maxSlots: 2 }) };
        if (cmd.op === 'turn' && cmd.turn) {
          cogCalls++;
          expect(req.tools).toEqual(['qqmote_reply', 'qqmote_skip', 'qqmote_summary', 'qqmote_search']);
          const [reply, skip] = world.tools();
          const skipOut = await skip.handler({ turn: cmd.turn, reason: '在找号主' }, { role: 'group', log: nullLogger() });
          expect(skipOut).toEqual({ text: '已保持沉默：在找号主' });
          // After skip consumes the turn, reply must fail cleanly
          const lateReply = await reply.handler({ turn: cmd.turn, text: '不该发出' }, { role: 'group', log: nullLogger() });
          expect(lateReply).toMatchObject({ failed: true });
          return {
            text: JSON.stringify({
              v: 2, ok: true, calls: 1, input: 80, output: 12, providerMs: 15,
              receipts: ['qqmote_skip: 已保持沉默：在找号主'],
            }),
          };
        }
        return { error: 'bad' };
      },
    });
    world = new QQMoteWorld(ctx, undefined, { reconnectBaseMs: 50, reconnectMaxMs: 120 });
    cleanups.push(() => world.stop());
    await world.start(host);

    const ts = Math.floor(Date.now() / 1000);
    // 1. Shared-account owner speaks (mid=600)
    onebot.push({
      post_type: 'message_sent', message_type: 'group', group_id: 1001, user_id: 90001, message_id: 600, time: ts,
      sender: { card: '毛球' }, message: [{ type: 'text', data: { text: '我今晚去吃烤肉' } }],
    });
    // 2. Group member quotes owner's message (QQ auto-@s 90001) WITHOUT calling bot name -> MUST NOT wake!
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 601, time: ts,
      sender: { card: '路人甲' },
      message: [{ type: 'reply', data: { id: '600' } }, { type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '带我一个' } }],
    });
    await new Promise(r => setTimeout(r, 80));
    expect(cogCalls).toBe(0);

    // 3. Direct @ without quoting owner wakes -> model calls qqmote_skip -> 0 QQ messages sent, recorded as silent!
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 602, time: ts,
      sender: { card: '路人甲' },
      message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '毛球在吗' } }],
    });
    await waitFor(() => cogCalls === 1);
    const list = await world.webUi('zh').invoke!('channels', 'feed', ['', undefined, '']) as {
      rows: Array<{ state: string; receipts: string[] }>;
    };
    expect(onebot.sent).toHaveLength(0);
    expect(list.rows[0].state).toBe('silent');
    expect(list.rows[0].receipts).toContain('qqmote_skip: 已保持沉默：在找号主');
  });

  it('auto-reconnects with exponential backoff and refuses mismatched QQ account', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qqmote-reconn-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const onebot = await startMockOneBot(90001);
    cleanups.push(() => onebot.close());

    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode:'legacy',
      enabled: true,
      wsUrl: onebot.url,
      expectedSelfId: '90001',
      groupIds: '1001',
      listenGroups: ['1001'],
      backfill: false,
    });

    let world!: QQMoteWorld;
    const { host, events } = fakeHost({
      request: async req => {
        const cmd = JSON.parse(req.brief) as { op: string; turn?: string; cursor?: number };
        if (cmd.op === 'probe') return { text: JSON.stringify({ v: 2, protocol: 'mote-fork', maxSlots: 2 }) };
        if (cmd.op === 'turn' && cmd.turn && cmd.cursor) {
          await world.tools()[0].handler({ turn: cmd.turn, text: '重连后正常回复' }, { role: 'group', log: nullLogger() });
          return { text: JSON.stringify({ v: 2, ok: true, calls: 1, input: 50, output: 10, providerMs: 12, receipts: [] }) };
        }
        return { error: 'bad' };
      },
    });
    world = new QQMoteWorld(ctx, undefined, { reconnectBaseMs: 50, reconnectMaxMs: 120 });
    cleanups.push(() => world.stop());
    await world.start(host);
    expect(world.webUi().lamps?.[0].state).toBe('online');

    // Switch OneBot login to WRONG account and drop socket -> must refuse to come online
    onebot.selfId = 99999;
    onebot.dropAll();
    await waitFor(() => world.webUi('zh').lamps?.[0].hint?.includes('不符') === true);
    expect(world.webUi().lamps?.[0].state).toBe('error');

    // Restore EXPECTED account -> automatically reconnects
    onebot.selfId = 90001;
    await waitFor(() => world.webUi().lamps?.[0].state === 'online');

    // Live mention after reconnect succeeds cleanly
    const ts = Math.floor(Date.now() / 1000);
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 301, time: ts,
      sender: { card: '甲' }, message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '回来了吗' } }],
    });
    await waitFor(() => onebot.sent.length === 1);
    expect(events.some(e => e.type === 'qqmote.result')).toBe(true);
  });

  it('falls back cleanly to Standard World mode when mounted on a Bot without cognition', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qqmote-std-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const onebot = await startMockOneBot(90001);
    cleanups.push(() => onebot.close());

    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode:'standard',
      enabled: true,
      wsUrl: onebot.url,
      expectedSelfId: '90001',
      groupIds: '1001',
      backfill: false,
    });

    // No cognition on host (Cormini / Coopanion style)
    const { host, events } = fakeHost(undefined);
    const world = new QQMoteWorld(ctx, undefined, { reconnectBaseMs: 50, reconnectMaxMs: 120 });
    cleanups.push(() => world.stop());
    await world.start(host);
    expect(world.webUi().lamps?.[0].state).toBe('online');
    expect(world.webUi().panels?.map(p => p.id)).toEqual(['channels', 'stickers', 'tuning']);

    const ts = Math.floor(Date.now() / 1000);
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 401, time: ts,
      sender: { card: '甲' }, message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '标准模式' } }],
    });
    await waitFor(() => events.length === 1);
    const delivered = events[0];
    expect(delivered.contextDelivery).toBe('deliver');
    world.onEventsSettled([delivered], 'delivered');
    const turn = (delivered.meta?.scene as { wakeId: string }).wakeId;
    const out = await world.tools()[0].handler({ turn, text: '标准回复', sticker: '得意' }, { role: 'main', log: nullLogger() });
    expect(out).toMatchObject({ text: '平台已确认发送，仅文字（未开启贴纸）' });
    expect(onebot.sent).toHaveLength(1);
    expect(onebot.sent[0].params.group_id).toBe(1001);
  });

  it('preempts an in-flight ambient turn when a direct wake arrives in the same scope and validates sticker gap bounds', async () => {
    const { TurnQueue } = await import('../src/queue.ts');
    const { resolveStickerGap } = await import('../src/config.ts');
    expect(resolveStickerGap(undefined)).toBe(2);
    expect(resolveStickerGap({ minTextGap: 0 })).toBe(0);
    expect(resolveStickerGap({ minTextGap: 5 })).toBe(5);
    expect(() => resolveStickerGap({ minTextGap: -1 })).toThrow();
    expect(() => resolveStickerGap({ minTextGap: 6 })).toThrow();

    const queue = new TurnQueue(() => {}, () => {}, 2);
    let ambientAbortedReason = '';
    let directRan = false;
    let ambientStarted!: () => void;
    const started = new Promise<void>(r => { ambientStarted = r; });

    queue.add({
      scope: 'g1', sender: 'u1', receivedAtMs: Date.now(), priority: 'ambient',
      supplement: () => {},
      run: async slot => {
        ambientStarted();
        await new Promise<void>(resolve => {
          slot.signal.addEventListener('abort', () => {
            ambientAbortedReason = (slot.signal.reason as Error)?.name ?? 'aborted';
            resolve();
          }, { once: true });
        });
      },
    });
    await started;

    queue.add({
      scope: 'g1', sender: 'u2', receivedAtMs: Date.now(), priority: 'normal',
      supplement: () => {},
      run: async () => { directRan = true; },
    });
    await waitFor(() => directRan);
    expect(ambientAbortedReason).toBe('AbortError');
    await queue.stop();
  });

  it('blocks ignored bot accounts at 0 tokens while keeping their messages in group context, and supports hot reload', async () => {
    const { resolveIgnoreUsers } = await import('../src/config.ts');
    expect([...resolveIgnoreUsers('88001, 88002')]).toEqual(['88001', '88002']);
    expect(() => resolveIgnoreUsers('not-a-qq')).toThrow();

    const dir = mkdtempSync(join(tmpdir(), 'qqmote-ignore-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const onebot = await startMockOneBot(90001);
    cleanups.push(() => onebot.close());

    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode:'legacy',
      enabled: true,
      wsUrl: onebot.url,
      expectedSelfId: '90001',
      groupIds: '1001',
      listenGroups: ['1001'],
      wakeWords: '猫猫',
      wakeOnReply: true,
      ignoreUsers: '88001',
      backfill: false,
      dm: { enabled: true, allowUsers: '88001', maxPer10Minutes: 20, backfill: false },
      limits: { ...ctx.cfg.limits, maxGlobalPer5Sec: 10 },
    });

    let world!: QQMoteWorld;
    let cogCalls = 0;
    let lastSceneText = '';
    const { host, events } = fakeHost({
      request: async req => {
        const cmd = JSON.parse(req.brief) as { op: string; turn?: string; cursor?: number };
        if (cmd.op === 'probe') return { text: JSON.stringify({ v: 2, protocol: 'mote-fork', maxSlots: 2 }) };
        if (cmd.op === 'turn' && cmd.turn && cmd.cursor) {
          cogCalls++;
          const ev = events.find(e => e.cursor === cmd.cursor)!;
          lastSceneText = ev.text;
          await world.tools()[0].handler({ turn: cmd.turn, text: '收到啦' }, { role: 'group', log: nullLogger() });
          return { text: JSON.stringify({ v: 2, ok: true, calls: 1, input: 60, output: 10, providerMs: 12, receipts: [] }) };
        }
        return { error: 'bad' };
      },
    });
    world = new QQMoteWorld(ctx, undefined, { reconnectBaseMs: 50, reconnectMaxMs: 120 });
    cleanups.push(() => world.stop());
    await world.start(host);

    const ts = Math.floor(Date.now() / 1000);
    // 1. Ignored bot mentions & calls wake word in group -> 0 wakes!
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 88001, message_id: 701, time: ts,
      sender: { card: '隔壁Bot' },
      message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '猫猫帮我算个题' } }],
    });
    // 2. Ignored user sends DM -> dropped!
    onebot.push({
      post_type: 'message', message_type: 'private', user_id: 88001, message_id: 702, time: ts,
      sender: { nickname: '隔壁Bot' },
      message: [{ type: 'text', data: { text: '私聊测试' } }],
    });
    await new Promise(r => setTimeout(r, 90));
    expect(cogCalls).toBe(0);
    expect(onebot.sent).toHaveLength(0);

    // 3. Human wakes bot -> archived scene MUST retain ignored bot's message as context!
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 703, time: ts,
      sender: { card: '群友甲' },
      message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '你看上面那个机器人说的' } }],
    });
    await waitFor(() => cogCalls === 1);
    expect(lastSceneText).toContain('隔壁Bot');
    expect(lastSceneText).toContain('猫猫帮我算个题');

    // 4. Hot-reload removes 88001 from ignoreUsers -> next message wakes immediately without restart!
    ctx.cfg.ignoreUsers = '';
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 88001, message_id: 704, time: ts + 1,
      sender: { card: '隔壁Bot' },
      message: [{ type: 'text', data: { text: '猫猫现在呢' } }],
    });
    await waitFor(() => cogCalls === 2);
  });

  it('tolerates +/-45s OneBot server clock skew for live wakes while ignoring >3min stale replays', async () => {
    const onebot = await startMockOneBot(90001);
    cleanups.push(() => onebot.close());

    const scratchDir = mkdtempSync(join(tmpdir(), 'qqmote-skew-'));
    cleanups.push(() => rmSync(scratchDir, { recursive: true, force: true }));
    const ctx = fakeWorldContext(definition, { scratchDir });
    Object.assign(ctx.cfg, {
      chatMode:'legacy',
      enabled: true, wsUrl: onebot.url, groupIds: '1001', wakeWords: '猫猫', backfill: false,
    });
    let cogCalls = 0;
    let world!: QQMoteWorld;
    const { host } = fakeHost({
      request: async req => {
        const cmd = JSON.parse(req.brief) as { op: string; turn?: string };
        if (cmd.op === 'probe') return { text: JSON.stringify({ v: 2, protocol: 'mote-fork', maxSlots: 2 }) };
        if (cmd.op === 'turn' && cmd.turn) {
          cogCalls++;
          await world.tools()[0].handler({ turn: cmd.turn, text: `ok-${cogCalls}` }, { role: 'group', log: nullLogger() });
          return { text: JSON.stringify({ v: 2, ok: true, calls: 1, input: 20, output: 5, providerMs: 5, receipts: [] }) };
        }
        return { error: 'bad' };
      },
    });
    world = new QQMoteWorld(ctx, undefined, { reconnectBaseMs: 50, reconnectMaxMs: 120 });
    cleanups.push(() => world.stop());
    await world.start(host);

    const ts = Math.floor(Date.now() / 1000);
    // 1. Server clock 45s behind local clock -> still wakes live turn (within 180s LIVE_STALE_MS)
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5101, message_id: 801, time: ts - 45,
      sender: { card: '甲' },
      message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '慢45秒测试' } }],
    });
    await waitFor(() => cogCalls === 1);

    // 2. Server clock 45s ahead of local clock -> accepted, clamped, and wakes live turn
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5102, message_id: 802, time: ts + 45,
      sender: { card: '乙' },
      message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '快45秒测试' } }],
    });
    await waitFor(() => cogCalls === 2);

    // 3. Stale replay older than 3 minutes -> must NOT wake live turn
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5103, message_id: 803, time: ts - 240,
      sender: { card: '丙' },
      message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '4分钟前旧消息' } }],
    });
    await new Promise(r => setTimeout(r, 90));
    expect(cogCalls).toBe(2);
  });

  it('supports sharedAccount.wakeOnOwner (default off, opt-in group wake with echo self-loop guard) and cross-page digestStatus lock', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qqmote-owner-digest-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const onebot = await startMockOneBot(90001);
    cleanups.push(() => onebot.close());

    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode:'legacy',
      enabled: true, wsUrl: onebot.url, expectedSelfId: '90001',
      groupIds: '1001', listenGroups: ['1001'], wakeWords: '猫猫', backfill: false,
      sharedAccount: { enabled: true, label: '毛球', wakeOnOwner: false },
      archive: { enabled: true, retentionDays: 7 },
      digest: { enabled: true, groups: '1001', batchMessages: 120, intervalMin: 180, maxPerDay: 6, maxGlobalPerDay: 24 },
      signature: { enabled: true, position: 'suffix', mode: 'static', text: '·猫', separator: 'space', applyToDm: false, remoteUrl: '' },
      limits: { ...ctx.cfg.limits, maxGlobalPer5Sec: 6, minIntervalSec: 0 },
    });

    let world!: QQMoteWorld;
    let turnCalls = 0;
    let releaseDigest!: () => void;
    let digestStarted!: () => void;
    const digestStartedP = new Promise<void>(r => { digestStarted = r; });

    const { host } = fakeHost({
      request: async req => {
        const cmd = JSON.parse(req.brief) as { op: string; turn?: string; ownerLabel?: string; timezone?: string };
        if (cmd.op === 'probe') return { text: JSON.stringify({ v: 2, protocol: 'mote-fork', maxSlots: 2, digest: true }) };
        if (cmd.op === 'turn' && cmd.turn) {
          turnCalls++;
          // Reply intentionally contains the wake word "猫猫" to test echo loop prevention!
          await world.tools()[0].handler({ turn: cmd.turn, text: '猫猫收到啦' }, { role: 'group', log: nullLogger() });
          return { text: JSON.stringify({ v: 2, ok: true, calls: 1, input: 30, output: 10, providerMs: 5, receipts: [] }) };
        }
        if (cmd.op === 'digest') {
          expect(cmd.ownerLabel).toBe('毛球');
          expect(cmd.timezone).toBeTruthy();
          digestStarted();
          await new Promise<void>(r => { releaseDigest = r; });
          return { text: JSON.stringify({ v: 2, ok: true, summary: '测试摘要', addedMembers: 1, addedGlossary: 0, addedPartner: 1 }) };
        }
        return { error: 'bad' };
      },
    });
    world = new QQMoteWorld(ctx, undefined, { reconnectBaseMs: 50, reconnectMaxMs: 120, burst: { bareMs: 0, normalMs: 0, maxMs: 0 } });
    cleanups.push(() => world.stop());
    await world.start(host);

    const ts = Math.floor(Date.now() / 1000);
    // 1. Default wakeOnOwner=false: owner calling "猫猫" MUST NOT wake
    onebot.push({
      post_type: 'message_sent', message_type: 'group', group_id: 1001, user_id: 90001, message_id: 901, time: ts,
      sender: { card: '毛球' }, message: [{ type: 'text', data: { text: '猫猫在不在' } }],
    });
    await new Promise(r => setTimeout(r, 80));
    expect(turnCalls).toBe(0);

    // 2. Hot-enable wakeOnOwner=true -> owner calling "猫猫" wakes cleanly
    ctx.cfg.sharedAccount.wakeOnOwner = true;
    onebot.push({
      post_type: 'message_sent', message_type: 'group', group_id: 1001, user_id: 90001, message_id: 902, time: ts + 1,
      sender: { card: '毛球' }, message: [{ type: 'text', data: { text: '猫猫请记住：'+ '沿河散步'.repeat(48) } }],
    });
    await waitFor(() => turnCalls === 1 && onebot.sent.length === 1);
    const partnerEvent=host.store.range({source:'qqmote',limit:10}).find(e=>e.type==='qqmote.scene');
    expect(partnerEvent?.meta?.partnerVisit).toMatchObject({shared:true,complete:true,reply:'qqmote_reply'});
    expect((partnerEvent?.meta?.scene as {lines:unknown[]}).lines.at(-1)).toMatchObject({intact:false,provenance:'shared'});

    // 3. Simulate platform echoing bot's own reply (with wake word "猫猫" inside!) -> EchoBook.markPair MUST drop it (no self-loop!)
    onebot.push({
      post_type: 'message_sent', message_type: 'group', group_id: 1001, user_id: 90001, message_id: 99999, time: ts + 2,
      sender: { card: '毛球' }, message: [{ type: 'text', data: { text: '猫猫收到啦 ·猫' } }],
    });
    // Also plain uncalled owner chat MUST NOT wake
    onebot.push({
      post_type: 'message_sent', message_type: 'group', group_id: 1001, user_id: 90001, message_id: 903, time: ts + 3,
      sender: { card: '毛球' }, message: [{ type: 'text', data: { text: '我继续写代码' } }],
    });
    await new Promise(r => setTimeout(r, 90));
    expect(turnCalls).toBe(1);

    // 4. Cross-page digestStatus lock: seed >=5 non-bot archive lines, trigger digestNow, inspect load/digestStatus/busy
    for (let i = 1; i <= 6; i++) {
      onebot.push({
        post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5000 + i, message_id: 910 + i, time: ts + 4 + i,
        sender: { card: `群友${i}` }, message: [{ type: 'text', data: { text: `聊天内容第${i}条` } }],
      });
    }
    await new Promise(r => setTimeout(r, 80));
    const webUi = world.webUi('zh');
    const firstDigestP = webUi.invoke!('tuning', 'digestNow', ['1001']) as Promise<{ ok: boolean; addedPartner?: number }>;
    await digestStartedP;

    // Simulates user navigating away and coming back: load & digestStatus BOTH report digestingGroup='1001'
    const snapMid = await webUi.invoke!('tuning', 'load', []) as { digestingGroup: string; cfg: { sharedAccount: { wakeOnOwner: boolean } } };
    expect(snapMid.digestingGroup).toBe('1001');
    expect(snapMid.cfg.sharedAccount.wakeOnOwner).toBe(true);
    const statusMid = await webUi.invoke!('tuning', 'digestStatus', []) as { digestingGroup: string };
    expect(statusMid.digestingGroup).toBe('1001');
    // Concurrent click returns busy cleanly without overlapping
    const busyRes = await webUi.invoke!('tuning', 'digestNow', ['1001']) as { ok: boolean; reason?: string };
    expect(busyRes).toMatchObject({ ok: false, reason: 'busy' });

    releaseDigest();
    const firstRes = await firstDigestP;
    expect(firstRes).toMatchObject({ ok: true, addedPartner: 1 });
    const statusAfter = await webUi.invoke!('tuning', 'digestStatus', []) as { digestingGroup: string };
    expect(statusAfter.digestingGroup).toBe('');
  });
});
