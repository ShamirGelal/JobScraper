import {normalize,plain,strings} from '../normalize.js';
import {pages,searches} from './pages.js';
export const endpoint=b=>'https://api.smartrecruiters.com/v1/companies/'+b.slug+'/postings';
export async function fetchJobs(b,get) {
  return searches(async term=>{
    const rows=await pages(async offset=>{
      const data=await get(endpoint(b)+'?q='+term+'&limit=100&offset='+offset);
      if(data.totalFound==null || (data.offset!=null && Number(data.offset)!==offset)) throw Error('Invalid SmartRecruiters paging');
      return {rows:data.content,total:data.totalFound};
    },{size:100,identity:j=>j.id||j.uuid});
    return rows.map(j=>{
      const p=j.location||{}, id=j.id||j.uuid;
      return normalize(b,{
        externalId:id,title:j.name,type:j.typeOfEmployment?.label,posted:j.releasedDate,
        locations:[p.fullLocation||strings([p.city,p.region,p.country]).join(', ')],remote:p.remote,
        url:'https://jobs.smartrecruiters.com/'+b.slug+'/'+encodeURIComponent(id),revision:j.releasedDate
      });
    });
  });
}
export async function fetchDetails(b,j,get) {
  const d=await get(endpoint(b)+'/'+encodeURIComponent(j.externalId));
  const fields=d.jobAd?.sections||{};
  return {description:['companyDescription','jobDescription','qualifications','additionalInformation']
    .map(k=>plain(fields[k]?.text)).filter(Boolean).join('\n'),applicationUrl:d.applyUrl||d.postingUrl,posted:d.releasedDate};
}
