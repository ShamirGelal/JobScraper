import { setTimeout as sleep } from 'node:timers/promises';
import { boardId, boardURL, firecrawl, feedURL, pullBoard, simplify } from './sources.js';

let feedCache;
export async function request(url, opts = {}) {
  const conditional = url===feedURL && feedCache?.etag ? {'If-None-Match':feedCache.etag} : {};
  const response = await fetch(url, {...opts,signal:AbortSignal.timeout(25000),
    headers:{'User-Agent':'InternshipRadar/1.0 (personal job alerts)',Accept:'application/json',...conditional,...opts.headers}});
  if (response.status===304 && url===feedURL && feedCache) return feedCache.rows;
  if (!response.ok) {
    const error = new Error('HTTP ' + response.status + ' from ' + new URL(url).hostname);
    const wait = response.headers.get('retry-after');
    if (wait) error.retryAfter = /^\d+$/.test(wait) ? Number(wait)*1000 : Math.max(0,Date.parse(wait)-Date.now());
    error.status = response.status;
    await response.body?.cancel();
    throw error;
  }
  const rows=await response.json();
  if (url===feedURL && Array.isArray(rows) && rows.length) feedCache={rows,etag:response.headers.get('etag')};
  return rows;
}

export function validate(config) {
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

function selectBoards(store, config, updates) {
  const active = new Map();
  const allowed = b => !config.blockedBoards.includes(boardId(b));
  for (const b of configuredBoards(config)) if (allowed(b)) active.set(boardId(b),b);
  const discoveries = id => updates.find(r=>r.id===id)?.data?.boards || store.get(id).data.boards || [];
  const auto = discoveries('simplify');
  const fromSearch = config.firecrawl.enabled ?
    config.firecrawl.queries.flatMap((_,i) => discoveries('search-'+i)) : [];
  for (const [list,limit] of [[fromSearch,config.firecrawlBoardLimit],[auto,config.autoBoardLimit]]) {
    // Keep successful discoveries in rotation when the feed order changes.
    const existing = new Set(store.status().filter(s=>s.good && s.failures<4).map(s=>s.id));
    const candidates = [...list].sort((a,b) => Number(existing.has(boardId(b))) - Number(existing.has(boardId(a))));
    let count = 0;
    for (const b of candidates) {
      if (count >= limit) break;
      if (!allowed(b) || active.has(boardId(b))) continue;
      active.set(boardId(b),b);
      count++;
    }
  }
  return active;
}

export async function scan(store, config, options = {}) {
  const {now=Date.now(), force=false, get=request, apiKey=process.env.FIRECRAWL_API_KEY, pace=250, log=console.log} = options;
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
  await run('simplify','Simplify / Pitt CSC', config.feedMinutes*60000,
    async () => simplify(await get(feedURL),config,now));
  if (config.firecrawl.enabled) {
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
  const boards=selectBoards(store,config,results);
  const ids=new Set(['simplify', ...boards.keys()]);
  if (config.firecrawl.enabled) config.firecrawl.queries.forEach((_,i)=>ids.add('search-'+i));
  const queue = [...boards].map(([id,b])=>[id,b,(b.priority?config.boardMinutes:config.discoveredMinutes)*60000])
    .filter(([id,,delay])=>should(id,delay));
  if (!queue.length && !results.length) return {checked:0,failed:0};
  log('Checking '+queue.length+' of '+boards.size+' employer boards…');
  async function worker() {
    while (queue.length) {
      const [id,b,delay] = queue.shift();
      await run(id,b.company,delay,()=>pullBoard(b,config,get,store.get(id).data.details,now));
      if (pace && queue.length) await sleep(pace);
    }
  }
  await Promise.all(Array.from({length:4},worker));
  store.transaction(()=>{
    results.forEach(commit);
    store.reconcile(ids,prior,now);
    store.set('ids',JSON.stringify([...ids]));
    store.set('lastScan',now);
  });
  const failed=results.filter(r=>r.error).length;
  return {checked:results.length,failed};
}

export async function deliver(store, notify, log=console.log) {
  const pending=store.listings().filter(j=>j.pending && !j.missing).sort((a,b)=>b.priority-a.priority);
  let sent=0;
  for (const job of pending) {
    try {
      await notify(job);
      store.sent(job.id);
      sent++;
    } catch (err) {
      log('Desktop delivery failed. Alerts retained for retry. '+err.message);
      break;
    }
  }
  return {sent,remaining:pending.length-sent};
}
