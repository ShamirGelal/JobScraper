import {boardFromURL,boardId} from '../identity.js';
import {plain,decode} from '../normalize.js';
import {feedURL,firecrawl} from '../sources.js';

const raw='https://raw.githubusercontent.com/';
export const urls={
  simplify:feedURL,
  alumni:raw+'SimplifyJobs/Summer2027-Internships/3c16fd5d8ff8fe54a073bccfdb1990fa01e8154b/.github/scripts/listings.json',
  speedy:raw+'speedyapply/2027-SWE-College-Jobs/main/README.md',
  directory:raw+'dougal-paw/ats-job-boards/main/boards.csv',
  startups:raw+'yc-oss/api/main/companies/hiring.json'
};

export function companyKey(value) {
  return String(value??'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/&/g,'and').replace(/(?:[\s,.-]+(?:incorporated|inc|llc|corp(?:oration)?|ltd|limited|plc|co|gmbh)\.?)+$/i,'')
    .replace(/[^\p{L}\p{N}]/gu,'');
}

export function tenantKey(board) {
  const [host,,tenant]=board.slug.toLowerCase().split('/');
  if(board.kind==='workday') return 'workday:'+(tenant||host.split('.')[0]);
  if(board.kind==='oracle') return 'oracle:'+host;
  return boardId(board);
}

const virginia=location=>/\bVirginia\b(?<!West Virginia)|(?:^|,\s*)VA\b/i.test(location);
function lead(url,company,source,rank,location='') {
  const name=typeof company==='string'?company.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,150):'';
  const board=boardFromURL(decode(url),name);
  if(!board || !companyKey(board.company)) return null;
  const local=virginia(location);
  return {...board,rank:rank+(local?200:0),origins:local?[source,'virginia']:[source]};
}

// Inactive/archived rows supply leads only. Never import their jobs as openings.
export function internshipLeads(rows,source) {
  if(!Array.isArray(rows)) throw Error('Invalid internship directory');
  const leads=[];
  for(const row of rows) {
    if(!row?.company_name || !row.url || row.is_visible===false) continue;
    const current=source==='simplify' && row.active===true;
    const item=lead(row.url,row.company_name,source,current?120:80,
      Array.isArray(row.locations)?row.locations.join(' '):'');
    if(item) {
      if(!current && source!=='alumni') item.origins.push('alumni');
      leads.push(item);
    }
  }
  return leads;
}

export function tableLeads(markdown) {
  const leads=[];
  for(const line of markdown.split(/\r?\n/)) {
    if(!line.startsWith('|')) continue;
    const cols=line.split('|');
    if(cols.length<5) continue;
    const name=plain(cols[1]);
    if(!name) continue;
    for(const [,url] of line.matchAll(/href=["'](https:\/\/[^"']+)["']/gi)) {
      const item=lead(url,name,'speedy',115,cols[3]);
      if(item) leads.push(item);
    }
  }
  return leads;
}

// Parse links and embedded board widgets without executing scripts or following
// arbitrary page links. Requests originate only from an explicit local allowlist.
export function careerPageLeads(html,company) {
  const leads=[];
  const content=html.replace(/<!--[\s\S]*?-->/g,'');
  for(const [,raw] of content.matchAll(/<(?:a|iframe|script)\b[^>]*?\s(?:href|src)\s*=\s*["']((?:https:)?\/\/[^"']+)["']/gi)) {
    const url=raw.startsWith('//')?'https:'+raw:raw;
    const b=lead(url,company,'careers',125);
    if(b) leads.push(b);
  }
  return combine(leads);
}

// CSV names and department labels can contain commas, quotes or newlines.
function* csv(text) {
  let row=[], field='', quoted=false;
  for(let i=0;i<text.length;i++) {
    const ch=text[i];
    if(ch==='"') {
      if(quoted && text[i+1]==='"') {field+='"'; i++;}
      else quoted=!quoted;
    } else if(!quoted && (ch===','||ch==='\n')) {
      row.push(field); field='';
      if(ch==='\n') {yield row;row=[];}
    } else if(ch!=='\r') field+=ch;
  }
  if(quoted) throw Error('Truncated directory');
  if(field||row.length) yield [...row,field];
}

export function directoryLeads(body) {
  const lines=csv(body.replace(/^\uFEFF/,''));
  const names=lines.next().value||[];
  const keys=['ats','slug','company_name','open_jobs','top_department','board_url'];
  const cols=keys.map(k=>names.indexOf(k));
  if(cols.includes(-1)) throw Error('Unexpected company directory columns');
  const leads=[];
  for(const row of lines) {
    const [kind,slug,company,count,department,url]=cols.map(i=>row[i]);
    if(!['greenhouse','lever','ashby'].includes(kind) || !(Number(count)>0)) continue;
    const tech=/engineer|robot|software|hardware|machine learning|data science|technology|security/i.test(department);
    const item=lead(url,company,'directory',10+(tech?20:0)+(company?4:0)+(Number(count)<=250?5:0));
    // Derive endpoints from the trusted provider adapters, never from api_url.
    if(item && item.kind===kind && item.slug===slug) leads.push(item);
  }
  return leads;
}

// Join a startup only to an observed board, never probe a guessed slug.
export function startupLeads(rows,boards) {
  if(!Array.isArray(rows)) throw Error('Invalid startup directory');
  const index=new Map();
  for(const b of boards) {
    const name=companyKey(b.company);
    if(!index.has(name)) index.set(name,[]);
    index.get(name).push(b);
  }
  const out=[];
  for(const row of rows) {
    if(!row?.name || row.status==='Inactive') continue;
    const key=companyKey(row.name);
    if(key.length<3) continue;
    for(const b of index.get(key)||[]) {
      const local=virginia(row.all_locations);
      out.push({...b,company:row.name,rank:local?260:60,origins:local?['startups','virginia']:['startups']});
    }
  }
  return out;
}

export function combine(items) {
  const byId=new Map();
  for(const b of items) {
    const id=boardId(b), old=byId.get(id);
    if(!old) byId.set(id,{...b,origins:[...b.origins]});
    else {
      old.origins=[...new Set([...old.origins,...b.origins])];
      if((b.rank>old.rank || old.company===old.slug) && b.company!==b.slug) old.company=b.company;
      old.rank=Math.max(old.rank,b.rank);
    }
  }
  return [...byId.values()];
}

export function channels(config,get,apiKey,boards,feed) {
  const json=url=>get(url,{maxBytes:32*1024*1024});
  const text=url=>get(url,{format:'text',maxBytes:12*1024*1024});
  const sources={
    simplify:async()=>feed??internshipLeads(await json(urls.simplify),'simplify'),
    speedy:async()=>tableLeads(await text(urls.speedy)),
    alumni:async()=>internshipLeads(await json(urls.alumni),'alumni'),
    directory:async()=>directoryLeads(await text(urls.directory)),
    virginia:async()=>config.discovery.virginia.map(([name,url])=>lead(url,name,'virginia',250)).filter(Boolean),
    startups:async()=>startupLeads(await json(urls.startups),boards())
  };
  for(const [i,[name,url]] of (config.discovery.careerPages||[]).entries()) {
    sources['career-'+i]=async()=>careerPageLeads(await get(url,{format:'text',redirects:2,maxBytes:2*1024*1024}),name);
  }
  if(config.firecrawl.enabled) config.firecrawl.queries.forEach((query,i)=>{
    sources['search-'+i]=async()=>{
      if(!apiKey) throw Error('Firecrawl key missing');
      return (await firecrawl(query,config,apiKey,get)).map(b=>({...b,rank:110,origins:['firecrawl']}));
    };
  });
  return sources;
}
