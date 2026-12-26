import {match} from './match.js';
import {boardId,boardFromURL,safeURL} from './identity.js';
import {normalize} from './normalize.js';
import {array} from './providers/pages.js';
import {harvest} from './providers/index.js';

export {boardId,boardFromURL,jobKey,safeURL} from './identity.js';
export {boardURL,harvest} from './providers/index.js';
export const feedURL='https://raw.githubusercontent.com/SimplifyJobs/Summer2027-Internships/dev/.github/scripts/listings.json';

export function ingestFeed(rows) {
  if(!array(rows).some(j=>typeof j?.active==='boolean' && j.company_name && j.url))
    throw Error('Simplify response is empty or its format changed');
  const jobs=new Map(), discovered=new Map();
  for(const row of rows) {
    if(!row?.title || !row.company_name || !safeURL(row.url) || row.is_visible===false) continue;
    const board=boardFromURL(row.url,row.company_name);
    if(board) {
      const key=boardId(board);
      const current=discovered.get(key)||{...board,score:0};
      current.score+=row.active?10:1;
      discovered.set(key,current);
    }
    if(row.active!==true) continue;
    const job=normalize({kind:'simplify',company:row.company_name},{
      title:row.title,externalId:row.id,url:row.url,locations:row.locations,type:'Intern',
      terms:row.terms,degrees:row.degrees,posted:row.date_posted*1000,dateLabel:'Feed date'
    });
    jobs.set(job.id,job);
  }
  return {jobs:[...jobs.values()],boards:[...discovered.values()].sort((a,b)=>b.score-a.score)};
}

export async function firecrawl(query, config, apiKey, request) {
  const result=await request('https://api.firecrawl.dev/v2/search',{
    method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},
    body:JSON.stringify({query,limit:config.firecrawl.resultsPerQuery,includeDomains:[
      'job-boards.greenhouse.io','boards.greenhouse.io','jobs.lever.co','jobs.ashbyhq.com',
      'myworkdayjobs.com','myworkdaysite.com','oraclecloud.com','icims.com','jobs.smartrecruiters.com','careers.smartrecruiters.com']})
  });
  if(!result.success) throw Error('Firecrawl search failed');
  return array(result.data?.web).map(row=>boardFromURL(row.url)).filter(Boolean);
}

// Compatibility for the Phase 1 preview API. Production ingestion always calls
// harvest/ingestFeed and stores the unfiltered catalog before matching.
export const simplify=ingestFeed;
export async function pullBoard(b,profile,get,details=new Map(),now=Date.now()) {
  const data=await harvest(b,get,{previous:details instanceof Map?details:new Map(),now});
  return {...data,details:new Map(data.jobs.map(j=>[j.id,j])),jobs:data.jobs.flatMap(j=>{
    const fit=match(j,profile,now);
    return fit?[{...j,...fit}]:[];
  })};
}
