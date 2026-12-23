import {normalize,plain,strings} from '../normalize.js';
import {array} from './pages.js';
export const endpoint=b=>'https://api.ashbyhq.com/posting-api/job-board/'+b.slug;
export async function fetchJobs(b,get) {
  const result=await get(endpoint(b));
  return array(result.jobs).filter(j=>j.isListed!==false).map(j=>{
    const locations=[j,...(j.secondaryLocations||[])].map(p=>{
      const a=p.address?.postalAddress||p.address;
      return strings([p.location,a?.addressLocality,a?.addressRegion,a?.addressCountry]).join(', ');
    });
    return normalize(b,{
      externalId:j.id||j.jobUrl?.split('/').at(-1),title:j.title,locations,type:j.employmentType,
      remote:j.isRemote,url:j.jobUrl||j.applyUrl,applicationUrl:j.applyUrl,
      description:j.descriptionPlain||plain(j.descriptionHtml),posted:j.publishedAt,dateLabel:'Last published'
    });
  });
}
