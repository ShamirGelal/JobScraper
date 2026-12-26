import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Script} from 'node:vm';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Store} from '../src/store.js';
import {scan,deliver} from '../src/scan.js';
import {dashboard,render} from '../src/dashboard.js';
import defaults from '../config.json' with {type:'json'};

const cfg={...defaults,boards:{greenhouse:{acme:'Acme'}},priorityBoards:['greenhouse:acme'],discovery:undefined};

test('revision retry updates saved history and dashboard without a second alert',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'monitor-'));
  const store=new Store(':memory:');
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const job={id:73,title:'Software Intern',location:{name:'Reston, VA'},
    absolute_url:'https://job-boards.greenhouse.io/acme/jobs/73',updated_at:'v1'};
  let jobs=[],content='Write software for satellites.',calls=0;
  const get=async url=>{
    if(url.endsWith('/jobs')) return {jobs};
    calls++;
    if(!content) throw Error('Details temporarily unavailable');
    return {content};
  };
  let now=Date.UTC(2026,11,25);
  const step=()=>scan(store,cfg,{directOnly:true,get,now:now+=120000,log:()=>{},pace:0});
  await step();
  jobs=[job];
  await step();
  const alerts=[];
  const send=j=>alerts.push(j.id);
  await deliver(store,send);
  assert.deepEqual(alerts,['greenhouse:73']);
  await step();
  assert.equal(calls,1);
  job.updated_at='v2';
  content=null;
  await step();
  assert.equal(store.catalog()[0].description,'Write software for satellites.');
  content='Write software for satellites and test firmware.';
  await step();
  assert.equal(calls,3);
  assert.equal(store.catalog()[0].description,content);
  assert.equal((await deliver(store,send)).sent,0);
  const path=join(dir,'matches.html');
  dashboard(store,path,cfg);
  const page=readFileSync(path,'utf8');
  const data=JSON.parse(page.match(/const data=(.*);/)[1]);
  assert.deepEqual(data.events.map(e=>e.type),['modified','new']);
  assert.ok(data.events[0].changed.includes('description'));
  assert.equal(data.jobs[0].lastEvent,'modified');
  assert.ok(!page.includes(content));
  jobs=[];
  await step();
  await step();
  dashboard(store,path,cfg);
  const closed=JSON.parse(readFileSync(path,'utf8').match(/const data=(.*);/)[1]);
  assert.equal(closed.jobs.length,0);
  assert.equal(closed.events[0].type,'closed');
});

test('history cannot inject markup or expose raw descriptions or URLs in the dashboard',()=>{
  const page=render({jobs:[],events:[{company:'</script><script>bad()</script>',
    url:'javascript:bad()',description:'private body',type:'modified',changed:['title']}]});
  assert.ok(!page.includes('<script>bad()'));
  assert.ok(!page.includes('private body'));
  assert.ok(!page.includes('javascript:bad()'));
  new Script(page.split('<script>')[1].split('</script>')[0]);
});
