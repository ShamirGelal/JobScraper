import {decode,normalize,plain,strings} from '../normalize.js';
import {pages,searches} from './pages.js';
export const endpoint=b=>'https://'+b.slug+'/jobs/search';
const attr=(html,key)=>html.match(new RegExp('\\b'+key+'\\s*=\\s*["\\x27]([^"\\x27]*)["\\x27]','i'))?.[1];

export function parsePage(b,html,page) {
  if(typeof html!=='string') throw Error('Expected iCIMS HTML');
  const found=new Map();
  const links=[...html.matchAll(/<a\b([^>]+)>([\s\S]*?)<\/a>/gi)];
  let more=false;
  for(const [,attrs,body] of links) {
    let url;
    try {url=new URL(decode(attr(attrs,'href')),endpoint(b));} catch {continue;}
    if(url.hostname!==b.slug || url.protocol!=='https:') continue;
    if(url.pathname.endsWith('/search') && Number(url.searchParams.get('pr'))===page+1) more=true;
    const id=url.pathname.match(/^\/jobs\/(\d+)\/(?:[^/]+\/)?job\/?$/i)?.[1];
    if(!id || found.has(id)) continue;
    const title=plain(body).replace(/^(?:Job )?Title\s*:?\s*/i,'')||attr(attrs,'title');
    if(!title) continue;
    found.set(id,{id,title,url:url.origin+url.pathname});
  }
  const label=plain(html);
  const count=label.match(/\bpage\s+(\d+)\s+of\s+([\d,]+)/i);
  if(count) more=Number(count[1])<Number(count[2].replaceAll(',',''));
  if(!found.size && !/no (?:matching )?(?:jobs|positions|results|openings|opportunities)|0 (?:jobs|results)|did not match any/i.test(label)) {
    throw Error('Unrecognized iCIMS results page');
  }
  return {rows:[...found.values()],more};
}
export async function fetchJobs(b,get) {
  return searches(async term=>{
    const result=await pages(async (_,page)=>{
      const html=await get(endpoint(b)+'?ss=1&searchKeyword='+term+'&in_iframe=1&pr='+page,{format:'text'});
      return parsePage(b,html,page);
    },{size:20,identity:j=>j.id});
    return result.map(j=>normalize(b,{externalId:j.id,title:j.title,url:j.url}));
  });
}

export async function fetchDetails(b,j,get) {
  const html=await get(j.url+'?in_iframe=1',{format:'text'});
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
  const blocks=[...html.matchAll(/<(?:div|section)\b[^>]*class=["'][^"']*iCIMS_Job(?:Content|Description|Section)[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|section)>/gi)];
  return {description:blocks.map(m=>plain(m[1])).join('\n')};
}
