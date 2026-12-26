import {readFileSync,appendFileSync} from 'node:fs';
import {request,transport} from '../src/http.js';
import {ingestFeed,feedURL,boardFromURL} from '../src/sources.js';
import {customJobs,publicDetails} from '../src/providers/custom.js';

const config=JSON.parse(readFileSync('config.json','utf8'));
const {jobs}=ingestFeed(await request(feedURL));
const stats={};
for(const j of jobs) {
  const board=boardFromURL(j.url);
  if(!board) continue;
  const group=stats[board.kind]??={companies:new Set(),links:0};
  group.companies.add(j.company.toLowerCase());
  group.links++;
}
const custom=new Map();
for(const j of customJobs(jobs,config.customHosts)) {
  const host=new URL(j.url).hostname;
  const previous=custom.get(host);
  if(!previous || j.posted>previous.posted) custom.set(host,j);
}
let described=0;
const errors={};
const queue=Array.from(custom);
const get=transport({timeout:12000});
async function worker() {
 while(queue.length) {
  const [host,job]=queue.shift();
  try {
    // The validation never uses a key, submitted application, or paid scrape.
    const info=await publicDetails(job,get);
    if(info.description?.length<150) throw Error('Short description');
    console.log('CUSTOM',host,info.descriptionSource||'Employer JSON-LD',info.description.length);
    described++;
  } catch(e) {
    const key=e.status?'HTTP '+e.status:e.cause?.code||e.message;
    console.log('CUSTOM',host,key.slice(0,100));
    errors[key]=(errors[key]||0)+1;
  }
 }
}
await Promise.all(Array.from({length:3},worker));
const result={feedOnly:Object.fromEntries(Object.entries(stats).map(([k,v])=>[k,{companies:v.companies.size,links:v.links}])),
  custom:{attempts:custom.size,described,errors}};
console.log('RECOVERY '+JSON.stringify(result));
if(process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,
  '### Feed fallback\n\nThese are normalized public feed links. They do not count toward direct ATS validation.\n\n    '+
  JSON.stringify(result,null,2).replaceAll('\n','\n    ')+'\n');
if(!result.feedOnly.workday?.links || !result.feedOnly.icims?.links || !described) process.exitCode=1;
