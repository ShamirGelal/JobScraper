import {plain,strings,timestamp} from '../normalize.js';
import {safeURL,boardFromURL} from '../identity.js';

export function structuredPosting(html) {
  let partial=null;
  for(const [,script] of html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try {data=JSON.parse(script.trim().replace(/;$/,''));} catch {continue;}
    for(const job of [data].flat().flatMap(d=>d?.['@graph']||[d])) {
      if(![job?.['@type']].flat().some(t=>/^(?:https?:\/\/schema\.org\/)?JobPosting$/i.test(t))) continue;
      const locations=strings([job.jobLocation||[]].flat().map(l=>{
        const a=l?.address||{};
        if(typeof a==='string') return a;
        return strings([a.addressLocality,a.addressRegion,a.addressCountry?.name||a.addressCountry]).join(', ');
      }));
      const salary=job.baseSalary?.value;
      const entry={title:job.title,locations,description:typeof job.description==='string'?plain(job.description):'',
        posted:job.datePosted,type:strings([job.employmentType||[]].flat()).join(' '),
        remote:[job.jobLocationType].flat().includes('TELECOMMUTE')?true:null,
        salaryMin:salary?.minValue,salaryMax:salary?.maxValue,salaryUnit:salary?.unitText,currency:job.baseSalary?.currency};
      if(entry.description) return entry;
      partial??=entry;
    }
  }
  return partial;
}

// Match complete sections even with nested divs. Ignore scripts, comments,
// incomplete containers and child sections already included by their parent.
export function* sections(html,tags) {
  const body=html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'');
  let until=0;
  for(const match of body.matchAll(tags)) {
    if(match.index<until) continue;
    const token=new RegExp('<(/?)'+match[1]+'\\b[^>]*>','gi');
    const start=token.lastIndex=match.index+match[0].length;
    let depth=1,tag;
    while((tag=token.exec(body))) {
      depth+=tag[1]?-1:1;
      if(depth) continue;
      until=token.lastIndex;
      yield plain(body.slice(start,tag.index));
      break;
    }
  }
}

// Marketing blurbs in meta tags and generic page text are not posting bodies.
export function postingDetails(html) {
  const structured=structuredPosting(html);
  if(structured?.description?.length>=150) return structured;
  const tags=/<(div|section|article|span)\b[^>]*(?:itemprop=["']description["']|(?:id|class)=["'][^"']*\b(?:job[-_]?description|job-details__description|job-description-body|jobdescriptioncontent|job-details-content|job-detail-description)\b[^"']*["'])[^>]*>/gi;
  for(const description of sections(html,tags)) {
    if(description.length>=150) return {...structured,description,descriptionSource:'Employer HTML'};
  }
  return structured?.description?structured:null;
}

// Only employer domains explicitly named in local configuration are eligible.
// A feed link alone never authorizes an arbitrary network request.
export function customJobs(jobs,hosts) {
  const allowed=new Set(hosts);
  return jobs.filter(j=>{
    const u=safeURL(j.url);
    return u && allowed.has(u.hostname) && !boardFromURL(u.href) && u.pathname.length>1;
  });
}

export async function publicDetails(job,get,{apiKey,useFirecrawl=false}={}) {
  const html=await get(job.url,{format:'text',redirects:3});
  let details=postingDetails(html);
  if(!details?.description && useFirecrawl && apiKey) {
    const response=await get('https://api.firecrawl.dev/v2/scrape',{
      method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},
      body:JSON.stringify({url:job.url,formats:['html'],onlyMainContent:false})
    });
    if(response.success && response.data?.html) details=postingDetails(response.data.html);
  }
  if(!details?.description) throw Error('No structured posting description');
  return details;
}

function apply(job,info,at) {
  const posted=timestamp(info.posted);
  job.description=info.description;
  job.detailsAt=at;
  job.descriptionSource=info.descriptionSource||'Employer JSON-LD';
  if(posted) {
    job.postedAt=job.posted=posted;
    job.dateLabel='Employer posting date';
  }
  if(info.locations?.length) job.locations=info.locations;
  if(info.type) job.type=job.employmentType=info.type;
  for(const key of ['salaryMin','salaryMax']) if(Number.isFinite(info[key])) job[key]=info[key];
  for(const key of ['salaryUnit','currency','remote']) if(info[key]!=null) job[key]=info[key];
}

export async function enrichFeed(data,config,get,previous,now,apiKey) {
  const targets=customJobs(data.jobs,config.customHosts||[]);
  const budget=config.customDetailBudget??0;
  let paid=config.firecrawl.enabled?(config.firecrawl.customDetailBudget??0):0;
  const due=[];
  for(const j of targets) {
    const old=previous.get(j.id);
    if(old?.description) {
      apply(j,{...old,posted:old.postedAt},old.detailsAt);
      if(now-old.detailsAt<86400000) continue;
    }
    j.attemptedAt=old?.attemptedAt||0;
    j.retryAt=old?.retryAt||0;
    if(j.retryAt<=now) due.push(j);
  }
  due.sort((a,b)=>a.attemptedAt-b.attemptedAt||(Date.parse(b.posted)||0)-(Date.parse(a.posted)||0));
  for(const j of due.slice(0,budget)) {
    j.attemptedAt=now;
    const useFirecrawl=paid>0;
    if(useFirecrawl) paid--;
    try {
      const details=await publicDetails(j,get,{apiKey,useFirecrawl});
      apply(j,details,now);
    } catch(error) {
      j.retryAt=now+Math.max(error.retryAfter||0,86400000);
    }
  }
  data.customChecked=Math.min(due.length,budget);
  data.customDescribed=targets.filter(j=>j.description).length;
  data.missingDetails=data.jobs.filter(j=>!j.description).length;
  return data;
}
