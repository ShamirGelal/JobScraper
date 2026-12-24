const hosts = new Map([
  ['jobs.lever.co','lever'], ['jobs.ashbyhq.com','ashby'],
  ['job-boards.greenhouse.io','greenhouse'], ['boards.greenhouse.io','greenhouse'],
  ['jobs.smartrecruiters.com','smartrecruiters'], ['careers.smartrecruiters.com','smartrecruiters']
]);

// Branded iCIMS career portals use a different public listing format from
// *.icims.com. Never infer a trusted hostname from an arbitrary ?icims=1 URL.
const careerSites=new Set([
  'careers.jhuapl.edu','careers.gov2x.com','careers.noblis.org','careers.medpace.com',
  'careers.amd.com',
  'careers.costco.com',
  'jobs.uhsinc.com',
  'careers.teknowledge.com',
  'jobs.axa.com',
  'careers.ulta.com',
  'careers.petsmart.com',
  'careers.hrblock.com',
  'careers.fedex.com',
  'careers.footlocker.com',
  'careers.cvent.com',
  'jobs.auburn.edu'
]);
export const brandedICIMS=host=>careerSites.has(host) || /^[a-z0-9-]+\.jibeapply\.com$/.test(host);

export function safeURL(raw) {
  try {
    const u=new URL(raw);
    return u.protocol==='https:' && !u.username && !u.password && !u.port && u.href.length<=3000 ? u : null;
  } catch { return null; }
}

const patterns = {
  workday:/^(?:[\w-]+\.wd\d+\.myworkdayjobs\.com|wd\d+\.myworkdaysite\.com\/recruiting\/[\w-]+)\/[\w.-]+$/i,
  oracle:/^[a-z0-9-]+\.fa(?:\.[a-z0-9-]+)?\.oraclecloud\.com\/[\w.-]+$/i,
  icims:/^[a-z0-9-]+\.icims\.com$/i
};
export function checkBoard({kind,slug}) {
  if(kind==='icims' && brandedICIMS(slug)) return;
  const pattern=Object.hasOwn(patterns,kind)?patterns[kind]:/^[\w][\w.-]{0,119}$/;
  if(typeof slug!=='string' || slug.length>240 || !pattern.test(slug) || /(?:^|\/)\.{1,2}$/.test(slug)) {
    throw Error('Invalid '+kind+' board slug');
  }
}
export function boardFromURL(raw, company) {
  const u=safeURL(raw);
  if(!u) return null;
  const host=u.hostname, parts=u.pathname.slice(1).split('/');
  let kind=hosts.get(host), slug=parts[0];
  if(host.endsWith('.myworkdaysite.com')) {
    const path=parts[0]==='recruiting'?parts:parts.slice(1);
    if(path[0]!=='recruiting'||!path[1]||!path[2]) return null;
    kind='workday';
    slug=host+'/'+path.slice(0,3).join('/');
  } else if(host.endsWith('.myworkdayjobs.com')) {
    kind='workday';
    slug=host+'/'+(/^[a-z]{2}-[A-Z]{2}$/.test(parts[0])?parts[1]:parts[0]);
  } else if(host.endsWith('.oraclecloud.com')) {
    const found=u.pathname.match(/\/CandidateExperience\/[\w-]+\/sites\/([^/]+)/i);
    if(!found) return null;
    kind='oracle'; slug=host+'/'+found[1];
  } else if(host.endsWith('.icims.com') || (brandedICIMS(host) && /^\/jobs\/[\w.-]+\/?$/.test(u.pathname))) {
    kind='icims'; slug=host;
  }
  if(!kind) return null;
  if(kind==='greenhouse' && slug==='embed') slug=u.searchParams.get('for');
  if(!slug || ['embed','jobs','apply','job_app'].includes(slug)) return null;
  try { checkBoard({kind,slug}); } catch {return null;}
  return {kind,slug,company:company||slug};
}
export const boardId=b=>b.kind+':'+b.slug.toLowerCase();

export function jobKey(raw) {
  const u=safeURL(raw);
  if (!u) return null;
  const board=boardFromURL(raw);
  const id=u.pathname.split('/').filter(Boolean);
  const gh=u.searchParams.get('gh_jid') || (board?.kind==='greenhouse' && (u.searchParams.get('token')||id.at(-1)));
  if(gh && /^\d+$/.test(gh)) return 'greenhouse:'+gh;
  if(board) {
    if(['lever','ashby'].includes(board.kind) && id[1]) return board.kind+':'+id[1].toLowerCase();
    let native;
    if(board.kind==='icims') native=u.pathname.match(/\/jobs\/([\w.-]+)/i)?.[1];
    if(board.kind==='oracle') native=u.pathname.match(/\/job\/([^/]+)/i)?.[1];
    if(board.kind==='smartrecruiters') native=id[1]?.match(/^(\d+)(?:-|$)/)?.[1] || id[1];
    if(board.kind==='workday') {
      native=u.pathname.match(/\/job\/.*_([^/]+)(?:\/apply)?\/?$/i)?.[1];
      if(native && u.hostname.endsWith('.myworkdaysite.com')) {
        const [cluster,,tenant,site]=board.slug.split('/');
        return 'workday:'+tenant.toLowerCase()+'.'+cluster.split('.')[0]+'.myworkdayjobs.com/'+site.toLowerCase()+':'+native.toLowerCase();
      }
    }
    if(native) return boardId(board)+':'+native.toLowerCase();
  }
  if(!u.hash.startsWith('#/')) u.hash='';
  for(const key of [...u.searchParams.keys()]) {
    if(/^(utm_.*|gh_src|ref|referrer|source|trackingid|lever-source|lever-origin|src|simplify|via)$/i.test(key)) u.searchParams.delete(key);
  }
  u.searchParams.sort();
  u.pathname=u.pathname.replace(/\/apply\/?$|\/$/i,'');
  return u.href;
}
