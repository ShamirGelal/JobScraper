import {plain,strings,timestamp} from '../normalize.js';
import {safeURL,boardFromURL} from '../identity.js';

export function structuredPosting(html) {
  for(const [,script] of html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try {data=JSON.parse(script);} catch {continue;}
    const job=[data].flat().flatMap(d=>d?.['@graph']||[d]).find(d=>[d?.['@type']].flat().includes('JobPosting'));
    if(!job) continue;
    const locations=[job.jobLocation||[]].flat().map(l=>{
      const a=l.address||{};
      return strings([a.addressLocality,a.addressRegion,a.addressCountry?.name||a.addressCountry]).join(', ');
    });
    const salary=job.baseSalary?.value;
    return {title:job.title,locations,description:plain(job.description),posted:job.datePosted,
      type:[job.employmentType||[]].flat().join(' '),remote:job.jobLocationType==='TELECOMMUTE'?true:null,
      salaryMin:salary?.minValue,salaryMax:salary?.maxValue,salaryUnit:salary?.unitText,currency:job.baseSalary?.currency};
  }
  return null;
}

// Only extract a complete job description element. Marketing blurbs in meta
// tags and generic page text are not a substitute for a posting body.
export function postingDetails(html) {
  const structured=structuredPosting(html);
  if(structured?.description) return structured;
  const body=html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'');
  const tags=/<(div|section|article|span)\b[^>]*(?:itemprop=["']description["']|(?:id|class)=["'][^"']*\b(?:job[-_]?description|job-details__description|job-description-body|jobdescriptioncontent|job-details-content|job-detail-description)\b[^"']*["'])[^>]*>/gi;
  for(const match of body.matchAll(tags)) {
    const token=new RegExp('<(/?)'+match[1]+'\\b[^>]*>','gi');
    const start=token.lastIndex=match.index+match[0].length;
    let depth=1,tag;
    while((tag=token.exec(body))) {
      depth+=tag[1]?-1:1;
      if(depth) continue;
      const description=plain(body.slice(start,tag.index));
      if(description.length>=150) return {...structured,description,descriptionSource:'Employer HTML'};
      break;
    }
  }
  return null;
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
  for(const key of ['salaryMin','salaryMax','salaryUnit','currency','remote'])
    if(info[key]!=null) job[key]=info[key];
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
  due.sort((a,b)=>a.attemptedAt-b.attemptedAt);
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
