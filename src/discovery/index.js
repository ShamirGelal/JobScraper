import {request} from '../http.js';
import {harvest} from '../providers/index.js';
import {isStudentRole} from '../normalize.js';
import {safeURL,boardFromURL,boardId} from '../identity.js';
import {channels,tenantKey} from './sources.js';
import {validateDiscovery,initialize,day,stage,record,inventory,known,reserve,identities} from './registry.js';

export async function collect(store,config,{get=request,now=Date.now(),apiKey,feed,log=console.log}={}) {
  const boards=()=>store.db.prepare('SELECT kind,slug,company FROM prospects').all();
  const sources=channels(config,get,apiKey,boards,feed);
  const status=store.db.prepare('SELECT due FROM discovery_sources WHERE id=?');
  const write=store.db.prepare('INSERT OR REPLACE INTO discovery_sources VALUES (?,?,?,?,?)');
  for(const [id,read] of Object.entries(sources)) {
    if(status.get(id)?.due>now) continue;
    const paid=id.startsWith('search-');
    const delay=paid?day:id==='alumni'?30*day:config.discovery.refreshHours*3600000;
    if(paid) write.run(id,now,now+delay,0,'Search interrupted');
    try {
      const items=await read();
      if(!items.length && !paid && id!=='virginia') throw Error('No supported boards');
      const total=store.transaction(()=>{
        const n=stage(store,items,now);
        write.run(id,now,now+delay,n,null);
        return n;
      });
      log('Source '+id+' found '+total+' boards');
    } catch(e) {
      const reason=paid?'Search unavailable. Check API key and settings':String(e.cause?.code||e.message).slice(0,120);
      write.run(id,now,now+Math.max(e.retryAfter||0,paid?day:3600000),0,reason);
      log('Source '+id+' unavailable: '+reason);
    }
  }
}

// A sample is evidence only. It must never overwrite the full job inventory.
export async function checkBoardLive(board,get=request) {
  let calls=0;
  const bounded=(url,options)=>{
    if(++calls>12) throw Error('Validation page budget reached');
    return get(url,{...options,maxBytes:24*1024*1024});
  };
  const data=await harvest(board,bounded,{sample:true,budget:1});
  const job=data.jobs[0];
  if(!job) throw Error('No postings');
  if(!job.title || !job.externalId || !safeURL(job.applicationUrl) || !(job.description?.trim().length>=80)) {
    throw Error('Incomplete posting');
  }
  const owner=boardFromURL(job.url);
  if(owner && (owner.kind!==board.kind || tenantKey(owner)!==tenantKey(board))) throw Error('Wrong posting board');
  const url=new URL(job.applicationUrl);
  // No query strings, applicant data or full job bodies in validation reports.
  return {posting:job.externalId.slice(0,200),url:url.origin+url.pathname,student:isStudentRole(job),
    descriptionLength:job.description.trim().length,listed:data.listed};
}

// Interleave the three high-volume APIs with smaller queues. Preserve priority
// within each provider so one slow or unavailable host cannot starve the rest.
function ordered(rows) {
  const lanes=[[],[],[],[]];
  for(const b of rows) {
    const i=['greenhouse','ashby','lever'].indexOf(b.kind);
    lanes[i<0?3:i].push(b);
  }
  const out=[];
  const offsets=[0,0,0,0];
  while(out.length<rows.length) {
    for(const i of [0,1,2,0,1,2,3]) {
      if(offsets[i]<lanes[i].length) out.push(lanes[i][offsets[i]++]);
    }
  }
  return out;
}

export async function discover(store,config,options={}) {
  validateDiscovery(config.discovery);
  if(!config.discovery?.enabled) throw Error('Discovery disabled');
  initialize(store);
  const {get=request,target=config.discovery.target,limit=config.discovery.batch,log=console.log,signal}=options;
  if(!Number.isInteger(target)||target<1||target>10000||!Number.isInteger(limit)||limit<1||limit>30000)
    throw Error('Invalid discovery target or limit');
  const clock=()=>options.now??Date.now();
  await collect(store,config,options);
  const state=inventory(store,config,clock());
  const queue=[...ordered(state.retry),...ordered(state.fresh)];
  const busy=new Set();
  const reserved=state.claimed;
  let verified=state.active.length,checked=0,index=0,inFlight=0;
  async function worker(){
    while(!signal?.aborted && checked<limit && verified+inFlight<target && index<queue.length) {
      const board=queue[index++];
      if(known(reserved,board)||known(busy,board)) continue;
      reserve(busy,board);
      checked++; inFlight++;
      let proof,error;
      try {proof=await checkBoardLive(board,get);}
      catch(e) {error=e;}
      record(store,board,clock(),config,proof,error);
      for(const key of identities(board)) busy.delete(key);
      inFlight--;
      if(proof) {
        reserve(reserved,board);
        verified++;
        if(verified%100===0 || verified===target) log('Verified '+verified+' distinct employers');
      }
    }
  }
  await Promise.all(Array.from({length:6},worker));
  const {active,summary}=inventory(store,config,clock());
  const registered=new Set(store.registry().filter(b=>b.enabled && b.origin==='discovery').map(boardId));
  if(active.some(b=>!registered.has(b.id))) throw Error('Missing verified company in registry');
  return {checked,target,...summary,complete:summary.verified>=target,
    boards:active.map(({id,company,verified,origins,proof})=>({id,company,verified,origins,...JSON.parse(proof)}))};
}
