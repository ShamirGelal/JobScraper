import {normalize,plain} from '../normalize.js';
import {pages} from './pages.js';
export const endpoint=b=>'https://api.lever.co/v0/postings/'+b.slug;
export async function fetchJobs(b,get) {
  const rows=await pages(async offset=>({
    rows:await get(endpoint(b)+'?mode=json&limit=100&skip='+offset)
  }),{size:100,identity:j=>String(j.id??j.hostedUrl??'')});
  return rows.map(j=>normalize(b,{
    externalId:j.id,title:j.text,url:j.hostedUrl||j.applyUrl,applicationUrl:j.applyUrl,
    locations:[j.categories?.location,...(j.categories?.allLocations||[]),j.country?.toUpperCase()==='US'?'US':null],
    type:j.categories?.commitment,remote:j.workplaceType?j.workplaceType==='remote':null,
    description:[j.descriptionPlain||plain(j.description),...(j.lists||[]).map(l=>plain([l.text,l.content].join('\n'))),
      j.additionalPlain||plain(j.additional)].filter(Boolean).join('\n'),
    salaryMin:j.salaryRange?.min,salaryMax:j.salaryRange?.max,salaryUnit:j.salaryRange?.interval,currency:j.salaryRange?.currency
  }));
}
