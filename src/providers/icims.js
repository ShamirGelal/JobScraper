import {postingDetails} from './custom.js';
import {brandedICIMS} from '../identity.js';
import {decode,normalize,plain} from '../normalize.js';
import {pages,searches} from './pages.js';
export const endpoint=b=>'https://'+b.slug+(brandedICIMS(b.slug)?'/api/jobs':'/jobs/search');
const attr=(html,key)=>html.match(new RegExp('\\b'+key+'\\s*=\\s*["\\x27]([^"\\x27]*)["\\x27]','i'))?.[1];

export function parsePage(b,html,page) {
  if(typeof html!=='string') throw Error('Expected iCIMS HTML');
  const found=new Map();
  const links=[...html.matchAll(/<a\b([^>]+)>([\s\S]*?)<\/a>/gi)];
  let more=false;
  for(const [,attrs,body] of links) {
    let url;
    try {url=new URL(decode(attr(attrs,'href')),endpoint(b));} catch {continue;}
    if(url.origin!=='https://'+b.slug || url.username || url.password) continue;
    if(url.pathname.endsWith('/search') && Number(url.searchParams.get('pr'))===page+1) more=true;
    const id=url.pathname.match(/^\/jobs\/(\d+)\/(?:[^/]+\/)?job\/?$/i)?.[1];
    if(!id || found.has(id)) continue;
    const title=plain(body).replace(/^(?:Job )?Title\s*:?\s*/i,'')||attr(attrs,'title');
    if(!title) continue;
    found.set(id,{id,title,url:url.origin+url.pathname});
  }
  const label=plain(html);
  const count=label.match(/\bpage\s+(\d+)\s+of\s+([\d,]+)/i);
  if(count) {
    const current=Number(count[1]), last=Number(count[2].replaceAll(',',''));
    if(current!==page+1 || last<current) throw Error('Inconsistent iCIMS page number');
    more=current<last;
  }
  if(!found.size && !/no (?:matching )?(?:jobs|positions|results|openings|opportunities)|0 (?:jobs|results)|did not match any/i.test(label)) {
    throw Error('Unrecognized iCIMS results page');
  }
  return {rows:[...found.values()],more};
}
async function hostedJobs(b,get) {
  return searches(async term=>{
    const result=await pages(async (_,page)=>{
      const url=endpoint(b)+'?keywords='+term+'&limit=100&page='+(page+1);
      const data=await get(url,{redirects:2});
      if(!Array.isArray(data.jobs) || data.totalCount==null) {
        throw Error('Unrecognized iCIMS job list');
      }
      const rows=data.jobs.map(item=>{
        const j=item.data??item;
        const id=String(j.req_id||j.slug||'');
        if(!/^[\w-][\w.-]{0,149}$/.test(id)) throw Error('Invalid iCIMS requisition');
        return normalize(b,{externalId:id,title:j.title,url:'https://'+b.slug+'/jobs/'+id,
          locations:[j.full_location||j.location||[j.city,j.state,j.country].filter(Boolean).join(', ')],
          description:typeof j.description==='string'?plain(j.description):null,
          type:j.employment_type,posted:j.posted_date,revision:j.updated_at});
      });
      return {rows,total:data.totalCount};
    },{size:100,identity:j=>j.id});
    return result;
  });
}

export async function fetchJobs(b,get) {
  if(brandedICIMS(b.slug)) return hostedJobs(b,get);
  return searches(async term=>{
    const result=await pages(async (_,page)=>{
      const html=await get(endpoint(b)+'?ss=1&searchKeyword='+term+'&in_iframe=1&pr='+page,{format:'text',redirects:2});
      return parsePage(b,html,page);
    },{size:20,identity:j=>j.id});
    return result.map(j=>normalize(b,{externalId:j.id,title:j.title,url:j.url}));
  });
}

export async function fetchDetails(b,j,get) {
  const html=await get(j.url+(brandedICIMS(b.slug)?'?lang=en-us':'?in_iframe=1'),{format:'text',redirects:2});
  const structured=postingDetails(html);
  if(structured?.description) return structured;
  const blocks=[...html.matchAll(/<(?:div|section)\b[^>]*class=["'][^"']*iCIMS_Job(?:Content|Description|Section)[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|section)>/gi)];
  return {description:blocks.map(m=>plain(m[1])).join('\n')};
}
