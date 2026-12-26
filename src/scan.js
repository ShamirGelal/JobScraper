import {newestFirst} from './postings.js';
import {validateProfile} from './eligibility.js';
import {request} from './http.js';
import {enrichFeed} from './providers/custom.js';
export {request};
import { setTimeout as sleep } from 'node:timers/promises';
import { boardId, boardURL, firecrawl, feedURL, harvest, ingestFeed } from './sources.js';
import {discover} from './discovery/index.js';
import {internshipLeads} from './discovery/sources.js';
import {validateDiscovery} from './discovery/registry.js';
import {validateSchedule,scheduleFor,batch,dueAt} from './schedule.js';

export function validate(config) {
  validateDiscovery(config.discovery,config.customHosts);
  validateSchedule(config);
  for(const budget of [config.customDetailBudget,config.firecrawl.customDetailBudget])
    if(budget!=null && (!Number.isInteger(budget)||budget<0||budget>50)) throw Error('Invalid custom detail budget');
  if(config.customHosts && (!Array.isArray(config.customHosts)||config.customHosts.some(h=>typeof h!=='string'||!/^[a-z0-9.-]+\.[a-z]+$/.test(h))))
    throw Error('Expected explicit employer hostnames');
  if(config.detailBudget!=null && (!Number.isInteger(config.detailBudget)||config.detailBudget<1))
    throw Error('Expected a positive integer detailBudget');
  for (const key of ['boardMinutes','discoveredMinutes','feedMinutes']) {
    if (!Number.isInteger(config[key]) || config[key] < 1) throw Error('Invalid minutes in config.json for '+key);
  }
  for (const key of ['autoBoardLimit','firecrawlBoardLimit']) {
    if (!Number.isInteger(config[key]) || config[key]<0) throw Error('Invalid limit for '+key);
  }
  validateProfile(config);
  for(const profile of Object.values(config.profiles||{})) validateProfile({...config,...profile});
  if(!Array.isArray(config.blockedBoards)||config.blockedBoards.some(x=>typeof x!=='string'))
    throw Error('Invalid list for blockedBoards');
  if (config.firecrawl.enabled && (!Array.isArray(config.firecrawl.queries) || !Number.isInteger(config.firecrawl.resultsPerQuery)
    || config.firecrawl.resultsPerQuery<1 || config.firecrawl.resultsPerQuery>50)) throw Error('Invalid Firecrawl settings');
  for (const b of configuredBoards(config)) boardURL(b);
}

export function configuredBoards(config) {
  return Object.entries(config.boards).flatMap(([kind, items]) =>
    Object.entries(items).map(([slug,company])=>({kind,slug,company,priority:true})));
}

function selectBoards(store,config,updates,verified,schedule) {
  const seed=configuredBoards(config);
  const configured=new Set(seed.map(boardId));
  const discoveries=id=>updates.find(r=>r.id===id)?.data?.boards||store.get(id).data.boards||[];
  // Preserve the original feed-only selection for older configuration files.
  const viaSearch=!verified && config.firecrawl.enabled?config.firecrawl.queries.flatMap((_,i)=>discoveries('search-'+i)):[];
  const viaFeed=verified?[]:discoveries('simplify');
  for(const b of viaFeed) store.register(b,'feed',config.discoveredMinutes);
  for(const b of viaSearch) store.register(b,'search',config.discoveredMinutes);
  for(const b of seed) store.register(b,'config',config.boardMinutes);
  const registry=store.registry();
  const rows=registry.filter(b=>b.enabled&&!config.blockedBoards.includes(b.id));
  const active=new Map();
  for(const b of rows) {
    if(b.origin==='manual'||configured.has(b.id)) active.set(b.id,{...b,...schedule(b)});
  }
  const eligible=new Map(rows.map(r=>[r.id,r]));
  if(verified) {
    for(const id of verified) {
      const b=eligible.get(id);
      if(b && !active.has(id)) active.set(id,{...b,...schedule(b)});
    }
  }
  for(const [list,limit] of [[viaSearch,config.firecrawlBoardLimit],[viaFeed,config.autoBoardLimit]]) {
    let n=0;
    const candidates=list.map(b=>eligible.get(boardId(b))).filter(Boolean);
    const score=b=>b.failures>=4?-1:(b.good?1:0);
    candidates.sort((a,b)=>score(b)-score(a));
    for(const b of candidates) {
      if(n>=limit) break;
      if(active.has(b.id))continue;
      active.set(b.id,{...b,...schedule(b)});
      n++;
    }
  }
  const select=store.db.prepare('UPDATE companies SET selected=? WHERE id=?');
  for(const row of registry) {
    const selected=Number(active.has(row.id));
    if(selected!==row.selected) select.run(selected,row.id);
  }
  return active;
}

export async function scan(store, config, options = {}) {
  const clock=options.clock??(()=>options.now??Date.now());
  const {now=clock(), force=false, directOnly=false, get=request, apiKey=process.env.FIRECRAWL_API_KEY, pace=250, log=console.log} = options;
  const history = new Map(store.status().map(s=>[s.id,s]));
  const prior = new Set([...history.values()].filter(s=>s.good!==null).map(s=>s.id));
  const results = [];
  const schedule=scheduleFor(store,config);
  const should = (id, delay) => {
    const s = history.get(id);
    return dueAt(s,delay)<=now || (force && !s?.failures && !id.startsWith('search-'));
  };
  async function run(id,label,delay,fn) {
    if (!should(id,delay)) return;
    try {
      const data = await fn();
      results.push({id,label,delay,data,checked:clock()});
    } catch (err) {
      const message = err.cause?.code || err.message;
      log('  '+label+' — '+message);
      results.push({id,label,delay,checked:clock(),error:{message,retryAfter:err.retryAfter}});
    }
  }
  const automatic=!directOnly && config.discovery?.enabled;
  const legacy=!directOnly && !config.discovery;
  // In the continuous monitor, commit a due priority batch before starting
  // slow directories, the aggregate feed or ordinary boards. Always follow
  // with a normal pass, so an overloaded high tier cannot starve other work.
  const previous=store.meta('priorityPass')==='1';
  let priorityPass=false;
  if(options.watch && !force && !previous) {
    const known=new Map(store.registry().map(b=>[b.id,b]));
    const candidates=configuredBoards(config).map(b=>known.get(boardId(b))||
      {...b,id:boardId(b),origin:'config',enabled:1});
    for(const row of known.values()) if(row.origin==='manual'||row.selected) candidates.push(row);
    priorityPass=candidates.some(b=>{
      const {tier,minutes}=schedule(b);
      return b.enabled && !config.blockedBoards.includes(b.id) && tier==='high' && should(b.id,minutes*60000);
    });
  }
  let feed=null,verified,discoveryAfter;
  if(!directOnly && !priorityPass) await run('simplify','Simplify / Pitt CSC', config.feedMinutes*60000,async()=>{
    const rows=await get(feedURL);
    const data=ingestFeed(rows);
    if(automatic) feed=internshipLeads(rows,'simplify');
    return enrichFeed(data,config,get,store.priorJobs('simplify'),now,apiKey);
  });
  // Reuse the discovery batch's public responses when collecting the new boards.
  // A sample itself never counts as a complete snapshot.
  const cache=new Map();
  const key=(url,opts)=>JSON.stringify([url,opts?.method,opts?.body,opts?.format]);
  if(automatic && (priorityPass || (options.watch && !force && !feed && Number(store.meta('discoveryAfter'))>now))) {
    verified=store.registry().filter(b=>b.origin==='discovery' && b.selected && b.enabled).map(b=>b.id);
  } else if(automatic) {
    const probe=(url,opts)=>{
      const data=get(url,opts);
      if(!url.startsWith('https://raw.githubusercontent.com/') && !opts?.headers?.Authorization && cache.size<64)
        cache.set(key(url,opts),data);
      return data;
    };
    const report=await discover(store,config,{now:options.now,get:probe,apiKey,feed,log,signal:options.signal,watch:true});
    // Draining a cold backlog can take many passes. Avoid rebuilding the
    // entire prospect index and running another validation batch each pass.
    const checked=clock();
    discoveryAfter=Math.min(checked+(report.complete?300000:30000),
      ...report.sources.filter(s=>s.due>checked && s.id!=='simplify').map(s=>s.due));
    verified=report.boards.slice(0,config.discovery.target).map(b=>b.id);
    // Keep previously monitored boards while validation is temporarily unavailable.
    for(const b of store.registry()) {
      if(verified.length>=config.discovery.target) break;
      if(b.origin==='discovery' && b.selected && b.enabled && !verified.includes(b.id)) verified.push(b.id);
    }
  }
  if (!priorityPass && legacy && config.firecrawl.enabled) {
    for (const [i,query] of config.firecrawl.queries.entries()) {
      await run('search-'+i,'Firecrawl '+(i+1),86400000, async () => {
        if (!apiKey) throw Error('Set FIRECRAWL_API_KEY to enable discovery');
        const discovered = await firecrawl(query,config,apiKey,get);
        const old=store.get('search-'+i).data.boards || [];
        const boards=[...new Map([...old,...discovered].map(b=>[boardId(b),b])).values()];
        return {boards};
      });
    }
  }
  function commit(result) {
    const {id,label,error,data,delay,checked}=result;
    if (error) store.failure(id,label,checked,error,delay);
    else store.success(id,label,checked,delay,data);
    history.set(id,{id,checked,failures:!!error,due:error?store.get(id).due:checked+delay});
  }
  // Stage discovery and board results together so an interrupted initial scan cannot generate a backlog.
  const boards=store.transaction(()=>selectBoards(store,config,results,legacy?undefined:verified??[],schedule));
  const ids=new Set([...boards.keys()].sort());
  if(!directOnly) ids.add('simplify');
  if (legacy && config.firecrawl.enabled) config.firecrawl.queries.forEach((_,i)=>ids.add('search-'+i));
  const due = [...boards].map(([id,b])=>[id,b,b.minutes*60000])
    .filter(([id,b,delay])=>(!priorityPass || b.tier==='high') && should(id,delay));
  const queue=batch(due,history,force);
  // Yield at a priority deadline between boards. A board already in progress
  // must finish its complete snapshot before it can advance absence counters.
  let deadline=Infinity, lastBackground;
  if(options.watch && !priorityPass && !force) {
    for(const [id,b] of boards) {
      if(b.tier==='high') deadline=Math.min(deadline,dueAt(history.get(id),b.minutes*60000));
    }
    // Protect a low-tier slot in the first background wave even when later
    // work gets preempted. Alternate which tier goes first after a yield.
    const low=queue.findIndex(([,b])=>b.tier==='low');
    const normal=queue.findIndex(([,b])=>b.tier==='normal');
    if(low>=0 && normal>=0) {
      const offset=store.meta('lastBackground')==='normal'?0:1;
      queue.splice(normal+offset,0,...queue.splice(low,1));
    }
  }
  function wake() {
    let at=Infinity;
    const update=store.db.prepare('UPDATE sources SET due=? WHERE id=? AND failures=0');
    for(const id of ids) {
      const delay=boards.has(id)?boards.get(id).minutes*60000:id==='simplify'?config.feedMinutes*60000:86400000;
      const s=history.get(id);
      const due=dueAt(s,delay);
      if(s && s.due!==due) update.run(due,id);
      at=Math.min(at,due);
    }
    if(discoveryAfter) store.set('discoveryAfter',discoveryAfter);
    if(automatic && options.watch) at=Math.min(at,Number(store.meta('discoveryAfter')??0));
    if(priorityPass || previous) store.set('priorityPass',Number(priorityPass));
    if(priorityPass) at=0;
    if(String(at)!==store.meta('wakeAt')) store.set('wakeAt',at);
  }
  const fetchBoard=(url,opts)=>cache.get(key(url,opts))??get(url,opts);
  if (!queue.length && !results.length && store.meta('ids')===JSON.stringify([...ids])) {
    // A profile or rules change must invalidate pending alerts even before the
    // next board is due. Rechecking saved jobs never creates opening events.
    store.transaction(()=>{
      wake();
      if(store.needsRematch('default',config,now)) store.rematch('default',config,now);
      for(const [name,profile] of Object.entries(config.profiles||{})) {
        const settings={...config,...profile};
        if(name!=='default' && store.needsRematch(name,settings,now)) store.rematch(name,settings,now);
      }
    });
    return {checked:0,failed:0};
  }
  log('Checking '+queue.length+' of '+boards.size+' employer boards…');
  async function worker() {
    while (queue.length && !options.signal?.aborted) {
      if(queue[0][1].tier!=='high') {
        // If even discovery took an entire cycle after a priority pass,
        // still allow one background board to avoid permanent starvation.
        if(clock()>=deadline && (!previous || lastBackground)) break;
        lastBackground=queue[0][1].tier;
      }
      const [id,b,delay] = queue.shift();
      await run(id,b.company,delay,()=>harvest(b,fetchBoard,{previous:store.priorJobs(id),now,budget:config.detailBudget??25}));
      if (pace && queue.length) await sleep(pace);
    }
  }
  await Promise.all(Array.from({length:4},worker));
  store.transaction(()=>{
    results.forEach(commit);
    wake();
    if(options.watch && lastBackground) store.set('lastBackground',lastBackground);
    const detected=clock();
    const opened=store.reconcile(ids,prior,detected);
    store.rematch('default',config,detected,opened);
    for(const [name,profile] of Object.entries(config.profiles||{})) {
      if(name!=='default') store.rematch(name,{...config,...profile},detected,opened);
    }
    store.set('ids',JSON.stringify([...ids]));
    store.set('lastScan',detected);
  });
  const failed=results.filter(r=>r.error).length;
  return {checked:results.length,failed};
}

export async function deliver(store, notify, log=console.log, profile="default") {
  const epoch=store.notificationEpoch;
  const pending=store.listings(profile,{pendingOnly:true}).filter(j=>j.pending && !j.missing).sort(newestFirst);
  let sent=0;
  for (const job of pending) {
    if(profile==='default' && epoch!==store.notificationEpoch) return {sent,remaining:0};
    try {
      await notify(job);
      store.sent(job.id,profile);
      sent++;
    } catch (err) {
      log('Desktop delivery failed. Alerts retained for retry. '+err.message);
      break;
    }
  }
  return {sent,remaining:pending.length-sent};
}
