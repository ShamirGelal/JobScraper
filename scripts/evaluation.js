import {readFileSync,writeFileSync,appendFileSync,readdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {Store} from '../src/store.js';
import {scan,deliver,validate} from '../src/scan.js';
import {boardId,safeURL} from '../src/identity.js';
import {match} from '../src/match.js';

export const interval=300000, duration=4*3600000, segments=42, week=7*86400000;
const ratio=(num,den)=>den?num/den:null;
const percentile=(values,p)=>values.length?values[Math.ceil(values.length*p)-1]:null;
const silent=()=>{};
const config=()=>JSON.parse(readFileSync(new URL('../config.json',import.meta.url),'utf8'));

export function accuracy(rows,profile) {
  const counts={tp:0,fp:0,tn:0,fn:0};
  for(const row of rows) {
    if(typeof row.eligible!=='boolean') throw Error('Missing reference label');
    const selected=!!match(row,profile,Date.parse(row.reviewedAt));
    counts[(selected===row.eligible?'t':'f')+(selected?'p':'n')]++;
  }
  return {...counts,precision:ratio(counts.tp,counts.tp+counts.fp),recall:ratio(counts.tp,counts.tp+counts.fn)};
}

// Timestamp precision matters. Never substitute the scan date, a relative date,
// a feed timestamp, or Ashby's "last published" date for first publication.
export function latency(job,detected) {
  if(!['greenhouse','smartrecruiters','oracle'].includes(job.provider)||!job.precisePublication) return null;
  const at=Date.parse(job.postedAt);
  return Number.isFinite(at)&&at<=detected?detected-at:null;
}

export function cohortConfig(base,ids) {
  if(!Array.isArray(ids)||!ids.length) throw Error('Missing validated board IDs');
  const eligible=new Set(ids), boards={}, companies=new Set();
  for(const [kind,items] of Object.entries(base.boards)) {
    for(const [slug,name] of Object.entries(items)) {
      const id=boardId({kind,slug});
      if(!eligible.has(id)||base.blockedBoards.includes(id)) continue;
      (boards[kind]??={})[slug]=name;
      companies.add(name.toLowerCase());
    }
  }
  if(companies.size<50||companies.size!==ids.length) throw Error('Expected at least 50 distinct verified employers');
  return {...base,boards,autoBoardLimit:0,firecrawl:{enabled:false},profiles:{}};
}

// Use the production scan, registry, SQLite reconciliation, matcher, queue and
// acknowledgement path. The CI sink checks alert payloads without sending them.
export async function round(db,settings,seen,get) {
  const start=Date.now();
  const result=await scan(db,settings,{get,force:true,directOnly:true,pace:50,log:silent});
  const jobs=db.catalog();
  const metrics={start,checked:result.checked,failed:result.failed,covered:0,active:0,described:0,
    discovered:0,newMatches:0,duplicates:0,accepted:0,latencies:[],byProvider:{}};
  const rows=db.registry();
  for(const r of rows) {
    const ok=r.checked>=start && r.good===r.checked && !r.failures;
    metrics.covered+=Number(ok);
    metrics.byProvider[r.kind]=(metrics.byProvider[r.kind]||0)+Number(ok);
  }
  for(const j of jobs) {
    if(j.missing||j.stale) continue;
    metrics.active++;
    if(j.description) metrics.described++;
    if(seen.baseline && !seen.jobs.has(j.id) && seen.healthy.has(j.providerBoard)) {
      metrics.discovered++;
      const lag=latency(j,j.seen);
      if(lag!=null) metrics.latencies.push(lag);
    }
    seen.jobs.add(j.id);
  }
  for(const r of rows) if(r.good!=null) seen.healthy.add(r.id);
  seen.baseline=true;
  metrics.newMatches=db.listings().filter(j=>j.pending&&!j.missing).length;
  const outcome=await deliver(db,j=>{
    if(!safeURL(j.applicationUrl)||!j.company||!j.title) throw Error('Invalid alert payload');
    const event=JSON.stringify([j.id,j.seen]);
    if(seen.alerts.has(event)) metrics.duplicates++;
    seen.alerts.add(event);
  },silent);
  metrics.accepted=outcome.sent;
  metrics.end=Date.now();
  return metrics;
}

export async function monitor(segment,settings) {
  if(!Number.isInteger(segment)||segment<1||segment>segments) throw Error('Bad segment number');
  validate(settings);
  const db=new Store(':memory:');
  const seen={jobs:new Set(),alerts:new Set(),healthy:new Set()};
  const report={segment,revision:process.env.GITHUB_SHA,run:process.env.GITHUB_RUN_ID,
    employers:Object.values(settings.boards).reduce((n,b)=>n+Object.keys(b).length,0),rounds:[]};
  const start=Date.now();
  try {
    for(let i=0;i<=duration/interval;i++) {
      const due=start+i*interval;
      if(i && Date.now()>due+interval && i<duration/interval) continue;
      if(due>Date.now()) await sleep(due-Date.now());
      const sample=await round(db,settings,seen);
      report.rounds.push(sample);
      writeFileSync('segment-'+segment+'.json',JSON.stringify(report));
      const {latencies,...summary}=sample;
      console.log('SAMPLE '+JSON.stringify({...summary,publicationTimes:latencies.length}));
      if(i===0 && process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,
        'Initial sweep reached '+sample.covered+' companies and enumerated '+sample.active+' student postings.\n');
    }
  } finally {db.close();}
}

export function evaluate(reports) {
  const rounds=reports.flatMap(r=>r.rounds).sort((a,b)=>a.start-b.start);
  const covered=rounds.filter(r=>r.covered>=50);
  const start=covered[0]?.start, end=covered.at(-1)?.end;
  const spanMs=covered.length?end-start:0;
  const gaps=covered.slice(1).map((r,i)=>r.start-covered[i].start);
  const maxGapMs=Math.max(0,...gaps);
  const latencies=rounds.flatMap(r=>r.latencies).sort((a,b)=>a-b);
  const sum=k=>rounds.reduce((n,r)=>n+r[k],0);
  const same=field=>new Set(reports.map(r=>r[field])).size===1;
  const allSegments=reports.length===segments && same('revision')&&same('run')&&same('employers') &&
    Array.from({length:segments},(_,i)=>i+1).every(i=>reports.some(r=>r.segment===i && r.rounds.length>1 &&
      r.rounds.at(-1).end-r.rounds[0].start>=duration));
  return {complete:allSegments && spanMs>=week && maxGapMs<=3*interval && covered.length>=week/interval*0.98,
    segments:reports.length,employers:reports[0]?.employers??0,rounds:rounds.length,roundsWith50:covered.length,
    start:start?new Date(start).toISOString():null,end:end?new Date(end).toISOString():null,spanMs,maxGapMs,
    boardChecks:sum('checked'),boardFailures:sum('failed'),healthyBoardFraction:ratio(sum('covered'),rounds.length*reports[0]?.employers),
    describedFraction:ratio(sum('described'),sum('active')),newStudentPostings:sum('discovered'),latencySamples:latencies.length,
    medianPublicationToDetectionMs:percentile(latencies,0.5),p95PublicationToDetectionMs:percentile(latencies,0.95),
    alertsQueued:sum('newMatches'),acceptedByTestSink:sum('accepted'),testSinkSuccessRate:ratio(sum('accepted'),sum('newMatches')),
    duplicateRate:ratio(sum('duplicates'),sum('accepted')),windowsDeliveryRate:null,
    standardPublicRunnerMonthlyComputeUSD:0};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if(process.argv[2]==='report') {
    const files=readdirSync('.').filter(n=>/^segment-\d+\.json$/.test(n));
    const summary=evaluate(files.map(f=>JSON.parse(readFileSync(f,'utf8'))));
    summary.reviewedBenchmark=accuracy(JSON.parse(readFileSync('test/reviewed.json','utf8')),config());
    const json=JSON.stringify(summary,null,2);
    writeFileSync('soak-report.json',json);
    console.log('SOAK_SUMMARY '+JSON.stringify(summary));
    if(process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      '## Seven-day evaluation\n\n    '+json.replaceAll('\n','\n    ')+'\n\nThe Linux test sink does not send Windows notifications. Null means no measurement. Each segment begins with a quiet baseline.\n');
    if(!summary.complete) process.exitCode=1;
  } else {
    const settings=cohortConfig(config(),JSON.parse(process.env.COHORT||'[]'));
    if(process.argv[2]==='smoke') {
      const db=new Store(':memory:');
      try {
        const sample=await round(db,settings,{jobs:new Set(),alerts:new Set(),healthy:new Set()});
        console.log('BASELINE '+JSON.stringify(sample));
        if(sample.covered<50 || sample.described===0 || sample.newMatches) process.exitCode=1;
      } finally {db.close();}
    } else await monitor(Number(process.argv[2]),settings);
  }
}
