import { createHash, randomUUID } from 'node:crypto';
import { existsSync,mkdirSync,readFileSync,renameSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CognitionRequest,CognitionResult,EventEnvelope,WorldHost } from 'cortico/core/types.ts';
import pkg from '../package.json' with { type: 'json' };
import type { QQMoteConfigSection } from './config.ts';
import { isRecord,type Line } from './normalize.ts';
import { opaqueId,type Scene } from './scene.ts';

const protocol='chat-turn',v=1;
const namespace='onebot.qq.opaque.v1',platform='qq',instance='onebot-v11';
const capabilities=['history','receipt','warm','ambient','followup','skip','stickers','legacy-keys','legacy-tasks','archive','member-actors','local-detail','invalidate-message','attachments','deferred-delivery','room-policy'];
const recentOffers=new WeakMap<WorldHost,{run:string;offer:string}>();
const auxiliary={qqmote_skip:'skip',qqmote_summary:'archive',qqmote_search:'archive'};
function requireValid(ok:unknown):asserts ok { if(!ok) throw Error('聊天能力核对失败，请检查本次运行公告与交付模式'); }
function parse(r:CognitionResult) {
  requireValid('text' in r);
  const data:unknown=JSON.parse(r.text);
  requireValid(isRecord(data) && data.protocol===protocol && data.v===v);
  return data;
}
const token=(x:unknown):x is string=>typeof x==='string' && /^[\w.:-]{1,128}$/.test(x);
type Mode=NonNullable<QQMoteConfigSection['chatMode']>;
type State={mode:Mode;isolated:boolean;history?:string;fenced?:boolean;fencedAtMs?:number;audience?:string;segment?:string};
function state(dir:string,account:string) {
  const folder=join(dir,'qqmote','delivery');
  const file=join(folder,`${account}.json`);
  const previous:State|undefined=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):undefined;
  if(existsSync(file)) requireValid(previous && typeof previous.isolated==='boolean'
    && ['standard','isolated','legacy','auto',''].includes(previous.mode)
    && (!previous.fenced||token(previous.segment)));
  return {previous,save:(next:State)=>{
    mkdirSync(folder,{recursive:true});
    const temp=`${file}.${randomUUID()}.tmp`;
    writeFileSync(temp,JSON.stringify(next),{flag:'wx'}); renameSync(temp,file);
  }};
}
export function selectDelivery(dir:string,login:string,host:WorldHost,requested:Mode|undefined,enhanced:boolean,opts?:{deferSave?:boolean}) {
  const account=opaqueId(login,'account'),record=state(dir,account);
  const mode=requested||record.previous?.mode||'';
  const wasIsolated=record.previous?.isolated??host.store.range({source:'qqmote',origin:'external'})
    .some(e=>e.meta?.temporary===true && e.meta.accountScope===account);
  if(!enhanced && mode!=='standard' && (mode!=='auto'||wasIsolated))
    throw Error('尚未确认此账号的聊天交付方式。请选择标准或增强后重新启动。');
  const next:State={...record.previous,mode,isolated:enhanced};
  if(wasIsolated && !enhanced || enhanced && (requested==='legacy'&&next.history || record.previous && !record.previous.isolated
    || !record.previous && wasIsolated && requested!=='legacy')) {
    next.fenced=true;
    next.fencedAtMs=Date.now();
    next.segment=randomUUID();
    delete next.history;
  }
  const fresh=enhanced && !record.previous && !wasIsolated && !existsSync(join(dir,'qqmote','archive.sqlite'));
  if(!opts?.deferSave) record.save(next);
  return {account,previous:record.previous,next,save:record.save,fresh};
}
export async function discover(host:WorldHost,cfg:QQMoteConfigSection) {
  if(!host.cognition || cfg.chatMode==='standard'||cfg.chatMode==='legacy') return;
  const manual=cfg.chatMode==='isolated' && cfg.accessCode?.trim();
  const latest=host.store.latestCursor();
  const cached=manual?undefined:recentOffers.get(host);
  const offers=manual?[]:host.store.range({fromCursor:Math.max(1,latest-4095),toCursor:latest,source:'persona',
    senderKey:'persona.chat_turn',origin:'internal'});
  if(!manual && !offers.length && !cached) return;
  const marker=await host.pushEvent({type:'qqmote.start',source:'qqmote',origin:'internal',senderKey:'qqmote.start',
    text:'chat-turn/1',ts:new Date().toISOString()},{deliver:false});
  requireValid(marker.contextDelivery==='archive-only' && marker.run);
  const same=offers.filter(e=>e.run===marker.run);
  if(!manual && !same.length && cached?.run!==marker.run) return;
  let code:unknown;
  if(manual) {
    code=JSON.parse(manual);
  } else if(same.length) {
    const o=same[0];
    requireValid(same.length===1 && o.type==='persona.chat_turn' && o.source==='persona'
      && o.senderKey==='persona.chat_turn' && o.origin==='internal' && o.contextDelivery==='archive-only'
      && o.meta?.protocol===protocol && latest-o.cursor<4096 && o.cursor<=latest);
    code={...o.meta,run:o.run};
  } else {
    code={protocol,v,offer:cached!.offer,run:cached!.run};
  }
  requireValid(isRecord(code) && code.run===marker.run && code.v===v && token(code.offer));
  if(!manual) recentOffers.set(host,{run:String(code.run),offer:String(code.offer)});
  const nonce=randomUUID(), generation=randomUUID();
  const res=parse(await host.cognition.request({tools:['qqmote_reply'],brief:JSON.stringify({protocol,v,op:'hello',offer:code.offer,nonce,generation,
    implementation:{package:'cortico-world-qq-mote',version:pkg.version,identity:'1'},namespace,capabilities,
    replyTool:'qqmote_reply',auxiliary})}));
  requireValid(res.nonce===nonce);
  if(res.mode==='standard') return;
  requireValid(res.mode==='isolated' && token(res.session) && Array.isArray(res.capabilities) &&
    res.capabilities.every(k=>capabilities.includes(k)) && typeof res.maxSlots==='number' &&
    Number.isSafeInteger(res.maxSlots) && res.maxSlots>=1 && res.maxSlots<=8);
  return new ChatLink(host,res.session,generation,res.capabilities,res.maxSlots);
}

type Archive=Parameters<WorldHost['pushEvent']>[0];
type Snapshot=Scene & {rows:Line[]};
export class ChatLink {
  private storage?:ReturnType<typeof selectDelivery>;
  private history?:string;
  private audience='unknown';
  private live=new Set<string>();
  private tickets=new Map<string,{turn:string;abort:AbortController;used:boolean}>();
  private legacy=false;
  private allowed=false;
  private rebuilt=new Set<string>();
  private fence=0;
  constructor(private host:WorldHost,private session:string,private generation:string,
    private capabilities:string[],readonly maxSlots:number) {}
  has(name:string) { return this.capabilities.includes(name); }
  get negotiatedCapabilities() { return [...this.capabilities]; }
  get supportsAttachments() { return this.has('attachments'); }
  get supportsDeferredDelivery() { return this.has('deferred-delivery'); }
  get supportsRoomPolicy() { return this.has('room-policy'); }
  async resolveArtifact(sessionKey:string,conversationKind:'group'|'dm',conversationId:string,ref:string,grantId?:string):Promise<
    {ok:true;artifactId:string;name:string;mime:string;mediaKind:'image'|'audio'|'video'|'file';sizeBytes:number;sha256:string;bytes:Buffer;preserveCustomMetadata?:boolean}
    |{ok:false;error:string}> {
    if(!this.has('attachments') || !this.host.cognition) return {ok:false,error:'当前连接未协商 attachments 能力'};
    try {
      const res=await this.host.cognition.request({brief:JSON.stringify({
        ...this.base(),op:'resolve-artifact',sessionKey,conversationKind,conversationId,ref,
        ...(grantId?{grantId}:{}),
      })});
      if('error' in res) return {ok:false,error:res.error};
      const data=parse(res);
      if(data.ok!==true || typeof data.base64!=='string' || typeof data.name!=='string' || typeof data.mime!=='string') {
        return {ok:false,error:'成果引用解析返回无效'};
      }
      // R09: 先限制 base64 长度再解码，并复核 sizeBytes / sha256 / 常见魔数
      const maxDecoded = 50 * 1024 * 1024;
      const maxBase64 = Math.ceil(maxDecoded * 4 / 3) + 16;
      if(data.base64.length > maxBase64) return {ok:false,error:'成果载荷超过大小上限'};
      const bytes=Buffer.from(data.base64,'base64');
      if(bytes.length > maxDecoded) return {ok:false,error:'成果字节超过大小上限'};
      if(typeof data.sizeBytes==='number' && Number.isSafeInteger(data.sizeBytes) && data.sizeBytes !== bytes.length) {
        return {ok:false,error:'成果字节长度与声明不一致'};
      }
      if(typeof data.sha256!=='string' || !/^[a-f0-9]{64}$/.test(data.sha256)) {
        return {ok:false,error:'成果缺少有效摘要'};
      }
      const actualSha=createHash('sha256').update(bytes).digest('hex');
      if(actualSha !== data.sha256) {
        return {ok:false,error:'成果字节摘要校验失败'};
      }
      const mime=data.mime.toLowerCase();
      const magicOk =
        (mime==='image/png' ? bytes.length>=8 && bytes.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])) :
        mime==='image/jpeg' ? bytes.length>=3 && bytes[0]===0xff && bytes[1]===0xd8 && bytes[2]===0xff :
        mime==='image/gif' ? bytes.length>=6 && ['GIF87a','GIF89a'].includes(bytes.subarray(0,6).toString('latin1')) :
        mime==='image/webp' ? bytes.length>=12 && bytes.subarray(0,4).toString('latin1')==='RIFF' && bytes.subarray(8,12).toString('latin1')==='WEBP' :
        mime==='application/pdf' ? bytes.length>=5 && bytes.subarray(0,5).toString('latin1')==='%PDF-' :
        true);
      if(!magicOk) return {ok:false,error:'成果内容魔数与声明 MIME 不匹配'};
      return {
        ok:true,
        artifactId:String(data.artifactId??ref),
        name:data.name,
        mime:data.mime,
        mediaKind:(data.mediaKind==='image'||data.mediaKind==='audio'||data.mediaKind==='video'?data.mediaKind:'file'),
        sizeBytes:bytes.length,
        sha256:actualSha,
        ...(data.preserveCustomMetadata === true ? { preserveCustomMetadata: true } : {}),
        bytes,
      };
    } catch { return {ok:false,error:'解析成果引用失败'}; }
  }
  async notifyMessageRevoked(rawMsgId:string,opts?:{conversationKind:'group'|'dm';opaqueConvId:string;identityEpoch?:number;publishedMessageId?:string}) {
    if(!this.host.cognition || !this.has('room-policy')) return false;
    try {
      await this.host.cognition.request({brief:JSON.stringify({
        ...this.base(),op:'message-revoked',message:rawMsgId,
        ...(opts?{
          conversation:{kind:opts.conversationKind,id:opts.opaqueConvId,thread:null},
          version:1,
          ...(opts.identityEpoch!==undefined?{identityEpoch:opts.identityEpoch}:{}),
          ...(opts.publishedMessageId?{publishedMessageId:opts.publishedMessageId}:{}),
        }:{}),
      })});
      return true;
    } catch { return false; }
  }
  async requestDeliveryTurn(input:string|{
    deliveryIds:string[];
    grantId:string;
    turn:string;
    conversation:{kind:'group'|'dm';id:string;thread:null};
    identityEpoch:number;
    askConfirmationOnly?:boolean;
    skipTextMessageId?:string;
  },askConfirmationOnly=false) {
    if(!this.has('deferred-delivery') || !this.host.cognition) return {ok:false as const,error:'deferred_delivery_unsupported'};
    const params=typeof input==='string'
      ? {deliveryIds:[input],grantId:`dlv_${randomUUID()}`,turn:`dt_${randomUUID()}`,conversation:undefined,identityEpoch:1,askConfirmationOnly,skipTextMessageId:undefined}
      : {...input,askConfirmationOnly:input.askConfirmationOnly??askConfirmationOnly};
    const replyTicket=randomUUID();
    const live={turn:params.turn,abort:new AbortController(),used:false};
    this.tickets.set(replyTicket,live);
    try {
      const res=await this.host.cognition.request({
        tools:['qqmote_reply','qqmote_skip'],
        brief:JSON.stringify({
          ...this.base(),op:'delivery-turn',
          deliveryIds:params.deliveryIds,
          deliveryId:params.deliveryIds[0],
          grantId:params.grantId,
          turn:params.turn,
          replyTicket,
          ...(params.conversation?{conversation:params.conversation}:{}),
          identityEpoch:params.identityEpoch,
          askConfirmationOnly:params.askConfirmationOnly,
          ...(params.skipTextMessageId?{skipTextMessageId:params.skipTextMessageId}:{}),
        }),
      });
      if('error' in res) return {ok:false as const,error:res.error};
      const data=parse(res);
      if(data.ok!==true) return {ok:false as const,manualPending:data.manualPending===true,error:String(data.error??'delivery_turn_rejected')};
      return {
        ok:true as const,
        deliveryId:String(data.deliveryId??params.deliveryIds[0]),
        delivery:typeof data.delivery==='string'?data.delivery:'accepted',
        manualPending:data.manualPending===true,
        askConfirmationOnly:data.askConfirmationOnly===true,
      };
    } catch { return {ok:false as const,error:'delivery_turn_failed'}; }
    finally { live.abort.abort(); this.tickets.delete(replyTicket); }
  }
  liveOnly(triggerKey:string) { return !this.history || this.rebuilt.has(triggerKey); }
  get fenced() { return !this.history || !!this.storage?.next.fenced; }
  get fencedAtMs() { return this.storage?.next.fencedAtMs ?? 0; }
  get archives() { return this.has('archive') && this.has('legacy-keys') && !!this.history && (this.legacy || this.allowed); }
  bucket(scope:string) {
    const segment=this.storage?.next.segment;
    return segment?opaqueId(scope,`history:${segment}`):scope;
  }
  onRotate?:(keepActiveScope?:string)=>void;
  proof(){return {historyToken:this.history,session:this.session,platform,instance};}
  async invalidate(kind:'group'|'dm',scope:string,rawMsgId:string) {
    if(!this.has('invalidate-message') || !this.history || !this.host.cognition) return false;
    try {
      await this.host.cognition.request({brief:JSON.stringify({
        ...this.base(),op:'invalidate-message',version:1,
        conversation:{kind,id:scope},historyToken:this.history,
        message:opaqueId(scope,`message:${rawMsgId}`),
      })});
      return true;
    } catch { return false; }
  }
  async canReview(scope:string,cursor:number,turn:string) {
    if(!this.archives || !this.has('local-detail') || !this.host.cognition) return false;
    const fence=this.fence;
    try {
      const result=parse(await this.host.cognition.request({brief:JSON.stringify({...this.base(),op:'history',
        conversation:{id:scope},detailCursor:cursor,detailTurn:turn})}));
      return fence===this.fence && result.detailAllowed===true && token(result.historyToken);
    } catch { return false; }
  }
  private base() { return {protocol,v,namespace,platform,instance,account:this.storage?.account,session:this.session,generation:this.generation}; }
  async begin(storage:ReturnType<typeof selectDelivery>,cfg:QQMoteConfigSection,scope:string) {
    this.storage=storage;
    this.audience=cfg.sharedAccount.enabled?'shared':cfg.dedicatedLogin?'dedicated':'unknown';
    const prev=storage.previous;
    if(!this.has('history')) {
      storage.next.fenced=true;
      storage.next.fencedAtMs=Date.now();
      storage.next.segment=randomUUID();
      delete storage.next.history;
      storage.save(storage.next);
      return;
    }
    const data=parse(await this.host.cognition!.request({brief:JSON.stringify({...this.base(),op:'history',conversation:{id:scope},
      ...(storage.fresh&&this.has('member-actors')?{fresh:true}:{})})}));
    requireValid(token(data.historyToken));
    this.history=data.historyToken;
    this.allowed=data.allowed===true;
    this.legacy=data.allowed===true && data.legacy===true;
    if(prev ? prev.history!==this.history || prev.audience!==this.audience : !storage.fresh && !this.legacy) {
      storage.next.fenced=true;
      storage.next.fencedAtMs=Date.now();
      storage.next.segment=randomUUID();
    }
    Object.assign(storage.next,{history:this.history,audience:this.audience});
    storage.save(storage.next);
  }
  observe(scope:string,id:string) {
    this.live.add(`${scope}/${id}`);
    if(this.live.size>32000) this.live.delete(this.live.values().next().value!);
  }
  permitted(scope:string,id:string) {return !this.fenced||this.live.has(`${scope}/${id}`);}
  private accessQueue=Promise.resolve();
  refreshAccess(scope:string,current:()=>boolean) {
    // Every queued check reads after its caller's edit. A late response must not
    // undo a turn reset or let a digest run on an earlier permission snapshot.
    const check=this.accessQueue.then(()=>this.readAccess(scope,current));
    this.accessQueue=check.catch(()=>{});
    return check;
  }
  private async readAccess(scope:string,current:()=>boolean) {
    if(!this.history || !this.has('history')) return;
    requireValid(current());
    const fence=this.fence;
    const conversation={id:scope};
    const info=parse(await this.host.cognition!.request({brief:JSON.stringify({...this.base(),op:'history',conversation})}));
    requireValid(current() && fence===this.fence);
    requireValid(token(info.historyToken));
    if(info.historyToken!==this.history) this.changeSegment(info.historyToken,undefined,conversation);
    this.allowed=info.allowed===true;
    this.legacy=this.allowed && info.legacy===true;
  }
  private changeSegment(value:unknown,key:string|undefined,room:unknown) {
    requireValid(token(value) && this.storage && isRecord(room) && token(room.id));
    for(const live of this.tickets.values()) live.abort.abort();
    this.tickets.clear();
    this.history=value;
    this.live.clear();
    this.rebuilt.clear();
    if(key) this.rebuilt.add(key);
    this.fence++;
    this.legacy=false;
    this.allowed=false;
    this.onRotate?.(key ? room.id : undefined);
    this.storage.next.fenced=true;
    this.storage.next.fencedAtMs=Date.now();
    this.storage.next.segment=randomUUID();
    this.storage.next.history=value;
    this.storage.save(this.storage.next);
  }
  private async rotate(value:unknown,key:string,room:unknown) {
    this.changeSegment(value,key,room);
    const fence=this.fence;
    const info=parse(await this.host.cognition!.request({brief:JSON.stringify({...this.base(),op:'history',conversation:room})}));
    requireValid(fence===this.fence && info.historyToken===this.history);
    this.allowed=info.allowed===true;
    this.legacy=info.allowed===true && info.legacy===true;
  }
  resolve(ticket:string) {
    const live=this.tickets.get(ticket);
    return live && !live.used?live.turn:undefined;
  }
  consume(ticket:string) {
    const live=this.tickets.get(ticket);
    if(!live||live.used) return;
    live.used=true;
    return {turn:live.turn,signal:live.abort.signal};
  }
  cancel(turn:string) { return {brief:JSON.stringify({...this.base(),op:'cancel',turn})}; }
  async archive(input:Archive,view:Snapshot,trigger:Line) {
    const s=view.scene;
    const dm=s.kind==='dm';
    const meta=input.meta!;
    const proof=isRecord(meta.partnerVisit)?meta.partnerVisit:undefined;
    const scene=meta.scene;
    requireValid(isRecord(scene));
    const rebuilding=this.rebuilt.delete(String(meta.triggerKey));
    if(!rebuilding && this.fenced) requireValid(this.permitted(s.scope,trigger.id));
    const clean=rebuilding || !this.history || this.fenced && view.rows.some(r=>!this.live.has(`${s.scope}/${r.id}`));
    if(clean) requireValid(!trigger.forwards?.length && trigger.id===view.rows.at(-1)?.id && !trigger.repeatQuote);
    if(rebuilding) this.observe(s.scope,trigger.id);
    const neutral=this.has('member-actors');
    const messages=view.rows.flatMap((r,i)=>{
      const line=s.lines[i],live=i===view.rows.length-1,repeat=line.provenance==='repeat';
      if(clean&&!live) return [];
      const row=clean?trigger:r;
      const body=row.parts.map(p=>typeof p==='string'?p:`@${s.people[view.orderedPeople.indexOf(p.at)]?.ref??'?'}`).join('');
      const complete=live?!!(proof?.complete||!trigger.shared&&trigger.intact&&!trigger.reply) && trigger.id===row.id && JSON.stringify(trigger.parts)===JSON.stringify(row.parts)
        :line.intact && !repeat && !row.peerBot;
      // 老协议只有账号级 kind。把命中行标成只读背景，不能由最后一句决定整个账号的身份。
      const legacyPeer=!neutral && !live && !!row.peerBot;
      return [{ref:line.ref,actor:repeat?undefined:line.sender,kind:repeat?'repeat':live?'live':legacyPeer?'notice':'history',
        id:live?String(meta.triggerKey):opaqueId(s.scope,`message:${row.id}`),atMs:row.atMs,
        body,complete,
        echoChecked:!!(live && proof?.shared),mentions:line.mentions,replyTo:clean?undefined:line.replyTo,
        quoted:!!row.reply && !clean,forwarded:!!row.forwards?.length,
        ...(neutral && !live && row.peerBot?{peerBot:true}:{}),
        repeatPending:'repeatPending' in line && line.repeatPending,count:row.repeat?.count}];
    });
    const needed=new Set(messages.flatMap(m=>[m.actor,...m.mentions]));
    const bySender=new Map(view.rows.map((row,i)=>[s.lines[i].sender,row]));
    const actors=s.people.filter(p=>needed.has(p.ref)).map(p=>{
      const row=clean?(p.ref===s.actor?trigger:undefined):bySender.get(p.ref);
      const user=view.orderedPeople[Number(p.ref.slice(1))-1];
      return {ref:p.ref,id:p.accountId??p.id,local:p.id,scope:p.accountId?'account':'room',
        ...(neutral && p.sharedPeer && (!clean || row?.sharedPeer)?{sharedPeer:true}:{}),
        // 免唤醒不是身份；共号的机器人标记只对命中的那一句有效。
        kind:row?.bot||!p.accountId&&!view.peopleLabels.has(user)?'self':row?.shared?'shared':
          p.accountId?(neutral?'member':'human'):'unknown',
        label:clean?(p.ref===s.actor?trigger.label:''):this.fenced?row?.label??'':view.peopleLabels.get(user)??''};
    });
    const metaScopeLabel = typeof scene.scopeLabel === 'string' && scene.scopeLabel.trim() ? scene.scopeLabel.trim() : undefined;
    const metaScopeExternalId = typeof scene.scopeExternalId === 'string' && scene.scopeExternalId.trim() ? scene.scopeExternalId.trim() : undefined;
    const chat={...this.base(),...(this.history?{historyToken:this.history}:{}),conversation:{kind:dm?'dm':'group',id:s.scope,thread:null,label:s.scopeLabel,
      ...(metaScopeExternalId?{externalId:metaScopeExternalId}:{}),
      ...(dm?{peer:s.actor,localAudience:this.audience,noCopies:this.audience==='dedicated'&&!trigger.sharedPeer}:{})},
      actors,messages,turn:s.wakeId,trigger:s.trigger,reason:s.reason,receivedAtMs:scene.receivedAtMs,triggerKey:meta.triggerKey};
    const {blobs,...event}=input;
    return this.host.pushEvent({...event,text:'chat-turn/1',meta:{scene:{scope:s.scope,wakeId:s.wakeId,reason:s.reason,
      kind:s.kind,receivedAtMs:scene.receivedAtMs,
      ...(metaScopeLabel?{scopeLabel:metaScopeLabel}:{}),
      ...(metaScopeExternalId?{scopeExternalId:metaScopeExternalId}:{})},chat,temporary:true,triggerKey:meta.triggerKey,
      accountScope:meta.accountScope,primaryScope:meta.primaryScope},...(!clean && blobs?{blobs}:{})},{deliver:false});
  }
  async execute(event:EventEnvelope,req:CognitionRequest):Promise<CognitionResult> {
    const cmd=JSON.parse(req.brief);
    const chat=event.meta?.chat;
    requireValid(isRecord(chat) && chat.session===this.session && chat.historyToken===this.history);
    const fence=this.fence;
    const turn=cmd.turn;
    const replyTicket=randomUUID();
    const live={turn,abort:new AbortController(),used:false};
    this.tickets.set(replyTicket,live);
    try {
      const tools=req.tools?.filter(name=>name==='qqmote_reply'||(name==='qqmote_skip'?this.has('skip'):this.archives));
      const result=await this.host.cognition!.request({tools,brief:JSON.stringify({...this.base(),op:'turn',turn,run:event.run,
        cursor:event.cursor,historyToken:chat.historyToken,replyTicket,warm:this.history && this.has('warm')?cmd.warm:undefined})});
      if(this.fence!==fence || live.abort.signal.aborted) return {error:'Superseded delivery'};
      if('error' in result) return live.used?{error:'Action already submitted'}:result;
      const r=parse(result);
      requireValid(r.turn===turn && typeof r.ok==='boolean' && typeof r.accepted==='boolean'
        && ['accepted','queued','unknown','partial','rejected','skipped','cancelled'].includes(String(r.delivery)));
      const reset=!live.used && r.accepted===false && r.ok===false && r.calls===0 && r.delivery==='skipped';
      if(reset && r.resetHistory===true) {
        requireValid(this.has('history') && this.history && r.historyToken!==this.history);
        await this.rotate(r.historyToken,String(chat.triggerKey),chat.conversation);
      }
      const warm=this.history && this.has('warm') && isRecord(r.warm) && cmd.warm && r.warm.id===cmd.warm.id
        && r.warm.seq===cmd.warm.seq && !cmd.warm.sealAfter ? r.warm : undefined;
      return {text:JSON.stringify({v:2,ok:r.ok,calls:r.calls??0,input:r.input??0,output:r.output??0,providerMs:r.providerMs??0,
        receipts:[],warm,failedAtMs:r.failedAtMs,incomplete:r.incomplete,timedOut:r.timedOut,cancelled:r.cancelled,
        warmReset:reset && (r.resetHistory===true||r.warmReset===true && this.has('warm') && !!cmd.warm)})};
    } finally { live.abort.abort();this.tickets.delete(replyTicket); }
  }
}
