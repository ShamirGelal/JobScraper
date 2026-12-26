// Exercise the production scanner and delivery queue in an isolated database.
// Neither mode reads the local watch database, sends desktop alerts or uses keys.
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {safeURL} from '../src/identity.js';
import {scan,deliver,validate} from '../src/scan.js';
import {nextDelay} from '../src/schedule.js';
import {Store} from '../src/store.js';

const minute=60000;
const silent=()=>{};
const options={directOnly:true,apiKey:null,log:silent};

function settings(boards,priorityBoards,lowPriorityBoards=[]) {
  const config={boards,priorityBoards,lowPriorityBoards,
    graduation:'2029-05',preferredTerm:'Summer 2027',classYear:1,
    extraTitlePhrases:[],ignoreTitlePhrases:[],blockedBoards:[],
    priorityMinutes:2,boardMinutes:10,discoveredMinutes:30,detailBudget:2,
    feedMinutes:30,autoBoardLimit:0,firecrawlBoardLimit:0,firecrawl:{enabled:false}};
  validate(config);
  return config;
}

// A throwing notification callback is caught by deliver() for retry. Make all
// assertions after delivery so a rejected payload cannot be counted as success.
async function receive(store) {
  const alerts=[];
  const result=await deliver(store,job=>alerts.push(job),silent);
  assert.equal(result.remaining,0);
  for(const job of alerts) assert.ok(job.title && job.company && safeURL(job.applicationUrl));
  return alerts;
}

function fixture(slug,time) {
  const descriptionPlain='Work with a mentor to develop and validate new features. '+
    'Students pursuing a bachelor degree in engineering or computer science are welcome. '+
    'This position is based in our Virginia office. Weekly design reviews and a final presentation are required.';
  const job=(id,title)=>({title,descriptionPlain,location:'Arlington, VA',
    jobUrl:'https://jobs.ashbyhq.com/'+slug+'/'+slug+'-'+id});
  const jobs=[job('a','Software Engineering Intern'),job('b','Hardware Intern'),
    job('c','Marketing Intern'),...Array.from({length:12},(_,i)=>job(i,'Software Engineer'))];
  if(Number(slug.slice(1))<19 && time>=2 && (time<8 || time>=12)) {
    const opening=job('opening',time<6?'Software Intern':'Embedded Software Intern');
    opening.publishedAt=new Date(epoch+(time<12?0:10)*minute+1).toISOString();
    // The same native ID appears twice, once with tracking parameters.
    jobs.push(opening,{...opening,jobUrl:opening.jobUrl+'?utm_source=referral'});
  }
  return {jobs};
}

const epoch=Date.UTC(2026,11,25);
async function benchmark(store) {
  const slugs=Array.from({length:1000},(_,i)=>'b'+i);
  const ids=slugs.map(s=>'ashby:'+s);
  const config=settings({ashby:Object.fromEntries(slugs.map(s=>[s,'Employer '+s]))},
    ids.slice(0,20),ids.slice(200));
  const started=performance.now(), batches=[], timeline=[], detection=[];
  const received=new Set();
  let checks=0, failures=0, maxScanToSinkMs=0, firstSweepMs;
  for(let time=0;time<=30;time+=2) {
    const now=epoch+time*minute, hits=[], alerts=[];
    const expected=slugs.filter((_,i)=>time%(i<20?2:i<200?10:30)===0 &&
      !(i===19 && (time===6 || time===8)));
    const get=async url=>{
      const slug=new URL(url).pathname.split('/').at(-1);
      hits.push(slug);
      if(slug==='b19' && time===4) throw Object.assign(Error('Rate limit'),{status:429,retryAfter:6*minute});
      return fixture(slug,time);
    };
    // Drain bounded batches at one simulated timestamp. Keep a finite upper
    // bound and compare actual requests to the exact expected set for each tick.
    for(let batch=0;batch<=expected.length;batch++) {
      const start=performance.now();
      const result=await scan(store,config,{...options,now,pace:0,get});
      assert.ok(result.checked>0 && result.checked<=60,'Expected a bounded batch of due boards');
      checks+=result.checked;
      failures+=result.failed;
      const sent=await receive(store);
      const elapsed=performance.now()-start;
      batches.push(elapsed);
      if(sent.length) maxScanToSinkMs=Math.max(maxScanToSinkMs,elapsed);
      alerts.push(...sent);
      if(nextDelay(store,now)>0) break;
    }
    assert.deepEqual(hits.sort(),expected.sort(),'Unexpected board requests at minute '+time);
    if(!time) {
      firstSweepMs=Math.round(performance.now()-started);
      assert.equal(store.catalog().length,3000);
    }
    const opening=time===2 || time===12;
    assert.deepEqual(alerts.map(j=>j.id).sort(),opening?ids.slice(0,19).map(id=>id+'-opening').sort():[]);
    for(const job of alerts) {
      const key=JSON.stringify([job.id,job.seen]);
      assert.ok(!received.has(key),'Repeated delivery '+key);
      received.add(key);
      assert.equal(job.seen,now);
      detection.push(job.seen-Date.parse(job.postedAt));
      assert.equal(detection.at(-1),2*minute-1);
    }
    const change=store.catalog({closed:true}).find(j=>j.id==='ashby:b0-opening')?.change;
    if(time===4) assert.equal(change,'seen');
    timeline.push({minute:time,checked:hits.length,alerts:alerts.length,change});
  }
  assert.equal(failures,1);
  const activeStudentRoles=store.catalog().length;
  assert.equal(activeStudentRoles,3019);
  assert.equal(received.size,38);
  assert.ok(maxScanToSinkMs<30000,'Simulated alert took 30 seconds or more to reach the test sink');
  for(const id of ids.slice(0,19)) {
    const history=store.events({id:id+'-opening'}).reverse();
    assert.deepEqual(history.map(e=>[e.type,(e.at-epoch)/minute]),
      [['new',2],['modified',6],['closed',10],['reopened',12]]);
    assert.ok(history[1].changed.includes('title'));
  }
  batches.sort((a,b)=>a-b);
  return {mode:'simulated',boards:slugs.length,checks,rateLimits:failures,activeStudentRoles,
    alerts:received.size,duplicateAlerts:0,maxSimulatedDetectionMs:Math.max(...detection),
    maxScanToSinkMs:Math.ceil(maxScanToSinkMs),batches:batches.length,firstSweepMs,
    p95BatchMs:Math.ceil(batches[Math.ceil(0.95*batches.length)-1]),
    elapsedMs:Math.round(performance.now()-started),timeline};
}

async function live(store) {
  const boards={
    ashby:{shield:'Shield AI',skydio:'Skydio',snowflake:'Snowflake',ramp:'Ramp'},
    greenhouse:{appian:'Appian',andurilindustries:'Anduril',astranis:'Astranis',verkada:'Verkada'}
  };
  const ids=Object.entries(boards).flatMap(([kind,rows])=>Object.keys(rows).map(s=>kind+':'+s));
  const config=settings(boards,ids);
  const polls=[], baseline=new Set(), delivered=new Set();
  let healthy=[], recurring=0;
  for(let round=0;round<2;round++) {
    // Wait for the regular due time. No forced requests or synthetic live clock.
    if(round) {
      const due=Math.max(...store.status().filter(r=>r.good && !r.failures).map(r=>r.due));
      await sleep(Math.max(0,due-Date.now()+50));
    }
    const start=Date.now();
    const result=await scan(store,config,options);
    const alerts=await receive(store);
    const ok=store.registry().filter(r=>r.good>=start && r.good===r.checked && !r.failures).map(r=>r.id);
    healthy=round?healthy.filter(id=>ok.includes(id)):ok;
    const jobs=store.catalog().filter(j=>healthy.includes(j.providerBoard) && !j.missing && !j.stale);
    const described=jobs.filter(j=>j.description && safeURL(j.applicationUrl)).length;
    const sample={start,elapsedMs:Date.now()-start,checked:result.checked,failed:result.failed,
      healthy:ok.length,studentRoles:jobs.length,described,alerts:alerts.length};
    polls.push(sample);
    console.error('Poll '+(round+1)+' '+JSON.stringify(sample));
    assert.ok(healthy.length>=3,'Need at least three employers with successful snapshots in every poll');
    assert.ok(described>0,'No student posting with a description and HTTPS link on healthy boards');
    if(!round) {
      assert.equal(alerts.length,0,'Cold start sent alerts');
      for(const job of jobs) baseline.add(job.id);
    } else {
      recurring=jobs.filter(j=>baseline.has(j.id)).length;
      assert.ok(recurring>0,'No repeated postings on consecutive successful polls');
      for(const job of alerts) {
        assert.ok(!baseline.has(job.id) && !delivered.has(job.id),'Repeated alert '+job.id);
        delivered.add(job.id);
      }
    }
  }
  assert.equal((await receive(store)).length,0);
  return {mode:'live',polls,healthyBoth:healthy.length,recurring,duplicateAlerts:0,
    intervalMs:polls[1].start-polls[0].start};
}

const args=process.argv.slice(2);
if(args.length && !(args.length===1 && args[0]==='--live')) throw Error('Expected no arguments or --live');
const store=new Store(':memory:');
try {
  const report=await (args.length?live:benchmark)(store);
  console.log(JSON.stringify({...report,peakRssMiB:Math.ceil(process.resourceUsage().maxRSS/1024)}));
} finally {store.close();}
