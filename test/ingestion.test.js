import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {scan,deliver} from '../src/scan.js';
import {Store} from '../src/store.js';
import base from '../config.json' with {type:'json'};
const config={...base,boards:{},autoBoardLimit:0,profiles:{second:{graduation:'2028-05',classYear:2}}};
const board={kind:'ashby',slug:'Example',company:'Example'};
const make=(id,title,descriptionPlain)=>({id,title,descriptionPlain,location:'Reston, VA',jobUrl:'https://jobs.ashbyhq.com/example/'+id});
const start=Date.UTC(2026,11,23);
const temp=t=>{
  const dir=mkdtempSync(join(tmpdir(),'radar-db-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return join(dir,'test.db');
};
const opts=(now,jobs)=>({now,directOnly:true,force:true,pace:0,log:()=>{},get:async()=>({jobs})});

test('registry persists manual settings, disablement and health across process restarts',async t=>{
  const file=temp(t);
  let db=new Store(file);
  const id=db.register(board,'manual',8);
  db.enable(id,false);
  db.close();
  db=new Store(file);
  try {
    db.register(board,'config',10);
    assert.equal(db.registry()[0].minutes,8);
    assert.equal((await scan(db,config,opts(start,[]))).checked,0);
    db.enable(id,true);
    await scan(db,config,opts(start+1,[make('a','Software Intern','A')]));
    assert.equal(db.registry()[0].good,start+1);
    assert.equal(db.registry()[0].selected,1);
    db.enable(id,false);
    await scan(db,config,opts(start+2,[]));
    assert.equal(db.catalog().length,0);
  } finally {db.close();}
});

test('retain complete text and nonmatches once, match independently, deliver separately',async t=>{
  const db=new Store(':memory:'); t.after(()=>db.close());
  const id=db.register(board);
  const long='Design & engineering — '.repeat(5000).trim();
  const jobs=[make('m','Marketing Intern',long),make('b','Software Intern','Must graduate in 2028.')];
  await scan(db,config,opts(start,jobs));
  assert.equal(db.catalog().length,2);
  assert.equal(db.catalog().find(j=>j.title==='Marketing Intern').description,long);
  assert.equal(db.listings().length,0);
  assert.equal(db.listings('second').length,1);
  assert.ok(!('priority' in db.priorJobs(id).values().next().value));
  jobs.push(make('c','Software Intern',long));
  await scan(db,config,opts(start+300000,jobs));
  assert.equal(db.listings()[0].pending,1);
  assert.equal((await deliver(db,()=>{})).sent,1);
  assert.equal((await deliver(db,()=>{})).sent,0);
  assert.equal((await deliver(db,()=>{},()=>{},'second')).sent,1);
  const job=db.catalog().find(j=>j.externalId==='c');
  assert.equal(job.postedAt,null);
  assert.equal(job.firstSeenAt,new Date(start+300000).toISOString());
  assert.equal(job.active,true);
  assert.equal(job.salaryMax,null);
  db.rematch('third',{...config,graduation:'2028-05'},start);
  assert.equal(db.listings('third').length,2);
  assert.ok(db.listings('third').every(j=>!j.pending));
});

test('migration preserves Phase 1 first-seen and unsent queue and can reopen the database',t=>{
  const file=temp(t), legacy=new DatabaseSync(file);
  legacy.exec('CREATE TABLE sources (id TEXT PRIMARY KEY,label TEXT,good INTEGER,checked INTEGER,due INTEGER,failures INTEGER,problem TEXT,data TEXT);'+
    'CREATE TABLE jobs(id TEXT PRIMARY KEY,data TEXT,seen INTEGER,closed INTEGER,pending INTEGER);');
  const job={area:'Software',title:'Software Intern',locations:['Reston, VA'],flags:[],url:'https://jobs.ashbyhq.com/example/old'};
  legacy.prepare('INSERT INTO sources VALUES(?,?,?,?,?,0,NULL,?)').run('ashby:example','Example',start,start,start,JSON.stringify({jobs:[job]}));
  legacy.prepare('INSERT INTO jobs VALUES(?,?,?,NULL,1)').run('ashby:old',JSON.stringify(job),start-100);
  legacy.close();
  for(let i=0;i<2;i++){
    const db=new Store(file);
    assert.equal(db.listings()[0].pending,1);
    assert.equal(db.catalog()[0].seen,start-100);
    db.close();
  }
});
