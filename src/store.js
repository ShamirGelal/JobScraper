import {DatabaseSync} from 'node:sqlite';
import {boardFromURL,boardId,jobKey} from './identity.js';
import {boardURL} from './providers/index.js';
import {match} from './match.js';
import {installLifecycle,reconcile,events,eventColumns,eventFields} from './lifecycle.js';
import {createHash} from 'node:crypto';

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
      installLifecycle(this.db);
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
  notificationEpoch=0;
  notificationsEnabled(){return this.meta('notifications')!=='off';}
  setNotifications(enabled) {
    if(enabled===this.notificationsEnabled()) return;
    this.transaction(()=>{
      this.set('notifications',enabled?'on':'off');
      if(!enabled) this.db.exec("UPDATE matches SET pending=0 WHERE profile='default' AND pending=1");
    });
    // An in-flight delivery must not restart an old batch after a quick off/on.
    this.notificationEpoch++;
  }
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
    const unique=new Set();
    if(jobs) {
      // Only a completed board enumeration can advance the absence counter.
      const absent=new Set(this.db.prepare('SELECT id FROM inventory WHERE source=? AND missing<2').all(source).map(r=>r.id));
      const upsert=this.db.prepare('INSERT INTO inventory VALUES(?,?,?,0) ON CONFLICT(source,id) DO UPDATE SET '+
        'data=excluded.data,missing=0 WHERE inventory.data!=excluded.data OR inventory.missing!=0');
      for(const job of jobs) {
        const id=job.id||jobKey(job.url);
        if(!id) throw Error('Missing normalized identity');
        if(unique.has(id)) continue;
        unique.add(id);
        absent.delete(id);
        upsert.run(source,id,JSON.stringify(job));
      }
      const miss=this.db.prepare('UPDATE inventory SET missing=missing+1 WHERE source=? AND id=?');
      for(const id of absent) miss.run(source,id);
      // Identical inventory rows skip the update trigger. Track their observation
      // without reading large descriptions or appending a history row for each poll.
      this.db.prepare("UPDATE catalog SET lastSeen=MAX(lastSeen,?),change='seen' WHERE source=? AND closed IS NULL AND paused=0 "+
        "AND id IN (SELECT id FROM inventory WHERE source=? AND missing=0)").run(now,source,source);
    }
    this.db.prepare('INSERT OR REPLACE INTO sources VALUES(?,?,?,?,?,0,?,?)')
      .run(source,label,now,now,now+interval,meta.warning||null,JSON.stringify(meta));
    this.db.prepare('INSERT OR REPLACE INTO observations VALUES(?,?,1,?,?)').run(source,now,jobs?unique.size:null,meta.missingDetails??null);
  }

  reconcile(activeIds,prior,now) {return reconcile(this,activeIds,prior,now);}
  events(options) {return events(this.db,options);}

  catalog({closed=false}={}) {
    const sql=`SELECT c.*,${eventColumns},i.data,i.missing,s.failures,s.good FROM catalog c
      JOIN inventory i ON i.id=c.id AND i.source=c.source JOIN sources s ON s.id=c.source
      LEFT JOIN events e ON e.seq=c.latest WHERE c.paused=0 ${closed?'':'AND c.closed IS NULL'} ORDER BY c.seen DESC`;
    return this.db.prepare(sql).all().map(r=>({...JSON.parse(r.data),...eventFields(r),id:r.id,seen:r.seen,
      firstSeenAt:new Date(r.firstSeen).toISOString(),lastSeenAt:new Date(r.lastSeen).toISOString(),
      active:r.closed===null,missing:!!r.missing,stale:!!r.failures,lastCheck:r.good}));
  }
  matchSignature(config,now) {
    return createHash('sha256').update(JSON.stringify(['eligibility-v1',config,Math.floor(now/86400000)])).digest('hex');
  }
  needsRematch(profile,config,now) {
    const prior=JSON.parse(this.meta('match:'+profile)||'{}');
    return prior.signature!==this.matchSignature(config,now);
  }
  rematch(profile,config,now=Date.now(),openings=new Set()) {
    const alerts=profile!=='default'||this.notificationsEnabled();
    const selected=this.registry().filter(r=>r.selected);
    const failed=new Set(selected.filter(r=>r.failures).map(r=>r.id));
    const unavailable=new Set(selected.map(r=>r.kind));
    for(const r of selected) if(!r.failures) unavailable.delete(r.kind);
    const remove=this.db.prepare('DELETE FROM matches WHERE profile=? AND id=?');
    const save=this.db.prepare('INSERT INTO matches VALUES(?,?,?,?) ON CONFLICT(profile,id) DO UPDATE SET fit=excluded.fit WHERE matches.fit!=excluded.fit');
    // A missed generation, a new day, or changed preferences require a full pass.
    // Otherwise avoid decoding and matching the entire fleet on every short poll.
    const generation=Number(this.meta('generation')||0);
    const stamp='match:'+profile;
    const prior=JSON.parse(this.meta(stamp)||'{}');
    const signature=this.matchSignature(config,now);
    const health=JSON.stringify([[...failed],[...unavailable]]);
    const incremental=generation===prior.generation+1 && signature===prior.signature;
    const scope=incremental?"AND (c.generation=?"+(health===prior.health?'':" OR c.source='simplify'")+")":'';
    const rows=this.db.prepare(`SELECT c.id,i.data FROM catalog c JOIN inventory i ON c.id=i.id AND c.source=i.source
      WHERE c.closed IS NULL AND c.paused=0 ${scope}`);
    for(const row of rows.iterate(...(incremental?[generation]:[]))) {
      const job=JSON.parse(row.data);
      const fit=match(job,config,now);
      if(!fit) {remove.run(profile,row.id);continue;}
      if(job.provider==='simplify') {
        const board=boardFromURL(job.url);
        if(board && (failed.has(boardId(board))||unavailable.has(board.kind))) {
          const label=({icims:'iCIMS',workday:'Workday'})[board.kind]||'Employer board';
          fit.flags.unshift(label+' unreachable. Verify link');
        }
      }
      save.run(profile,row.id,JSON.stringify(fit),Number(alerts && openings.has(row.id)));
    }
    this.db.prepare(`INSERT OR IGNORE INTO event_profiles SELECT m.profile,c.latest FROM catalog c
      JOIN matches m ON c.id=m.id JOIN events e ON e.seq=c.latest
      WHERE c.generation=? AND m.profile=? AND e.at=?`).run(generation,profile,now);
    this.set(stamp,JSON.stringify({generation,signature,health}));
  }
  listings(profile='default',{pendingOnly=false}={}) {
    const sql=`SELECT c.id,c.seen,${eventColumns},i.data,i.missing,s.failures,s.good,m.fit,m.pending FROM matches m JOIN catalog c ON m.id=c.id
      JOIN inventory i ON c.id=i.id AND c.source=i.source JOIN sources s ON s.id=c.source LEFT JOIN events e ON e.seq=c.latest
      WHERE c.closed IS NULL AND c.paused=0 AND m.profile=? ${pendingOnly?'AND m.pending=1':''} ORDER BY c.seen DESC`;
    return this.db.prepare(sql).all(profile).map(r=>{
      const {description,...job}=JSON.parse(r.data);
      return {...job,...JSON.parse(r.fit),...eventFields(r),id:r.id,seen:r.seen,pending:r.pending,missing:!!r.missing,stale:!!r.failures,lastCheck:r.good};
    });
  }
  sent(id,profile='default'){this.db.prepare('UPDATE matches SET pending=0 WHERE profile=? AND id=?').run(profile,id);}
}
