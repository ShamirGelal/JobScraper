import * as greenhouse from './greenhouse.js';
import * as lever from './lever.js';
import * as ashby from './ashby.js';
import * as workday from './workday.js';
import * as oracle from './oracle.js';
import * as icims from './icims.js';
import * as smartrecruiters from './smartrecruiters.js';
import {checkBoard} from '../identity.js';
import {isStudentRole, normalize} from '../normalize.js';

export const providers=Object.freeze({greenhouse,lever,ashby,workday,oracle,icims,smartrecruiters});
export function provider(board) {
  checkBoard(board);
  if(!Object.hasOwn(providers,board.kind)) throw Error('Unsupported board '+board.kind);
  return providers[board.kind];
}
export const boardURL=b=>provider(b).endpoint(b);

// Description requests are independent of the user. Cold starts have a bounded
// detail budget. Unattempted records are placed before failed or stale entries.
export async function harvest(board,get,{previous=new Map(),now=Date.now(),budget=25,sample=false}={}) {
  const api=provider(board);
  const entries=await api.fetchJobs(board,get);
  const jobs=entries.filter(isStudentRole);
  if(sample && !jobs.length && entries.length) jobs.push(entries[0]);
  if(sample) jobs.splice(1);
  const queue=[];
  for(const j of jobs) {
    if(j.description) continue;
    if(!api.fetchDetails) continue;
    const old=previous.get(j.id);
    if(old?.description) {
      const keep={...old,title:j.title,company:j.company,revision:j.revision,url:j.url,externalId:j.externalId};
      if(board.kind==='workday' && old.detailRevision===j.revision) {
        keep.title=old.title;
        keep.externalId=old.externalId;
      }
      if(j.locations.length && (old.detailRevision!==j.revision || !old.locations?.length)) keep.locations=j.locations;
      if(j.remote!=null) keep.remote=j.remote;
      if(j.type) keep.type=keep.employmentType=j.type;
      if(j.posted) keep.postedAt=keep.posted=j.posted;
      Object.assign(j,keep);
      if(old.detailRevision===j.revision && now-old.detailsAt<86400000) continue;
    }
    queue.push({j,last:old?.attemptedAt||0,fresh:!old});
  }
  let errors=0;
  queue.sort((a,b)=>Number(b.fresh)-Number(a.fresh)||a.last-b.last);
  for(const {j,last} of queue) {
    if(budget--<=0) {j.attemptedAt=last;continue;}
    j.attemptedAt=now;
    try {
      const details=await api.fetchDetails(board,j,get);
      if(!details.description) throw Error('Missing posting description');
      const values=Object.fromEntries(Object.entries(details).filter(([,v])=>v!=null && v!=='' && (!Array.isArray(v)||v.length)));
      if(values.posted && values.precisePublication==null) values.precisePublication=undefined;
      Object.assign(j,normalize(board,{...j,...values}),{detailsAt:now,detailRevision:j.revision});
    } catch(error) {
      if(error.status===429||error.retryAfter) throw error;
      errors++;
      if(sample) throw error;
    }
  }
  const missing=jobs.filter(j=>!j.description).length;
  return {jobs,listed:entries.length,missingDetails:missing,warning:errors||missing?'Missing descriptions: '+missing+', detail errors: '+errors:null};
}
