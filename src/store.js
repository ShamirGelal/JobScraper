import { DatabaseSync } from 'node:sqlite';
import { boardFromURL, boardId, jobKey } from './sources.js';

export class Store {
  constructor(path) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS sources (' +
      'id TEXT PRIMARY KEY, label TEXT, good INTEGER, checked INTEGER, due INTEGER, ' +
      'failures INTEGER, problem TEXT, data TEXT);' +
      'CREATE TABLE IF NOT EXISTS jobs (' +
      'id TEXT PRIMARY KEY, data TEXT NOT NULL, seen INTEGER NOT NULL, closed INTEGER, pending INTEGER);' +
      'CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT);'
    );
  }
  close() { this.db.close(); }
  meta(key) { return this.db.prepare('SELECT value FROM settings WHERE name=?').get(key)?.value; }
  set(key, value) { this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(key,String(value)); }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  get(id) {
    const row = this.db.prepare('SELECT * FROM sources WHERE id=?').get(id);
    return row ? {...row, data:JSON.parse(row.data)} : {id, good:null, due:0, failures:0, data:{}};
  }
  status() {
    return this.db.prepare('SELECT id,label,good,checked,due,failures,problem FROM sources ORDER BY label').all();
  }
  failure(id, label, now, err, normalDelay) {
    const old = this.get(id);
    const failures = old.failures + 1;
    const offline = /^(ENOTFOUND|ENETUNREACH|EAI_AGAIN|ECONNRESET|ETIMEDOUT)$/.test(err.message);
    const delay = Math.max(err.retryAfter || 0, offline ? Math.min(normalDelay,300000) :
      Math.min(normalDelay * 2 ** Math.min(failures-1,8), Math.max(normalDelay,6*3600000)));
    this.db.prepare('INSERT OR REPLACE INTO sources VALUES(?,?,?,?,?,?,?,?)')
      .run(id,label,old.good,now,now + delay,failures,String(err.message).slice(0,220),JSON.stringify(old.data));
  }
  success(id, label, now, delay, data) {
    const old = this.get(id);
    // Confirm a removal on two complete snapshots. A failure never counts as a removal.
    if (data.jobs) {
      const current = new Set(data.jobs.map(j => jobKey(j.url)));
      for (const job of old.data.jobs || []) {
        if (!job.missing && !current.has(jobKey(job.url))) data.jobs.push({...job,missing:true});
      }
    }
    this.db.prepare('INSERT OR REPLACE INTO sources VALUES(?,?,?,?,?,?,?,?)')
      .run(id,label,now,now,now + delay,0,data.warning || null,JSON.stringify(data));
  }
  // Merge by posting identity. Prefer a direct board over a delayed copy from the feed.
  reconcile(activeIds, prior, now) {
    const rows = this.db.prepare('SELECT id,good,failures,data FROM sources WHERE good IS NOT NULL').all()
      .filter(row => activeIds.has(row.id)).map(row => ({...row,...JSON.parse(row.data)}));
    if (!rows.some(r => r.jobs)) return;
    const start = Number(this.meta('started') || now);
    this.set('started',start);
    const boards = new Map(rows.map(r => [r.id,r]));
    const combined = new Map(), alertable = new Set();
    for (const row of rows) {
      for (const j of row.jobs || []) {
        const id = jobKey(j.url);
        if (!id) continue;
        const feed = row.id === 'simplify';
        const direct = feed && boardFromURL(j.url);
        if (!j.missing && (prior.has(row.id) || (j.posted && !feed && Date.parse(j.posted) > start))) alertable.add(id);
        const owner = direct && boards.get(boardId(direct));
        if (owner && (!owner.failures || !j.posted || Date.parse(j.posted)<=owner.good)) continue;
        const existing = combined.get(id);
        if (existing && !existing.missing && (feed || j.missing)) continue;
        combined.set(id, {...j, lastCheck:row.good, stale:!!row.failures});
      }
    }
    const active = new Map(this.db.prepare('SELECT id,seen,pending FROM jobs WHERE closed IS NULL').all().map(j => [j.id,j]));
    const save = this.db.prepare('INSERT OR REPLACE INTO jobs(id,data,seen,closed,pending) VALUES (?,?,?,NULL,?)');
    for (const [id,job] of combined) {
      const prev = active.get(id);
      if (job.missing && !prev) continue;
      const pending = prev ? prev.pending : Number(alertable.has(id) && !job.missing);
      save.run(id,JSON.stringify(job),prev?.seen ?? now,pending);
      active.delete(id);
    }
    const close = this.db.prepare('UPDATE jobs SET closed=?,pending=0 WHERE id=?');
    for (const id of active.keys()) close.run(now,id);
  }
  listings() {
    return this.db.prepare('SELECT id,data,seen,pending FROM jobs WHERE closed IS NULL ORDER BY seen DESC').all()
      .map(({data,...row})=>({...JSON.parse(data),...row}));
  }
  sent(id) { this.db.prepare('UPDATE jobs SET pending=0 WHERE id=?').run(id); }
}
