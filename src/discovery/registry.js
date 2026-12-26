import {boardId,boardFromURL,safeURL} from '../identity.js';
import {boardURL} from '../providers/index.js';
import {companyKey,tenantKey,combine} from './sources.js';

export const day=86400000;
export function validateDiscovery(c,hosts=[]) {
  if(!c) return;
  for(const [key,max] of Object.entries({target:10000,batch:100,refreshHours:720,recheckDays:365})) {
    if(!Number.isInteger(c[key]) || c[key]<1 || c[key]>max) throw Error('Invalid discovery '+key);
  }
  if(typeof c.enabled!=='boolean'||!Array.isArray(c.virginia)||c.virginia.some(row=>
    !Array.isArray(row)||typeof row[0]!=='string'||!companyKey(row[0])||!boardFromURL(row[1]))) {
    throw Error('Check discovery settings and Virginia career links');
  }
  if(c.careerPages!=null && (!Array.isArray(c.careerPages)||c.careerPages.length>25||c.careerPages.some(row=>
    !Array.isArray(row)||typeof row[0]!=='string'||!companyKey(row[0])||!hosts.includes(safeURL(row[1])?.hostname))))
    throw Error('Use approved HTTPS career pages in customHosts');
}

export function initialize(store) {
  store.db.exec('CREATE TABLE IF NOT EXISTS prospects ('+
    'id TEXT PRIMARY KEY, kind TEXT NOT NULL, slug TEXT NOT NULL, company TEXT NOT NULL, rank INTEGER NOT NULL,'+
    'origins TEXT NOT NULL, firstSeen INTEGER NOT NULL, lastSeen INTEGER NOT NULL, checked INTEGER,'+
    'due INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0, problem TEXT, verified INTEGER, proof TEXT);'+
    'CREATE TABLE IF NOT EXISTS discovery_sources ('+
    'id TEXT PRIMARY KEY, checked INTEGER, due INTEGER, leads INTEGER, problem TEXT)');
}

export function stage(store,items,now) {
  const boards=combine(items);
  const insert=store.db.prepare('INSERT INTO prospects (id,kind,slug,company,rank,origins,firstSeen,lastSeen) '+
    'VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET lastSeen=excluded.lastSeen,'+
    'rank=max(rank,excluded.rank),company=CASE WHEN (excluded.rank>rank OR company=slug) AND excluded.company!=excluded.slug '+
    'THEN excluded.company ELSE company END,origins=(SELECT json_group_array(value) FROM '+
    '(SELECT value FROM json_each(prospects.origins) UNION SELECT value FROM json_each(excluded.origins)))');
  for(const b of boards) {
    boardURL(b);
    insert.run(boardId(b),b.kind,b.slug,b.company,b.rank,JSON.stringify(b.origins),now,now);
  }
  return boards.length;
}

export function record(store,b,now,config,proof,error) {
  if(error) {
    const delay=Math.max(error.retryAfter||0,Math.min(7*day,3600000*2**Math.min(b.failures,8)));
    const reason=error.status?'HTTP '+error.status:error.cause?.code||error.message||'Check failed';
    store.db.prepare('UPDATE prospects SET checked=?,due=?,failures=failures+1,problem=? WHERE id=?')
      .run(now,now+delay,String(reason).slice(0,120),b.id);
  } else {
    if(!proof?.posting || !safeURL(proof.url) || !proof.descriptionLength) throw Error('Missing validation evidence');
    store.transaction(()=>{
      store.db.prepare('UPDATE prospects SET checked=?,due=?,failures=0,problem=NULL,verified=?,proof=? WHERE id=?')
        .run(now,now+config.discovery.recheckDays*day,now,JSON.stringify(proof),b.id);
      store.register(b,'discovery',config.discoveredMinutes);
    });
  }
}

export function identities(b) {
  const keys=['name:'+companyKey(b.company),tenantKey(b)];
  if(['ashby','greenhouse','lever','smartrecruiters'].includes(b.kind)) keys.push('name:'+companyKey(b.slug));
  return keys;
}
export const reserve=(set,b)=>identities(b).forEach(k=>set.add(k));
export const known=(set,b)=>identities(b).some(k=>set.has(k));

// A company can switch platforms, have multiple portals, or be named differently
// across feeds. Reserve manual/configured employers before counting discoveries.
export function inventory(store,config,now) {
  const excluded=new Set(config.blockedBoards.map(s=>s.toLowerCase()));
  const claimed=new Set();
  for(const [kind,entries] of Object.entries(config.boards)) {
    for(const [slug,company] of Object.entries(entries)) reserve(claimed,{kind,slug,company});
  }
  const registry=store.registry();
  for(const r of registry) {
    if(!r.enabled || r.origin==='manual' || excluded.has(r.id)) reserve(claimed,r);
  }
  const active=[], retry=[], fresh=[], cutoff=now-config.discovery.recheckDays*day;
  const rows=store.db.prepare('SELECT * FROM prospects ORDER BY verified IS NULL, rank DESC, firstSeen, id').all();
  for(const b of rows) if(excluded.has(b.id)) reserve(claimed,b);
  const issues={}, bySource={}, byPlatform={}, tagged={};
  let suppressed=0, waiting=0;
  for(const b of rows) {
    b.origins=JSON.parse(b.origins);
    for(const s of b.origins) tagged[s]=(tagged[s]||0)+1;
    if(excluded.has(b.id)||known(claimed,b)) {suppressed++;continue;}
    if(b.problem) issues[b.problem]=(issues[b.problem]||0)+1;
    if(b.verified!=null && b.verified>cutoff && !b.failures) {
      active.push(b);
      reserve(claimed,b);
      for(const s of b.origins) bySource[s]=(bySource[s]||0)+1;
      byPlatform[b.kind]=(byPlatform[b.kind]||0)+1;
    } else if(b.failures && b.due>now) waiting++;
    else if(b.checked!=null) retry.push(b);
    else fresh.push(b);
  }
  const summary={candidates:rows.length,verified:active.length,suppressed,waiting,
    due:fresh.length+retry.length,byPlatform,bySource,tagged,issues,
    studentBoards:active.filter(b=>JSON.parse(b.proof).student).length,
    sources:store.db.prepare('SELECT * FROM discovery_sources ORDER BY id').all()};
  return {active,retry,fresh,summary,claimed};
}

export function discoveryStatus(store,config,now=Date.now()) {
  if(!config.discovery?.enabled || !store.db.prepare("SELECT 1 FROM sqlite_master WHERE name='prospects'").get())
    return null;
  const {summary}=inventory(store,config,now);
  const monitored=store.registry().filter(b=>b.enabled && b.origin==='discovery' && b.selected).length;
  return {...summary,target:config.discovery.target,monitored};
}
