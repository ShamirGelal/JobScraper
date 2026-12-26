import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {Store} from '../src/store.js';
import {normalize} from '../src/normalize.js';
import base from '../config.json' with {type:'json'};

const start=Date.UTC(2026,11,23);
const source='ashby:example';
const board={kind:'ashby',slug:'example',company:'Example'};
const job=(id='one',overrides={})=>normalize(board,{
  title:'Software Intern',url:'https://jobs.ashbyhq.com/example/'+id,
  locations:['Reston, VA','Remote'],description:'Build tools.',...overrides
});
const temp=()=>join(mkdtempSync(join(tmpdir(),'radar-lifecycle-')),'test.db');
function fixture(t,file=':memory:') {
  const state={store:new Store(file),now:start,config:base};
  t.after(()=>{
    state.store.close();
    if(file!==':memory:') rmSync(dirname(file),{recursive:true,force:true});
  });
  state.poll=(jobs,feed,options={})=>{
    const {store,now}=state;
    const prior=new Set(store.status().filter(s=>s.good!=null).map(s=>s.id));
    const active=new Set();
    store.transaction(()=>{
      for(const [key,rows] of [[source,jobs],['simplify',feed]]) {
        if(rows===undefined) continue;
        active.add(key);
        if(rows instanceof Error) store.failure(key,key,now,rows,60000);
        else if(rows!==null) store.success(key,key,now,60000,{jobs:rows});
      }
      const openings=store.reconcile(active,prior,now);
      store.rematch('default',state.config,now,openings);
      if(options.abort) throw Error('Interrupt before commit');
    });
    state.now+=60000;
  };
  return state;
}

test('history and pending alerts survive restart, repeated sightings stay compact',t=>{
  const file=temp();
  const s=fixture(t,file);
  const one=job(),two=job('two');
  s.poll([one]);
  assert.equal(s.store.listings()[0].baseline,true);
  assert.deepEqual(s.store.events({excludeBaseline:true}),[]);
  s.poll([one,two,{...two,url:two.url+'?utm_source=duplicate'}]);
  assert.equal(s.store.events().length,2);
  assert.equal(s.store.listings('default',{pendingOnly:true}).length,1);
  s.store.close();
  s.store=new Store(file);
  s.poll([one,two]);
  assert.ok(s.store.catalog().every(j=>j.change==='seen' && j.lastEvent==='new'));
  assert.equal(s.store.events({limit:1,excludeBaseline:true,profile:'default'})[0].id,two.id);
  assert.equal(s.store.events({since:start+1}).length,1);
  assert.equal(s.store.events({profile:'other'}).length,0);
  assert.equal(s.store.listings('default',{pendingOnly:true})[0].id,two.id);
  s.store.sent(two.id);
  assert.deepEqual(s.store.listings('default',{pendingOnly:true}),[]);
  assert.equal(s.store.events().length,2);
});

test('metadata, reordered locations and late details are quiet, real edits list changed fields once',t=>{
  const s=fixture(t);
  const one=job('one',{description:null,salaryMin:25,remote:false});
  s.poll([one]);
  const enriched={...one,description:'Build tools.',locations:[...one.locations].reverse(),revision:1,
    applicationUrl:one.url+'/apply?utm_source=foo',detailsAt:start+1};
  s.poll([enriched]);
  s.poll([{...enriched,revision:2,description:' Build  tools.\n'}]);
  assert.equal(s.store.events().length,1);
  const edit={...enriched,title:'Firmware Intern',salaryMin:30,remote:true,description:'Implement drivers.'};
  s.poll([edit,{...edit,url:edit.url+'?utm_source=other'}]);
  const [event]=s.store.events({excludeBaseline:true});
  assert.equal(event.type,'modified');
  assert.deepEqual(event.changed,['title','description','remote','salaryMin']);
  assert.equal(event.title,'Firmware Intern');
  assert.equal(s.store.events().at(-1).title,'Software Intern');
  assert.equal(s.store.listings()[0].pending,0);
  assert.equal(s.store.listings()[0].area,'Embedded');
  s.poll([edit]);
  assert.equal(s.store.events().length,2);
  assert.equal(s.store.listings()[0].change,'seen');
  assert.equal(s.store.listings()[0].changedAt,event.at);
});

test('an unrelated poll, one absence and failed requests cannot manufacture a closure',t=>{
  const s=fixture(t), one=job();
  s.poll([one],[]);
  s.poll([],[]);
  s.poll(Error('timeout'),[]);
  s.poll(null,[]);
  assert.equal(s.store.events().length,1);
  assert.equal(s.store.catalog()[0].lastSeenAt,new Date(start).toISOString());
  assert.ok(s.store.catalog()[0].missing && s.store.catalog()[0].stale);
  s.poll([one],[]);
  assert.equal(s.store.catalog()[0].change,'seen');
  assert.equal(s.store.listings()[0].pending,0);
  s.poll([],[]);
  s.poll([],[]);
  s.poll([],[]);
  assert.equal(s.store.catalog().length,0);
  assert.equal(s.store.catalog({closed:true})[0].change,'closed');
  const reopened=s.now;
  s.poll([one],[]);
  assert.deepEqual(s.store.events({id:one.id,profile:'default'}).map(e=>e.type),['reopened','closed','new']);
  assert.equal(s.store.listings()[0].pending,1);
  assert.equal(s.store.catalog()[0].seen,reopened);
  assert.equal(s.store.catalog()[0].firstSeenAt,new Date(start).toISOString());
});

test('feed aliases cannot resurrect a closed posting when its board is deselected',t=>{
  const s=fixture(t),one=job();
  const lead={...one,provider:'simplify',url:one.url+'/apply',title:'Software Internship'};
  s.poll(Error('offline'),[lead]);
  s.poll([one],[lead]);
  assert.equal(s.store.events().length,1);
  assert.equal(s.store.catalog()[0].title,one.title);
  s.poll([],[lead]);
  s.poll([],[lead]);
  s.poll(undefined,[lead]);
  s.poll(undefined,[{...lead,title:'New feed title'}]);
  assert.equal(s.store.catalog().length,0);
  s.poll([one],[lead]);
  assert.deepEqual(s.store.events().map(e=>e.type),['reopened','closed','new']);
});

test('pausing and reselecting a board does not close or reopen existing matches',t=>{
  const s=fixture(t);
  s.poll([job()]);
  s.poll(undefined);
  assert.equal(s.store.catalog().length,0);
  s.poll([job()]);
  assert.equal(s.store.listings()[0].pending,0);
  assert.equal(s.store.events().length,1);
});

test('upgrade pauses a removed Phase 2 source and preserves its original timestamp and pending alert',t=>{
  const file=temp();
  const db=new DatabaseSync(file);
  db.exec(`CREATE TABLE settings(name TEXT PRIMARY KEY,value TEXT);
    INSERT INTO settings VALUES('schema','2');
    CREATE TABLE sources(id TEXT PRIMARY KEY,label TEXT,good INTEGER,checked INTEGER,due INTEGER,failures INTEGER,problem TEXT,data TEXT);
    CREATE TABLE catalog(id TEXT PRIMARY KEY,source TEXT,firstSeen INTEGER,seen INTEGER,lastSeen INTEGER,closed INTEGER);
    CREATE TABLE inventory(source TEXT,id TEXT,data TEXT,missing INTEGER,PRIMARY KEY(source,id));
    CREATE TABLE matches(profile TEXT,id TEXT,fit TEXT,pending INTEGER,PRIMARY KEY(profile,id));`);
  const one=job();
  db.prepare("INSERT INTO sources VALUES(?,?,1,1,1,0,NULL,'{}')").run(source,'Example');
  db.prepare('INSERT INTO catalog VALUES(?,?,1,1,1,NULL)').run(one.id,source);
  db.prepare('INSERT INTO inventory VALUES(?,?,?,0)').run(source,one.id,JSON.stringify(one));
  db.prepare("INSERT INTO matches VALUES('default',?,'{}',1)").run(one.id);
  const disabled=job('disabled');
  db.prepare('INSERT INTO catalog VALUES(?,?,1,1,1,2)').run(disabled.id,source);
  db.prepare('INSERT INTO inventory VALUES(?,?,?,0)').run(source,disabled.id,JSON.stringify(disabled));
  db.close();
  const s=fixture(t,file);
  assert.equal(s.store.listings()[0].change,'seen');
  s.poll(undefined);
  assert.deepEqual(s.store.listings(),[]);
  s.poll([one,disabled]);
  assert.equal(s.store.listings().length,2);
  assert.deepEqual(s.store.listings('default',{pendingOnly:true}).map(j=>j.id),[one.id]);
  assert.ok(s.store.catalog().every(j=>j.seen===1));
  assert.deepEqual(s.store.events(),[]);
});

test('disqualifying edits remain visible to the original audience, new preferences trigger a full rematch',t=>{
  const s=fixture(t);
  s.poll([job()]);
  const changed=job('one',{description:'Must graduate in 2028.'});
  s.poll([changed]);
  assert.equal(s.store.listings().length,0);
  assert.equal(s.store.events({profile:'default'})[0].type,'modified');
  s.config={...base,graduation:'2028-05'};
  s.poll([changed]);
  assert.equal(s.store.listings()[0].pending,0);
  assert.equal(s.store.events().length,2);
});

test('aborted scan rolls back staged edits, lifecycle and queue as a unit',t=>{
  const s=fixture(t);
  s.poll([job()]);
  assert.throws(()=>s.poll([job('two')],undefined,{abort:true}),/Interrupt/);
  s.poll([job()]);
  assert.equal(s.store.events().length,1);
  assert.equal(s.store.catalog().length,1);
  assert.equal(s.store.listings()[0].pending,0);
});
