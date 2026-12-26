import {DatabaseSync} from 'node:sqlite';
import {boardFromURL,boardId,jobKey} from './identity.js';
import {boardURL} from './providers/index.js';
import {match} from './match.js';

export class Store {
  constructor(path) {
    this.db=new DatabaseSync(path);
    this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
    this.transaction(()=>{
      this.db.exec('CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, label TEXT, good INTEGER, checked INTEGER, due INTEGER, failures INTEGER, problem TEXT, data TEXT);'+
        'CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT);'+
        'CREATE TABLE IF NOT EXISTS companies (id TEXT PRIMARY KEY, kind TEXT NOT NULL, slug TEXT NOT NULL, company TEXT NOT NULL, endpoint TEXT NOT NULL, origin TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, minutes INTEGER, selected INTEGER DEFAULT 0);'+
        'CREATE TABLE IF NOT EXISTS inventory (source TEXT, id TEXT, data TEXT NOT NULL, missing INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(source,id));'+
        'CREATE TABLE IF NOT EXISTS catalog (id TEXT PRIMARY KEY, source TEXT NOT NULL, firstSeen INTEGER NOT NULL, seen INTEGER NOT NULL, lastSeen INTEGER NOT NULL, closed INTEGER);'+
        'CREATE TABLE IF NOT EXISTS matches (profile TEXT, id TEXT, fit TEXT NOT NULL, pending INTEGER NOT NULL, PRIMARY KEY(profile,id));'+
        'CREATE TABLE IF NOT EXISTS observations (source TEXT, checked INTEGER, success INTEGER, listings INTEGER, missingDetails INTEGER, PRIMARY KEY(source,checked));');
      if(!this.meta('schema')) this.migrate();
    });
  }

  migrate() {
    // Leave the Phase 1 jobs table intact for recovery. Import known postings
    // and outstanding alerts without treating the migration as a fresh opening.
    const legacy=this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='jobs'").get();
    const old=new Map(legacy?this.db.prepare('SELECT * FROM jobs WHERE closed IS NULL').all().map(j=>[j.id,j]):[]);
    for(const row of this.db.prepare('SELECT * FROM sources WHERE good IS NOT NULL').all()) {
      const data=JSON.parse(row.data);
      for(const j of data.jobs||[]) {
        const id=jobKey(j.url);
        if(!id) continue;
        const {area,nearby,unknown,priority,flags,preferred,term,early,missing,...job}=j;
        const original=old.get(id)||old.get(j.url);
        const seen=original?.seen??row.good;
        this.db.prepare('INSERT OR REPLACE INTO inventory VALUES(?,?,?,?)').run(row.id,id,JSON.stringify({...job,id}),Number(!!missing));
        this.db.prepare('INSERT OR IGNORE INTO catalog VALUES(?,?,?,?,?,NULL)').run(id,row.id,seen,seen,row.good);
        if(area) this.db.prepare('INSERT OR IGNORE INTO matches VALUES(?,?,?,?)')
          .run('default',id,JSON.stringify({area,nearby,unknown,priority,flags,preferred,term,early}),original?.pending||0);
      }
      delete data.jobs;
      delete data.details;
      this.db.prepare('UPDATE sources SET data=? WHERE id=?').run(JSON.stringify(data),row.id);
    }
    this.set('schema',2);
  }
  close(){this.db.close();}
  meta(key){return this.db.prepare('SELECT value FROM settings WHERE name=?').get(key)?.value;}
  set(key,value){this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(key,String(value));}
  transaction(fn){
    this.db.exec('BEGIN IMMEDIATE');
    try {const value=fn();this.db.exec('COMMIT');return value;}
    catch(err){this.db.exec('ROLLBACK');throw err;}
  }
  get(id){
    const r=this.db.prepare('SELECT * FROM sources WHERE id=?').get(id);
    return r?{...r,data:JSON.parse(r.data)}:{id,good:null,due:0,failures:0,data:{}};
  }
  status(){
    return this.db.prepare('SELECT id,label,good,checked,due,failures,problem FROM sources ORDER BY label').all();
  }

  register(board,origin='manual',minutes=null) {
    const id=boardId(board), endpoint=boardURL(board);
    if(!board.company?.trim() || (minutes!=null && (!Number.isInteger(minutes)||minutes<1))) throw Error('Invalid company or interval');
    this.db.prepare("INSERT INTO companies (id,kind,slug,company,endpoint,origin,minutes) VALUES (?,?,?,?,?,?,?) "+
      "ON CONFLICT(id) DO UPDATE SET company=excluded.company,origin=excluded.origin,minutes=excluded.minutes,slug=excluded.slug,endpoint=excluded.endpoint "+
      "WHERE (excluded.origin='manual' OR (companies.origin!='manual' AND (excluded.origin IN ('config','discovery') OR companies.origin!='config'))) "+
      "AND (companies.company,companies.origin,companies.minutes,companies.slug) IS NOT (excluded.company,excluded.origin,excluded.minutes,excluded.slug)")
      .run(id,board.kind,board.slug,board.company,endpoint,origin,minutes);
    return id;
  }
  enable(id,enabled) {
    if (!this.db.prepare('UPDATE companies SET enabled=? WHERE id=?').run(Number(enabled),id).changes) throw Error('Unknown board '+id);
  }
  registry(){
    return this.db.prepare('SELECT c.*,s.good,s.checked,s.failures,s.problem FROM companies c LEFT JOIN sources s ON c.id=s.id ORDER BY c.id').all();
  }
  priorJobs(source) {
    return new Map(this.db.prepare('SELECT id,data FROM inventory WHERE source=? AND missing<2').all(source)
      .map(row=>[row.id,JSON.parse(row.data)]));
  }
  failure(id,label,now,err,interval){
    const failures=this.get(id).failures+1;
    const offline=/^(ENOTFOUND|ENETUNREACH|EAI_AGAIN|ECONNRESET|ETIMEDOUT)$/.test(err.message);
    const delay=Math.max(err.retryAfter||0,offline && failures===1?Math.min(interval,300000):
      Math.min(interval*2**Math.min(failures-1,8),Math.max(interval,21600000)));
    this.db.prepare("INSERT INTO sources VALUES (?,?,NULL,?,?,?,?,'{}') ON CONFLICT(id) DO UPDATE SET "+
      'checked=excluded.checked,due=excluded.due,failures=excluded.failures,problem=excluded.problem')
      .run(id,label,now,now+delay,failures,String(err.message).slice(0,220));
    this.db.prepare('INSERT OR REPLACE INTO observations VALUES(?,?,0,NULL,NULL)').run(id,now);
  }
  success(source,label,now,interval,data) {
    const {jobs,...meta}=data;
    if(jobs) {
      // Only a completed board enumeration can advance the absence counter.
      const absent=new Set(this.db.prepare('SELECT id FROM inventory WHERE source=? AND missing<2').all(source).map(r=>r.id));
      const upsert=this.db.prepare('INSERT INTO inventory VALUES(?,?,?,0) ON CONFLICT(source,id) DO UPDATE SET '+
        'data=excluded.data,missing=0 WHERE inventory.data!=excluded.data OR inventory.missing!=0');
      for(const job of jobs) {
        const id=job.id||jobKey(job.url);
        if(!id) throw Error('Missing normalized identity');
        absent.delete(id);
        upsert.run(source,id,JSON.stringify(job));
      }
      const miss=this.db.prepare('UPDATE inventory SET missing=missing+1 WHERE source=? AND id=?');
      for(const id of absent) miss.run(source,id);
    }
    this.db.prepare('INSERT OR REPLACE INTO sources VALUES(?,?,?,?,?,0,?,?)')
      .run(source,label,now,now,now+interval,meta.warning||null,JSON.stringify(meta));
    this.db.prepare('INSERT OR REPLACE INTO observations VALUES(?,?,1,?,?)').run(source,now,jobs?.length??null,meta.missingDetails??null);
  }

  reconcile(activeIds,prior,now) {
    const sources=new Map(this.status().filter(r=>activeIds.has(r.id)&&r.good!==null).map(r=>[r.id,r]));
    if(!sources.size && !this.meta('started')) return new Set();
    const start=Number(this.meta('started')||now);
    this.set('started',start);
    const combined=new Map(),alertable=new Set(),newOpenings=new Set();
    const active=new Set(this.db.prepare('SELECT id FROM catalog WHERE closed IS NULL').all().map(r=>r.id));
    const rows=this.db.prepare('SELECT source,id,data,missing FROM inventory WHERE missing<2').iterate();
    for(const r of rows) {
      const source=sources.get(r.source);
      if(!source) continue;
      const job=JSON.parse(r.data), feed=r.source==='simplify';
      if(!r.missing && (prior.has(r.source)||(!feed && job.provider!=='workday' && Date.parse(job.postedAt)>start))) alertable.add(r.id);
      if(feed) {
        const b=boardFromURL(job.url);
        const owner=b && sources.get(boardId(b));
        if(owner && this.db.prepare('SELECT 1 FROM inventory WHERE source=? AND id=?').get(owner.id,r.id)
          && (!owner.failures || !job.posted || Date.parse(job.posted)<=owner.good)) continue;
      }
      const old=combined.get(r.id);
      if(old && !old.missing && (feed||r.missing)) continue;
      combined.set(r.id,{source:r.source,missing:r.missing,lastSeen:source.good});
    }
    const upsert=this.db.prepare('INSERT INTO catalog VALUES(?,?,?,?,?,NULL) ON CONFLICT(id) DO UPDATE SET '+
      'source=excluded.source,seen=CASE WHEN catalog.closed IS NULL THEN catalog.seen ELSE excluded.seen END,'+
      'lastSeen=MAX(catalog.lastSeen,excluded.lastSeen),closed=NULL');
    for(const [id,row] of combined) {
      if(row.missing && !active.has(id)) continue;
      if(!active.has(id) && alertable.has(id)) newOpenings.add(id);
      upsert.run(id,row.source,now,now,row.missing?0:row.lastSeen);
      active.delete(id);
    }
    const close=this.db.prepare('UPDATE catalog SET closed=? WHERE id=?');
    const clear=this.db.prepare('DELETE FROM matches WHERE id=?');
    for(const id of active){close.run(now,id);clear.run(id);}
    this.db.prepare('DELETE FROM observations WHERE checked<?').run(now-30*86400000);
    return newOpenings;
  }

  catalog({closed=false}={}) {
    const sql='SELECT c.*,i.data,i.missing,s.failures,s.good FROM catalog c JOIN inventory i ON i.id=c.id AND i.source=c.source '+
      'JOIN sources s ON s.id=c.source '+(closed?'':'WHERE c.closed IS NULL ')+'ORDER BY c.seen DESC';
    return this.db.prepare(sql).all().map(r=>({...JSON.parse(r.data),id:r.id,seen:r.seen,
      firstSeenAt:new Date(r.firstSeen).toISOString(),lastSeenAt:new Date(r.lastSeen).toISOString(),
      active:r.closed===null,missing:!!r.missing,stale:!!r.failures,lastCheck:r.good}));
  }
  rematch(profile,config,now=Date.now(),openings=new Set()) {
    const selected=this.registry().filter(r=>r.selected);
    const failed=new Set(selected.filter(r=>r.failures).map(r=>r.id));
    const unavailable=new Set(selected.map(r=>r.kind));
    for(const r of selected) if(!r.failures) unavailable.delete(r.kind);
    const remove=this.db.prepare('DELETE FROM matches WHERE profile=? AND id=?');
    const save=this.db.prepare('INSERT INTO matches VALUES(?,?,?,?) ON CONFLICT(profile,id) DO UPDATE SET fit=excluded.fit WHERE matches.fit!=excluded.fit');
    for(const job of this.catalog()) {
      const fit=match(job,config,now);
      if(!fit) {remove.run(profile,job.id);continue;}
      if(job.provider==='simplify') {
        const board=boardFromURL(job.url);
        if(board && (failed.has(boardId(board))||unavailable.has(board.kind))) {
          const label=({icims:'iCIMS',workday:'Workday'})[board.kind]||'Employer board';
          fit.flags.unshift(label+' unreachable. Verify link');
        }
      }
      save.run(profile,job.id,JSON.stringify(fit),Number(openings.has(job.id)));
    }
  }
  listings(profile='default') {
    const sql='SELECT c.id,c.seen,i.data,i.missing,s.failures,s.good,m.fit,m.pending FROM matches m JOIN catalog c ON m.id=c.id '+
      'JOIN inventory i ON c.id=i.id AND c.source=i.source JOIN sources s ON s.id=c.source WHERE c.closed IS NULL AND m.profile=? ORDER BY c.seen DESC';
    return this.db.prepare(sql).all(profile).map(r=>{
      const {description,...job}=JSON.parse(r.data);
      return {...job,...JSON.parse(r.fit),id:r.id,seen:r.seen,pending:r.pending,missing:!!r.missing,stale:!!r.failures,lastCheck:r.good};
    });
  }
  sent(id,profile='default'){this.db.prepare('UPDATE matches SET pending=0 WHERE profile=? AND id=?').run(profile,id);}
}
