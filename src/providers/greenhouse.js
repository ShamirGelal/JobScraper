import {normalize,plain} from '../normalize.js';
import {array} from './pages.js';
export const endpoint=b=>'https://boards-api.greenhouse.io/v1/boards/'+b.slug+'/jobs';
export async function fetchJobs(b,get) {
  const result=await get(endpoint(b));
  const rows=array(result.jobs);
  if(Number(result.meta?.total)>rows.length) throw Error('Incomplete Greenhouse response');
  return rows.map(j=>normalize(b,{
    externalId:j.id,title:j.title,url:j.absolute_url,locations:[j.location?.name],
    description:plain(j.content),posted:j.first_published,dateLabel:'First published',revision:j.updated_at
  }));
}
export async function fetchDetails(b,j,get) {
  if(!/^\d+$/.test(j.externalId)) throw Error('Invalid Greenhouse ID');
  const detail=await get(endpoint(b)+'/'+j.externalId);
  return {description:plain(detail.content),posted:detail.first_published};
}
