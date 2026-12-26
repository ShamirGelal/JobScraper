// A Workday start date is not the date the job was advertised.
function postedTime(job) {
  if(job.dateLabel==='Workday start date') return -Infinity;
  const time=Date.parse(job.postedAt || job.posted);
  return Number.isFinite(time) ? time : -Infinity;
}

export function newestFirst(a,b) {
  return postedTime(b)-postedTime(a) || (b.seen||0)-(a.seen||0) ||
    (b.priority||0)-(a.priority||0) || (a.company||'').localeCompare(b.company||'');
}
