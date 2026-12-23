import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.js';
import {evaluate,round,week,duration,interval,segments,latency,accuracy,cohortConfig} from '../scripts/evaluation.js';
import {configured} from '../scripts/validate.js';
import {boardId} from '../src/identity.js';
import config from '../config.json' with {type:'json'};
import labels from './reviewed.json' with {type:'json'};

test('eligibility benchmark includes accepted and rejected examples without network access',()=>{
  const counts=accuracy(labels,config);
  assert.equal(counts.tp+counts.tn+counts.fp+counts.fn,labels.length);
  assert.ok(counts.precision>0.8);
  assert.ok(counts.recall>0.8);
});
test('no detection estimate from date-only, updated, future or feed timestamps',()=>{
  const job={provider:'greenhouse',precisePublication:true,postedAt:'2026-01-02T12:10:05Z'};
  const now=Date.parse(job.postedAt)+1234;
  assert.equal(latency(job,now),1234);
  assert.equal(latency(job,now-1500),null);
  assert.equal(latency({...job,provider:'simplify'},now),null);
  assert.equal(latency({...job,precisePublication:false},now),null);
});
test('coverage requires 50 unique employers, rejects repeated or unverified IDs',()=>{
  const ids=configured(config).map(boardId);
  assert.throws(()=>cohortConfig(config,ids.slice(0,49)));
  assert.throws(()=>cohortConfig(config,[...ids,ids[0]]));
  assert.equal(configured(cohortConfig(config,ids)).length,ids.length);
});
test('each monitoring round uses the real database, detects once and acknowledges without a desktop',async t=>{
  const db=new Store(':memory:'); t.after(()=>db.close());
  const seen={jobs:new Set(),healthy:new Set(),alerts:new Set()};
  const settings={...config,boards:{greenhouse:{acme:'Acme'}},autoBoardLimit:0};
  const jobs=[];
  const get=async url=>{
    assert.ok(url.includes('greenhouse.io'));
    return {jobs};
  };
  assert.equal((await round(db,settings,seen,get)).covered,1);
  jobs.push({id:101,title:'Software Intern',absolute_url:'https://example.com/job/1',location:{name:'Tysons, VA'},
    first_published:new Date(Date.now()-1000).toISOString(),content:'Details'});
  const m=await round(db,settings,seen,get);
  assert.equal(m.accepted,1);
  assert.equal(m.discovered,1);
  assert.equal(m.latencies.length,1);
  assert.equal((await round(db,settings,seen,get)).newMatches,0);
  assert.ok(!JSON.stringify(m).includes('Tysons'));
});
test('a real report must span seven days with all segments, enough employers and no long interruption',()=>{
  const parts=Array.from({length:segments},(_,i)=>({segment:i+1,revision:'test',run:'test',employers:55,
    rounds:Array.from({length:duration/interval+1},(_,n)=>{
      const start=10000+i*duration+n*interval;
      return {start,end:start+2000,checked:55,failed:0,active:12,described:10,discovered:0,covered:55,
        latencies:[],accepted:0,duplicates:0,newMatches:0};
    })}));
  assert.equal(evaluate([]).complete,false);
  const full=evaluate(parts);
  assert.equal(full.complete,true);
  assert.ok(full.spanMs>=week);
  assert.equal(full.duplicateRate,null);
  assert.equal(full.medianPublicationToDetectionMs,null);
  assert.equal(evaluate(parts.slice(1)).complete,false);
  parts[1].rounds.slice(5,10).forEach(r=>r.covered=49);
  assert.equal(evaluate(parts).complete,false);
});
