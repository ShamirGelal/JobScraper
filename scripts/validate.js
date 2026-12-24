import {readFileSync,writeFileSync,appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {harvest} from '../src/providers/index.js';
import {request} from '../src/http.js';
import {safeURL,boardId} from '../src/identity.js';
import {isStudentRole} from '../src/normalize.js';

export function configured(config) {
  return Object.entries(config.boards).flatMap(([kind,items])=>Object.entries(items)
    .map(([slug,company])=>({kind,slug,company}))).filter(b=>!config.blockedBoards.includes(boardId(b)));
}

// Strict live probe. Require a nonempty, parsed employer board and one real
// posting with a description and application link. Never print the payload.
export async function probe(boards,get=request) {
  const results=[], queue=[...boards];
  async function worker(){
    while(queue.length) {
      const b=queue.shift(), start=Date.now();
      const status={id:boardId(b),provider:b.kind,company:b.company,ok:false};
      try {
        const result=await harvest(b,get,{sample:true,budget:1});
        status.listed=result.listed;
        const j=result.jobs[0];
        if(!j) throw Error('Empty result');
        if(!j.title||!j.externalId||!safeURL(j.applicationUrl)||!j.description?.trim()) throw Error('Missing job fields');
        status.student=isStudentRole(j);
        status.ok=true;
      } catch(e) {
        status.error=(e.status?'HTTP '+e.status:e.cause?.code||e.name==='SyntaxError' && 'Invalid JSON'||e.message).slice(0,110);
      }
      status.ms=Date.now()-start;
      results.push(status);
      console.log(JSON.stringify(status));
    }
  }
  await Promise.all(Array.from({length:5},worker));
  const successes=results.filter(r=>r.ok);
  const employers=new Set(successes.map(r=>r.company.trim().toLowerCase())).size;
  const providers={};
  for(const r of results) providers[r.provider]=(providers[r.provider]||0)+Number(r.ok);
  const studentBoards=new Set(successes.filter(r=>r.student).map(r=>r.company.trim().toLowerCase())).size;
  return {at:new Date().toISOString(),count:results.length,employers,studentBoards,providers,results};
}
export function verifyPlatforms(report,config) {
  const platforms=new Set(configured(config).map(b=>b.kind));
  const missing=[...platforms].filter(name=>!(report.providers[name]>0));
  if(!platforms.size || missing.length || !(report.employers>=50))
    throw Error('Required: 50 verified employers and all configured providers. Missing: '+missing.join(', '));
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const config=JSON.parse(readFileSync('config.json','utf8'));
  if(process.argv.includes('--require-all')) {
    verifyPlatforms(JSON.parse(readFileSync('live-summary.json','utf8')),config);
    console.log('All configured platforms supplied direct postings.');
  } else if(process.argv.includes('--expanded')) {
    const subset=configured(config).filter(b=>b.kind==='icims'&&!b.slug.endsWith('.icims.com') ||
      b.kind==='workday' && (/myworkdaysite\.com/.test(b.slug)||/^(?:avav|cadence|hpe)\./.test(b.slug)));
    const {providers}=await probe(subset);
    console.log('EXPANDED '+JSON.stringify(providers));
    if(!providers.workday||!providers.icims) process.exitCode=1;
  } else {
  const report=await probe(configured(config));
  const {results,...summary}=report;
  console.log('LIVE_SUMMARY '+JSON.stringify(summary));
  writeFileSync('live-summary.json',JSON.stringify(report,null,2));
  if(process.env.GITHUB_OUTPUT) {
    const cohort=results.filter(r=>r.ok && r.listed<=600).map(r=>r.id).sort();
    appendFileSync(process.env.GITHUB_OUTPUT,'cohort='+JSON.stringify(cohort)+'\n');
  }
  if(process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    '## Employer validation\n\n'+summary.employers+' distinct employers passed. Each required a normalized posting, a description and an HTTPS link.\n\n'+
    Object.entries(summary.providers).map(([k,n])=>'- '+k+' — '+n).join('\n')+'\n');
  const unavailable=Object.keys(report.providers).filter(k=>!report.providers[k]);
  if(unavailable.length) console.warn('No live evidence for '+unavailable.join(', '));
  if(process.argv.includes('--cohort')) {
    if(report.employers<50) process.exitCode=1;
  } else verifyPlatforms(report,config);
  }
}
