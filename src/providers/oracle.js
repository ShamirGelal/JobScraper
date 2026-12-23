import {normalize,plain} from '../normalize.js';
import {pages,searches} from './pages.js';
function base({slug}) {
  return 'https://'+slug.split('/')[0]+'/hcmRestApi/resources/latest/';
}
export const endpoint=b=>base(b)+'recruitingCEJobRequisitions';
export async function fetchJobs(b,get) {
  const [host,site]=b.slug.split('/');
  return searches(async term=>{
    const rows=await pages(async offset=>{
      const finder='findReqs;siteNumber='+site+',keyword='+term+',limit=50,offset='+offset+',sortBy=POSTING_DATES_DESC';
      const data=await get(endpoint(b)+'?onlyData=true&expand=requisitionList.secondaryLocations&finder='+finder);
      const group=data.items?.[0];
      if(group?.TotalJobsCount==null || (group.SiteNumber && group.SiteNumber.toLowerCase()!==site.toLowerCase())) {
        throw Error('Wrong Oracle site or missing count');
      }
      return {rows:group.requisitionList,total:group.TotalJobsCount};
    },{size:50,identity:j=>j.Id});
    return rows.map(j=>normalize(b,{
      externalId:j.Id,title:j.Title,posted:j.PostedDate,
      locations:[j.PrimaryLocation,...(j.secondaryLocations||[]).map(l=>l.Name||l.LocationName||l.SecondaryLocation)],
      revision:j.LastUpdateDate,url:'https://'+host+'/hcmUI/CandidateExperience/en/sites/'+site+'/job/'+encodeURIComponent(j.Id)
    }));
  });
}
export async function fetchDetails(b,j,get) {
  const url=base(b)+'recruitingCEJobRequisitionDetails/'+encodeURIComponent(j.externalId)+'?onlyData=true';
  const raw=await get(url);
  const d=raw.items?.[0]||raw;
  if(d.Id && String(d.Id)!==j.externalId) throw Error('Wrong Oracle posting');
  return {description:[d.ExternalDescriptionStr,d.ExternalResponsibilitiesStr,d.ExternalQualificationsStr]
    .filter(Boolean).map(plain).join('\n'),posted:d.PostedDate||d.ExternalPostedStartDate};
}
