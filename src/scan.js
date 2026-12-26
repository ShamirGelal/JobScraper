import {request} from './http.js';
import {enrichFeed} from './providers/custom.js';
export {request};
import { setTimeout as sleep } from 'node:timers/promises';
import { boardId, boardURL, firecrawl, feedURL, harvest, ingestFeed } from './sources.js';
import {discover} from './discovery/index.js';
import {internshipLeads} from './discovery/sources.js';
import {validateDiscovery} from './discovery/registry.js';

export function validate(config) {
  validateDiscovery(config.discovery,config.customHosts);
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
  if (!/^\d{4}-(0[1-9]|1[012])$/.test(config.graduation)) throw Error('Use YYYY-MM for graduation');
  if (!config.preferredTerm || !Number.isInteger(config.classYear)) throw Error('Check preferredTerm and classYear');
  for (const key of ['ignoreTitlePhrases','extraTitlePhrases','blockedBoards'])
    if (!Array.isArray(config[key]) || config[key].some(x=>typeof x!=='string')) throw Error('Invalid list for '+key);
  if (config.firecrawl.enabled && (!Array.isArray(config.firecrawl.queries) || !Number.isInteger(config.firecrawl.resultsPerQuery)
    || config.firecrawl.resultsPerQuery<1 || config.firecrawl.resultsPerQuery>50)) throw Error('Invalid Firecrawl settings');
  for (const b of configuredBoards(config)) boardURL(b);
}

export function configuredBoards(config) {
  return Object.entries(config.boards).flatMap(([kind, items]) =>
    Object.entries(items).map(([slug,company])=>({kind,slug,company,priority:true})));
}

function selectBoards(store,config,updates,verified) {
  const seed=configuredBoards(config);
  const configured=new Set(seed.map(boardId));
  const discoveries=id=>updates.find(r=>r.id===id)?.data?.boards||store.get(id).data.boards||[];
  // Preserve the original feed-only selection for older configuration files.
  const viaSearch=!verified && config.firecrawl.enabled?config.firecrawl.queries.flatMap((_,i)=>discoveries('search-'+i)):[];
  const viaFeed=verified?[]:discoveries('simplify');
  for(const b of viaFeed) store.register(b,'feed',config.discoveredMinutes);
  for(const b of viaSearch) store.register(b,'search',config.discoveredMinutes);
  for(const b of seed) store.register(b,'config',config.boardMinutes);
  const rows=store.registry().filter(b=>b.enabled&&!config.blockedBoards.includes(b.id));
  const active=new Map();
  for(const b of rows) {
    if(b.origin==='manual'||configured.has(b.id)) active.set(b.id,{...b,priority:true,minutes:b.minutes||config.boardMinutes});
  }
  const eligible=new Map(rows.map(r=>[r.id,r]));
  if(verified) {
    for(const id of verified) {
      const b=eligible.get(id);
      if(b && !active.has(id)) active.set(id,{...b,priority:false,minutes:config.discoveredMinutes});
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
      active.set(b.id,{...b,priority:false,minutes:b.minutes||config.discoveredMinutes});
      n++;
    }
  }
  const select=store.db.prepare('UPDATE companies SET selected=? WHERE id=?');
  for(const row of store.registry()) {
    const selected=Number(active.has(row.id));
    if(selected!==row.selected) select.run(selected,row.id);
  }
  return active;
}

export async function scan(store, config, options = {}) {
  const {now=Date.now(), force=false, directOnly=false, get=request, apiKey=process.env.FIRECRAWL_API_KEY, pace=250, log=console.log} = options;
  const history = new Map(store.status().map(s=>[s.id,s]));
  const prior = new Set([...history.values()].filter(s=>s.good!==null).map(s=>s.id));
  const results = [];
  const should = (id, delay) => {
    const s = history.get(id);
    if (!s?.checked) return true;
    if (s.failures || id.startsWith('search-')) return s.due<=now;
    return force || Math.min(s.due,s.checked+delay)<=now;
  };
  async function run(id,label,delay,fn) {
    if (!should(id,delay)) return;
    try {
      const data = await fn();
      results.push({id,label,delay,data});
    } catch (err) {
      const message = err.cause?.code || err.message;
      log('  '+label+' — '+message);
      results.push({id,label,delay,error:{message,retryAfter:err.retryAfter}});
    }
  }
  const automatic=!directOnly && config.discovery?.enabled;
  let feed=null,verified;
  if(!directOnly) await run('simplify','Simplify / Pitt CSC', config.feedMinutes*60000,async()=>{
    const rows=await get(feedURL);
    const data=ingestFeed(rows);
    if(automatic) feed=internshipLeads(rows,'simplify');
    return enrichFeed(data,config,get,store.priorJobs('simplify'),now,apiKey);
  });
  // Reuse the discovery batch's public responses when collecting the new boards.
  // A sample itself never counts as a complete snapshot.
  const cache=new Map();
  const key=(url,opts)=>JSON.stringify([url,opts?.method,opts?.body,opts?.format]);
  if(automatic) {
    const probe=async(url,opts)=>{
      const data=await get(url,opts);
      if(!url.startsWith('https://raw.githubusercontent.com/') && !opts?.headers?.Authorization && cache.size<64)
        cache.set(key(url,opts),data);
      return data;
    };
    const report=await discover(store,config,{now,get:probe,apiKey,feed,log,signal:options.signal,watch:true});
    verified=report.boards.slice(0,config.discovery.target).map(b=>b.id);
    // Keep previously monitored boards while validation is temporarily unavailable.
    for(const b of store.registry()) {
      if(verified.length>=config.discovery.target) break;
      if(b.origin==='discovery' && b.selected && b.enabled && !verified.includes(b.id)) verified.push(b.id);
    }
  }
  const legacy=!directOnly && !config.discovery;
  if (legacy && config.firecrawl.enabled) {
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
    const {id,label,error,data,delay}=result;
    if (error) store.failure(id,label,now,error,delay);
    else store.success(id,label,now,delay,data);
  }
  // Stage discovery and board results together so an interrupted initial scan cannot generate a backlog.
  const boards=store.transaction(()=>selectBoards(store,config,results,legacy?undefined:verified??[]));
  const ids=new Set(boards.keys());
  if(!directOnly) ids.add('simplify');
  if (legacy && config.firecrawl.enabled) config.firecrawl.queries.forEach((_,i)=>ids.add('search-'+i));
  const due = [...boards].map(([id,b])=>[id,b,b.minutes*60000])
    .filter(([id,,delay])=>should(id,delay));
  // Bound cold starts after a bulk import. Never defer manually selected boards.
  const queue=automatic && !force ? [
    ...due.filter(([,b])=>b.priority),
    ...due.filter(([,b])=>!b.priority).sort((a,b)=>(a[1].checked||0)-(b[1].checked||0)).slice(0,60)
  ] : due;
  const fetchBoard=(url,opts)=>cache.get(key(url,opts))??get(url,opts);
  if (!queue.length && !results.length && store.meta('ids')===JSON.stringify([...ids])) return {checked:0,failed:0};
  log('Checking '+queue.length+' of '+boards.size+' employer boards…');
  async function worker() {
    while (queue.length) {
      const [id,b,delay] = queue.shift();
      await run(id,b.company,delay,()=>harvest(b,fetchBoard,{previous:store.priorJobs(id),now,budget:config.detailBudget??25}));
      if (pace && queue.length) await sleep(pace);
    }
  }
  await Promise.all(Array.from({length:4},worker));
  store.transaction(()=>{
    results.forEach(commit);
    const detected=options.now??Date.now();
    const opened=store.reconcile(ids,prior,detected);
    store.rematch('default',config,detected,opened);
    for(const [name,profile] of Object.entries(config.profiles||{})) {
      if(name!=='default') store.rematch(name,{...config,...profile},detected,opened);
    }
    store.set('ids',JSON.stringify([...ids]));
    store.set('lastScan',now);
  });
  const failed=results.filter(r=>r.error).length;
  return {checked:results.length,failed};
}

export async function deliver(store, notify, log=console.log, profile="default") {
  const pending=store.listings(profile).filter(j=>j.pending && !j.missing).sort((a,b)=>b.priority-a.priority);
  let sent=0;
  for (const job of pending) {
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
