import {jobKey} from './identity.js';

// Compare the employer's substantive fields only. The first successful detail
// fetch, a new tracking URL or a cache refresh is not an employer edit.
const fields=['title','company','locations','description','type','remote','salaryMin',
  'salaryMax','salaryUnit','currency','terms','degrees','applicationUrl'];
function comparable(key,value) {
  if(key==='applicationUrl') return jobKey(value);
  if(Array.isArray(value)) return value.length?JSON.stringify([...new Set(value)].sort()):null;
  return typeof value==='string'?value.trim().replace(/\s+/g,' ')||null:value;
}
function changedFields(before,after) {
  const a=JSON.parse(before), b=JSON.parse(after);
  return JSON.stringify(fields.filter(key=>{
    const old=comparable(key,a[key]), next=comparable(key,b[key]);
    return old!=null && next!=null && old!==next;
  }));
}

export function installLifecycle(db) {
  // Phase 1 and 2 databases keep identities, first-seen timestamps and queues.
  // The old snapshots are "seen" and have no invented historical events.
  if(!db.prepare('PRAGMA table_info(catalog)').all().some(c=>c.name==='paused')) {
    db.exec("ALTER TABLE catalog ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;"+
      "ALTER TABLE catalog ADD COLUMN change TEXT NOT NULL DEFAULT 'seen';"+
      "ALTER TABLE catalog ADD COLUMN latest INTEGER;"+
      "ALTER TABLE catalog ADD COLUMN generation INTEGER NOT NULL DEFAULT 0;");
    // Older versions also used "closed" when a board left the monitored set.
    // Only two confirmed absences justify generating a future reopening alert.
    db.exec(`UPDATE catalog SET paused=1,closed=NULL WHERE closed IS NOT NULL AND EXISTS
      (SELECT 1 FROM inventory i WHERE i.source=catalog.source AND i.id=catalog.id AND i.missing<2)`);
  }
  db.function('changed_fields',changedFields);
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      seq INTEGER PRIMARY KEY, id TEXT NOT NULL, source TEXT NOT NULL, at INTEGER NOT NULL,
      type TEXT NOT NULL, baseline INTEGER NOT NULL, changed TEXT NOT NULL,
      title TEXT NOT NULL, company TEXT NOT NULL, url TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS event_profiles (profile TEXT, seq INTEGER, PRIMARY KEY(profile,seq));
    CREATE INDEX IF NOT EXISTS events_by_job ON events(id,seq);
    CREATE INDEX IF NOT EXISTS catalog_by_source ON catalog(source,closed);
    CREATE INDEX IF NOT EXISTS catalog_by_generation ON catalog(generation);
    CREATE INDEX IF NOT EXISTS matches_by_id ON matches(id);
    CREATE INDEX IF NOT EXISTS pending_alerts ON matches(profile,id) WHERE pending=1;
    CREATE INDEX IF NOT EXISTS inventory_by_id ON inventory(id);
    CREATE INDEX IF NOT EXISTS observations_by_time ON observations(checked);

    -- Stage only changes, in the same transaction as each complete snapshot.
    -- Inventory's upsert skips unchanged rows. Rollback also undoes staging.
    CREATE TEMP TABLE edits(source TEXT, id TEXT, changed TEXT DEFAULT '[]', PRIMARY KEY(source,id));
    CREATE TEMP TRIGGER on_inventory_insert AFTER INSERT ON inventory BEGIN
      INSERT OR REPLACE INTO edits(source,id) VALUES(new.source,new.id);
    END;
    CREATE TEMP TRIGGER on_inventory_update AFTER UPDATE ON inventory BEGIN
      INSERT OR REPLACE INTO edits VALUES(new.source,new.id,
        CASE WHEN old.data=new.data THEN '[]' ELSE changed_fields(old.data,new.data) END);
    END;
  `);
}

export const eventColumns='c.change, e.type AS lastEvent, e.at AS changedAt, e.changed, e.baseline';
export function eventFields(row) {
  return {change:row.change,lastEvent:row.lastEvent,changedAt:row.changedAt,
    changed:JSON.parse(row.changed||'[]'),baseline:!!row.baseline};
}

export function events(db,{limit=100,id,since,profile,excludeBaseline=false}={}) {
  if(!Number.isSafeInteger(limit)||limit<0) throw Error('Expected a nonnegative event limit');
  const where=[],params=[];
  if(id!=null) {where.push('e.id=?');params.push(id);}
  if(since!=null) {where.push('e.at>=?');params.push(since);}
  if(profile!=null) {where.push('p.profile=?');params.push(profile);}
  if(excludeBaseline) where.push('e.baseline=0');
  const sql='SELECT e.* FROM events e '+
    (profile!=null?'JOIN event_profiles p ON p.seq=e.seq ':'')+
    (where.length?'WHERE '+where.join(' AND '):'')+' ORDER BY e.seq DESC LIMIT ?';
  return db.prepare(sql).all(...params,limit).map(row=>({...row,baseline:!!row.baseline,changed:JSON.parse(row.changed)}));
}

// Reconsider all identities on a board when it enters or leaves the monitored
// set. Other polls touch just the subset added, edited or missing this round.
export function reconcile(store,activeIds,prior,now) {
  const {db}=store;
  const tracked=store.meta('tracked');
  const previous=new Set(tracked?JSON.parse(tracked):
    db.prepare('SELECT DISTINCT source FROM catalog WHERE closed IS NULL AND paused=0').all().map(r=>r.source));
  const sources=new Map(store.status().filter(r=>activeIds.has(r.id)&&r.good!=null).map(r=>[r.id,r]));
  const mark=db.prepare('INSERT OR IGNORE INTO edits(source,id) SELECT source,id FROM inventory WHERE source=?');
  for(const id of previous) if(!sources.has(id)) mark.run(id);
  for(const id of sources.keys()) if(!previous.has(id)) mark.run(id);
  store.set('tracked',JSON.stringify([...sources.keys()]));
  const start=Number(store.meta('started')??now);
  if(sources.size && !store.meta('started')) store.set('started',start);
  const generation=Number(store.meta('generation')||0)+1;
  store.set('generation',generation);
  const openings=new Set();
  const byId=db.prepare(`SELECT i.*,x.changed FROM inventory i
    LEFT JOIN edits x ON x.source=i.source AND x.id=i.id WHERE i.id=? ORDER BY i.source`);
  const old=db.prepare('SELECT * FROM catalog WHERE id=?');
  const pause=db.prepare('UPDATE catalog SET paused=1 WHERE id=?');
  const save=db.prepare(`INSERT INTO catalog(id,source,firstSeen,seen,lastSeen,closed,paused,change,latest,generation)
    VALUES(?,?,?,?,?,?,0,?,?,?) ON CONFLICT(id) DO UPDATE SET source=excluded.source,
    seen=excluded.seen,lastSeen=MAX(catalog.lastSeen,excluded.lastSeen),
    closed=excluded.closed,paused=0,change=excluded.change,latest=excluded.latest,generation=excluded.generation`);
  const record=db.prepare(`INSERT INTO events(id,source,at,type,baseline,changed,title,company,url)
    VALUES(?,?,?,?,?,?,?,?,?)`);
  const remember=db.prepare('INSERT INTO event_profiles SELECT profile,? FROM matches WHERE id=?');
  const clear=db.prepare('DELETE FROM matches WHERE id=?');

  for(const {id} of db.prepare('SELECT DISTINCT id FROM edits').iterate()) {
    const current=old.get(id);
    const rows=byId.all(id);
    // Prefer an observed employer posting to a feed copy. A lagging feed must
    // not resurrect a posting that an employer removed in two complete polls.
    const live=rows.filter(r=>sources.has(r.source));
    const direct=live.filter(r=>r.source!=='simplify');
    const candidates=direct.length?direct:live;
    let row=candidates.find(r=>!r.missing && r.source===current?.source)
      ??candidates.find(r=>!r.missing)??candidates.find(r=>r.missing===1);
    let type,changed='[]',baseline=false;
    if(!row) {
      if(!current || current.closed!=null) continue;
      // Deselection is not evidence of closure. Hide matches but preserve
      // the outstanding queue and last known state across a disabled period.
      row=live.find(r=>r.source===current.source);
      if(!row) {pause.run(id);continue;}
      type='closed';
    } else if(row.missing) {
      if(!current || current.closed!=null) continue;
    } else if(!current || current.closed!=null) {
      // Disabling a board cannot turn its stale aggregate copy into a repost.
      if(current && row.source==='simplify' && current.source!=='simplify') continue;
      type=current?'reopened':'new';
      const job=JSON.parse(row.data);
      const posted=Date.parse(job.postedAt);
      const published=job.provider!=='workday' && posted>start && posted<=now;
      baseline=!live.some(r=>!r.missing && prior.has(r.source)) && !published;
      if(!baseline) openings.add(id);
    } else if(current.source===row.source && row.changed && row.changed!=='[]') {
      type='modified';
      changed=row.changed;
    }
    let latest=current?.latest??null;
    if(type) {
      const job=JSON.parse(row.data);
      latest=record.run(id,row.source,now,type,Number(baseline),changed,job.title,job.company,job.url).lastInsertRowid;
      // Retain the previous audience for closures and edits that disqualify a
      // match. rematch() adds the new audience before the transaction commits.
      remember.run(latest,id);
      if(type==='closed') clear.run(id);
    }
    const opening=type==='new'||type==='reopened';
    save.run(id,row.source,current?.firstSeen??now,opening?now:current.seen,
      row.missing?current.lastSeen:sources.get(row.source).good,type==='closed'?now:null,
      type||(!row.missing && row.changed!=null?'seen':current.change),latest,generation);
  }
  db.exec('DELETE FROM edits');
  db.prepare('DELETE FROM observations WHERE checked<?').run(now-30*86400000);
  return openings;
}
