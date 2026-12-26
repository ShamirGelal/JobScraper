import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/store.js';
import {scan,deliver,validate} from '../src/scan.js';
import {feedURL} from '../src/sources.js';

// Keep exercising the Phase 2 configuration without a discovery section.
const cfg={...JSON.parse(readFileSync(new URL('../config.json',import.meta.url))),discovery:undefined,
  boardMinutes:5,discoveredMinutes:20,priorityMinutes:undefined,priorityBoards:undefined,lowPriorityBoards:undefined,
  boards:{ashby:{acme:'Acme'}},autoBoardLimit:0};
const start=Date.UTC(2026,11,23);
const item=id=>({jobUrl:'https://jobs.ashbyhq.com/acme/'+id,location:'Arlington, VA', title:'Software Intern '+id});
const feed=(j,active=true)=>({url:j.jobUrl+'/apply',locations:[j.location],title:j.title,company_name:'Acme',active});
const noop=()=>{};
function example(db) {
  const state={db,clock:start,board:[item('A')],feed:[feed(item('A'))],hits:[]};
  state.run=async (changes={})=>{
    const result=await scan(state.db,cfg,{now:state.clock,pace:0,force:true,log:noop,get:async url=>{
      state.hits.push(url);
      if(url===feedURL) return state.feed;
      if(state.error)throw state.error;
      return {jobs:state.board};
    },...changes});
    state.clock+=300000;
    return result;
  };
  return state;
}
test('baseline stays quiet, queued changes survive a failed delivery and a process restart',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'radar-test-'));
  const file=join(dir,'test.sqlite');
  const s=example(new Store(file));
  t.after(()=>{s.db.close();rmSync(dir,{recursive:true,force:true})});
  await s.run();
  assert.equal(s.db.listings().length,1);
  assert.equal(s.db.listings()[0].pending,0);
  s.board.push(item('B'));
  s.feed.push(feed(item('B')));
  await s.run();
  assert.equal(s.db.listings().length,2);
  const fail=await deliver(s.db,async()=>{throw Error('No desktop')},noop);
  assert.equal(fail.remaining,1);
  s.db.close();
  s.db=new Store(file);
  await s.run();
  const alerts=[];
  const record=job=>alerts.push(job.title);
  await deliver(s.db,record);
  await s.run();
  await deliver(s.db,record);
  assert.deepEqual(alerts,['Software Intern B']);
});
test('an error never counts as removal, two complete absences permit a reopening alert',async t=>{
  const s=example(new Store(':memory:'));t.after(()=>s.db.close());
  await s.run();
  s.error=Error('offline');
  assert.equal((await s.run()).failed,1);
  assert.equal(s.db.listings().length,1);
  s.error=null;
  s.board=[];
  await s.run();
  assert.ok(s.db.listings()[0].missing);
  await s.run();
  assert.equal(s.db.listings().length,0);
  s.board=[item('A')];
  await s.run();
  assert.equal(s.db.listings()[0].pending,1);
});
test('a transient disappearance or a title edit does not resend',async t=>{
  const s=example(new Store(':memory:'));t.after(()=>s.db.close());
  await s.run();
  s.board=[]; await s.run();
  s.board=[{...item('A'),title:'Firmware Intern'}];await s.run();
  assert.equal(s.db.listings()[0].pending,0);
  assert.equal(s.db.listings()[0].title,'Firmware Intern');
});
test('source-specific backoff honors Retry-After even if a scan was requested',async t=>{
  const s=example(new Store(':memory:'));t.after(()=>s.db.close());
  s.error=Object.assign(Error('Slow down'),{retryAfter:900000});
  await s.run(); s.hits=[];
  await s.run();
  assert.deepEqual(s.hits,[feedURL]);
  assert.equal(s.db.get('ashby:acme').due,start+900000);
});
test('board and aggregate run at separate rates and Firecrawl stays opt-in',async t=>{
  validate(cfg);
  const s=example(new Store(':memory:'));t.after(()=>s.db.close());
  await s.run();s.hits=[];
  await s.run({force:false});
  assert.equal(s.hits.length,1);
  assert.match(s.hits[0],/api.ashbyhq.com/);
});

test('persistent DNS errors back off without deleting the last good inventory',async t=>{
  const s=example(new Store(':memory:')); t.after(()=>s.db.close());
  await s.run();
  s.error=Object.assign(Error('Request failed'),{cause:{code:'ENOTFOUND'}});
  await s.run();
  const first=s.db.get('ashby:acme');
  assert.equal(first.due-first.checked,300000);
  await s.run();
  const next=s.db.get('ashby:acme');
  assert.equal(next.due-next.checked,600000);
  assert.equal(s.db.catalog().length,1);
  s.error=null;
  s.clock=next.due;
  await s.run();
  assert.equal(s.db.get('ashby:acme').failures,0);
  assert.equal(s.db.listings()[0].pending,0);
});
test('a new feed-only employer is reported after baseline',async t=>{
  const s=example(new Store(':memory:'));t.after(()=>s.db.close());
  await s.run();
  s.feed.push({...feed(item('C')),url:'https://jobs.example.org/987'});
  await s.run();
  assert.equal(s.db.listings().filter(j=>j.pending).length,1);
});
test('a newer board suppresses an ineligible duplicate from the feed',async t=>{
  const s=example(new Store(':memory:'));t.after(()=>s.db.close());
  s.board[0].descriptionPlain='Must graduate in 2028.';
  await s.run();
  assert.equal(s.db.listings().length,0);
  s.error=Error('offline');
  await s.run();
  assert.equal(s.db.listings().length,0);
});

test('flag feed leads during a provider outage and reconcile the same job without an extra alert',async t=>{
  const db=new Store(':memory:'); t.after(()=>db.close());
  const host='careers-gdms.icims.com';
  const config={...cfg,boards:{icims:{[host]:'Example'}}};
  const lead={...feed(item('A')),url:'https://'+host+'/jobs/100/job?mobile=true'};
  let offline=true;
  const get=async url=>{
    if(url===feedURL) return [lead];
    if(offline) throw Object.assign(Error('offline'),{cause:{code:'ENOTFOUND'}});
    if(url.includes('/jobs/search')) return '<a href="/jobs/100/engineering/job">Software Intern A</a>';
    return '<script type="application/ld+json">'+JSON.stringify({'@type':'JobPosting',description:'Build software.'})+'</script>';
  };
  await scan(db,config,{now:start,pace:0,get,log:noop});
  assert.equal(db.listings()[0].source,'Simplify');
  assert.match(db.listings()[0].flags[0],/iCIMS unreachable/);
  offline=false;
  await scan(db,config,{now:start+300000,pace:0,get,log:noop});
  const jobs=db.listings();
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].source,'icims');
  assert.equal(jobs[0].pending,0);
  assert.equal(jobs[0].flags.some(f=>f.includes('unreachable')),false);
  assert.equal(db.catalog()[0].description,'Build software.');
});
test('discovery follows an employer before its next opening and fires for a new unlisted-in-feed role',async t=>{
  const db=new Store(':memory:');t.after(()=>db.close());
  const config={...cfg,boards:{},autoBoardLimit:1};
  const board=[item('A')];
  const get=async url=>{
    if (url===feedURL) return [feed(item('A'))];
    assert.equal(url,'https://api.ashbyhq.com/posting-api/job-board/acme');
    return {jobs:board};
  };
  await scan(db,config,{now:start,pace:0,get,log:noop});
  board.push(item('B'));
  await scan(db,config,{now:start+1200000,pace:0,get,log:noop});
  assert.deepEqual(db.listings().filter(j=>j.pending).map(j=>j.title),['Software Intern B']);
});
test('Firecrawl searches are capped to one request per configured query per day',async t=>{
  const db=new Store(':memory:');t.after(()=>db.close());
  let searches=0;
  const config={...cfg,boards:{},firecrawl:{enabled:true,queries:['intern'],resultsPerQuery:5}};
  const get=async url=>{
    if (url===feedURL) return [feed(item('A'))];
    if (url.includes('firecrawl.dev')) {
      searches++;
      return {success:true,data:{web:[{url:item('A').jobUrl}]}};
    }
    return {jobs:[item('A')]};
  };
  for (const time of [start,start+60000,start+86400000])
    await scan(db,config,{now:time,force:true,apiKey:'test',pace:0,get,log:noop});
  assert.equal(searches,2);
  assert.equal(db.listings().length,1);
  assert.equal(db.listings()[0].pending,0);
});
test('initial feed failure followed by recovery does not send a wall of old jobs',async t=>{
  const s=example(new Store(':memory:'));t.after(()=>s.db.close());
  await s.run({get:async()=>{throw Object.assign(Error('offline'),{cause:{code:'ENOTFOUND'}})}});
  s.feed.push({...feed(item('B')),url:'https://company.test/123'});
  await s.run();
  assert.equal(s.db.listings().length,2);
  assert.equal(s.db.listings().filter(j=>j.pending).length,0);
});
