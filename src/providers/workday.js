import {decode,normalize,plain} from '../normalize.js';
import {boardFromURL,boardId,safeURL} from '../identity.js';
import {postingDetails} from './custom.js';
import {pages,searches} from './pages.js';

function base({slug}) {
  const [host,site,tenant,portal]=slug.split('/');
  return 'https://'+host+'/wday/cxs/'+(tenant||host.split('.')[0])+'/'+(portal||site);
}
// Some boards publish a dedicated sitemap. Choose its listing method up front.
// A failed or throttled CXS request never triggers a second route.
const sitemap=b=>['cadence.wd1.myworkdayjobs.com/university_talent','avav.wd1.myworkdayjobs.com/avav',
  'hpe.wd5.myworkdayjobs.com/jobsathpe'].includes(b.slug.toLowerCase());
export const endpoint=b=>sitemap(b)?'https://'+b.slug+'/siteMap.xml':base(b)+'/jobs';

function sitemapJobs(b,xml) {
  if(!/<urlset\b/i.test(xml)||!/<\/urlset>\s*$/i.test(xml)) throw Error('Expected a complete Workday sitemap');
  const jobs=new Map();
  for(const [,loc] of xml.matchAll(/<loc\b[^>]*>([^<]+)<\/loc>/gi)) {
    const url=safeURL(decode(loc.trim()));
    const board=url&&boardFromURL(url.href);
    if(!board||boardId(board)!==boardId(b)||!url.pathname.includes('/job/')) continue;
    const match=decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1)).match(/^(.+)_([^/]+)$/);
    if(!match) continue;
    const title=match[1].replace(/[-_]+/g,' ').trim();
    if(!title) continue;
    const j=normalize(b,{externalId:match[2],title,url:url.href});
    jobs.set(j.id,j);
  }
  if(!jobs.size) throw Error('No Workday posting links in sitemap');
  return [...jobs.values()];
}
export async function fetchJobs(b,get) {
  if(sitemap(b)) return sitemapJobs(b,await get(endpoint(b),{format:'text',redirects:2}));
  return searches(async searchText=>{
    const rows=await pages(async offset=>{
      const data=await get(endpoint(b),{method:'POST',headers:{'Content-Type':'application/json','Accept-Language':'en-US'},
        body:JSON.stringify({appliedFacets:{},limit:20,offset,searchText})});
      if(!offset && !Number.isInteger(data.total)) throw Error('Missing Workday first page count');
      if(data.total>=2000) throw Error('Workday result cap reached');
      return {rows:data.jobPostings,total:data.total};
    },{size:20,identity:j=>j.externalPath});
    return rows.map(j=>{
      if(!/^\/job\/[^?#\\]+$/.test(j.externalPath) ||
        !new URL(j.externalPath,'https://'+b.slug).pathname.startsWith('/job/')) throw Error('Invalid Workday posting path');
      return normalize(b,{externalId:j.bulletFields?.[0]||j.externalPath.split('_').at(-1),title:j.title,
        url:'https://'+b.slug+j.externalPath,locations:[j.locationsText],revision:j.postedOn});
    });
  });
}
export async function fetchDetails(b,j,get) {
  if(sitemap(b)) {
    const details=postingDetails(await get(j.url,{format:'text',redirects:2}));
    if(!details?.title||!details.description) throw Error('Missing Workday posting metadata');
    return details;
  }
  const path=new URL(j.url).pathname;
  const i=path.indexOf('/job/');
  if(i<0) throw Error('Missing Workday job path');
  const d=(await get(base(b)+path.slice(i))).jobPostingInfo;
  if(!d) throw Error('Missing Workday details');
  return {description:plain(d.jobDescription),type:d.timeType,externalId:d.jobReqId||j.externalId,
    title:d.title,posted:d.startDate,dateLabel:'Workday start date',precisePublication:false,
    locations:[d.location,...(d.additionalLocations||[]).map(p=>typeof p==='string'?p:p.location)].filter(Boolean),
    applicationUrl:d.externalUrl||j.url,remote:d.remoteType? /^remote$/i.test(d.remoteType):null};
}
