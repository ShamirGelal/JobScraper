import {normalize,plain} from '../normalize.js';
import {pages,searches} from './pages.js';

function base({slug}) {
  const [host,site,tenant,portal]=slug.split('/');
  return 'https://'+host+'/wday/cxs/'+(tenant||host.split('.')[0])+'/'+(portal||site);
}
export const endpoint=b=>base(b)+'/jobs';
export async function fetchJobs(b,get) {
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
