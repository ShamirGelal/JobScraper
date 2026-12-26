import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Store} from '../src/store.js';
import {scan,validate} from '../src/scan.js';
import {nextDelay,scheduleFor,setPriority} from '../src/schedule.js';
import {urls} from '../src/discovery/sources.js';
import config from '../config.json' with {type:'json'};

const minute=60000, start=Date.UTC(2026,11,25);
const base={...config,boards:{ashby:{a:'A',b:'B',c:'C'}},priorityBoards:['ashby:c'],lowPriorityBoards:['ashby:a']};
const log=()=>{};
function setup(t) {
  const db=new Store(':memory:');
  t.after(()=>db.close());
  return db;
}
async function sweep(db,settings,now,options={}) {
  const hits=[];
  const get=async url=>{hits.push(url.split('/').at(-1));return {jobs:[]};};
  const result=await scan(db,settings,{now,get,directOnly:true,pace:0,log,...options});
  assert.equal(result.failed,0);
  return hits;
}
test('exact 2, 10 and 30 minute boundaries, independent of declaration order',async t=>{
  const db=setup(t);
  assert.deepEqual(await sweep(db,base,start),['c','b','a']);
  assert.equal(nextDelay(db,start),30000);
  assert.equal(nextDelay(db,start+2*minute-1),1);
  assert.deepEqual(await sweep(db,base,start+2*minute-1),[]);
  assert.deepEqual(await sweep(db,base,start+2*minute),['c']);
  assert.deepEqual(await sweep(db,base,start+10*minute),['c','b']);
  assert.deepEqual(await sweep(db,base,start+30*minute),['c','b','a']);
  assert.equal(nextDelay(db,start+32*minute),0);
});
test('priority passes commit before background work and immediately resume it',async t=>{
  const db=setup(t);
  const options={watch:true};
  assert.deepEqual(await sweep(db,base,start,options),['c']);
  assert.equal(nextDelay(db,start),0);
  assert.deepEqual(await sweep(db,base,start,options),['b','a']);
  assert.deepEqual(await sweep(db,base,start,options),[]);
  assert.equal(nextDelay(db,start),30000);
});
test('a priority deadline drains in-flight boards, then resumes overdue background work',async t=>{
  const db=setup(t);
  const settings={...base,boards:{ashby:{a:'A',b:'B',c:'C',d:'D',e:'E',f:'F',g:'G'}}};
  let now=start;
  const hits=[];
  const opts={watch:true,directOnly:true,pace:0,log,clock:()=>now,get:async url=>{
    hits.push(url.split('/').at(-1));
    if(hits.length===5) now=start+2*minute;
    return {jobs:[]};
  }};
  await scan(db,settings,opts);
  const first=await scan(db,settings,opts);
  assert.equal(first.checked,4);
  assert.deepEqual(hits,['c','b','a','d','e']);
  assert.equal(db.registry().filter(row=>row.good).length,5);
  assert.equal(nextDelay(db,now),0);
  await scan(db,settings,opts);
  assert.deepEqual(hits.slice(5),['c']);
  await scan(db,settings,opts);
  assert.deepEqual(hits.slice(6),['f','g']);
  assert.equal(nextDelay(db,now),30000);
});
test('a saturated 60-board batch shares capacity and drains oldest first without sleeping',async t=>{
  const db=setup(t);
  const names=Array.from({length:120},(_,i)=>'firm'+i.toString().padStart(3,'0'));
  const ids=names.map(s=>'ashby:'+s);
  const settings={...base,boards:{ashby:Object.fromEntries(names.map(s=>[s,s]))},
    priorityBoards:ids.slice(0,40),lowPriorityBoards:ids.slice(80)};
  const first=await sweep(db,settings,start);
  assert.deepEqual(first,[...names.slice(0,30),...names.slice(40,60),...names.slice(80,90)]);
  assert.equal(nextDelay(db,start),0);
  const second=await sweep(db,settings,start);
  assert.equal(new Set([...first,...second]).size,120);
  assert.equal(nextDelay(db,start),30000);
  assert.deepEqual(await sweep(db,settings,start+2*minute),names.slice(0,40));
});
test('durable choices survive restart, preserve cooldowns and restore manual intervals',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'watch-'));
  const file=join(dir,'store.db');
  let db=new Store(file);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  const id=db.register({kind:'ashby',slug:'manual',company:'Manual'},'manual',7);
  await sweep(db,base,start);
  setPriority(db,id,'high');
  setPriority(db,'ashby:c','low');
  db.close();
  db=new Store(file);
  assert.deepEqual(await sweep(db,base,start+2*minute),['manual']);
  assert.equal(db.get('ashby:c').due,start+30*minute);
  setPriority(db,id,'auto');
  assert.equal(scheduleFor(db,base)(db.registry().find(r=>r.id===id)).minutes,7);
  db.failure(id,'Manual',start+3*minute,{message:'429',retryAfter:45*minute},7*minute);
  setPriority(db,id,'high');
  assert.deepEqual(await sweep(db,base,start+6*minute,{force:true}),['b','a','c']);
  assert.equal(db.get(id).due,start+48*minute);
  assert.throws(()=>setPriority(db,id,'urgent'));
  assert.throws(()=>setPriority(db,'ashby:absent','high'));
});
test('discovery refreshes public directories daily and never bypasses board cooldowns',async t=>{
  const db=setup(t);
  const settings={...base,boards:{},discovery:{...base.discovery,virginia:[]}};
  const id=db.register({kind:'ashby',slug:'company',company:'Company'},'discovery',30);
  db.failure(id,'Company',start,{message:'429',retryAfter:2*86400000},30*minute);
  const hits=[];
  const get=async url=>{
    hits.push(url);
    if(url===urls.simplify || url===urls.alumni) return [{company_name:'Company',title:'Intern',
      url:'https://jobs.ashbyhq.com/company/1',active:false}];
    if(url===urls.speedy) return '| Company | Intern | VA | <a href="https://jobs.ashbyhq.com/company/1">Apply</a> |';
    if(url===urls.startups) return [{name:'Company'}];
    if(url===urls.directory) return 'ats,slug,company_name,open_jobs,top_department,board_url\n'+
      'ashby,company,Company,10,Engineering,https://jobs.ashbyhq.com/company\n';
    throw Error('Unexpected board request');
  };
  for(const offset of [0,minute,86400000-1,86400000])
    await scan(db,settings,{now:start+offset,pace:0,log,get,watch:true});
  assert.equal(hits.filter(u=>u===urls.directory).length,2);
  assert.equal(hits.filter(u=>u===urls.alumni).length,1);
  assert.ok(hits.every(url=>Object.values(urls).includes(url)));
});
test('invalid tiers and conflicting board settings fail validation',()=>{
  validate(base);
  assert.throws(()=>validate({...base,priorityMinutes:0}));
  assert.throws(()=>validate({...base,priorityBoards:['ashby:a']}));
  assert.throws(()=>validate({...base,priorityBoards:['ashby:bad/slug']}));
  assert.throws(()=>validate({...base,priorityBoards:['company']}));
});
