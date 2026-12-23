import {match, titleArea, geography} from './match.js';

export const feedURL = 'https://raw.githubusercontent.com/SimplifyJobs/Summer2027-Internships/dev/.github/scripts/listings.json';
const boardHosts = new Map([
  ['jobs.lever.co','lever'], ['jobs.ashbyhq.com','ashby'],
  ['job-boards.greenhouse.io','greenhouse'], ['boards.greenhouse.io','greenhouse']
]);

export function safeURL(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.href.length > 3000) return null;
    return u;
  } catch { return null; }
}

export function boardFromURL(url, company) {
  const u = safeURL(url);
  if (!u) return null;
  const kind = boardHosts.get(u.hostname);
  if (!kind) return null;
  let slug = u.pathname.split('/')[1];
  if (kind === 'greenhouse' && slug === 'embed') slug = u.searchParams.get('for');
  if (!slug || !/^[\w][\w.-]{0,99}$/.test(slug) || ['embed','jobs','apply','job_app'].includes(slug)) return null;
  return {kind, slug, company:company || slug};
}
export const boardId = b => b.kind + ':' + b.slug.toLowerCase();

export function jobKey(url) {
  const u = safeURL(url);
  if (!u) return null;
  const board = boardFromURL(url);
  const id = u.pathname.split('/').filter(Boolean);
  const gh = u.searchParams.get('gh_jid') || (board?.kind === 'greenhouse' && (u.searchParams.get('token') || id.at(-1)));
  if (gh && /^\d+$/.test(gh)) return 'greenhouse:' + gh;
  if (board && ['lever','ashby'].includes(board.kind) && id[1]) return board.kind + ':' + id[1].toLowerCase();
  u.hash = u.hash.startsWith('#/') ? u.hash : '';
  for (const key of [...u.searchParams.keys()]) {
    if (/^(utm_.*|gh_src|ref|referrer|source|trackingid|lever-source|lever-origin|src|simplify|via)$/i.test(key)) u.searchParams.delete(key);
  }
  u.searchParams.sort();
  u.pathname = u.pathname.replace(/\/apply\/?$|\/$/i, '');
  return u.href;
}

function plain(html = '') {
  return html.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/<[^>]*>/g,' ')
    .replace(/&(?:nbsp|#160);/g,' ').replace(/&(?:amp|#38);/g,'&')
    .replace(/&(?:#39|apos|rsquo|#x27);/gi,"'").replace(/&(?:ndash|mdash|#8211|#8212);/g,'-')
    .replace(/\s+/g,' ').trim();
}
function validList(rows) {
  if (!Array.isArray(rows)) throw Error('Invalid API response, expected a list');
  return rows;
}
const strings = values => [...new Set(values.filter(s => typeof s === 'string' && s.trim()))];
function timestamp(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

export function simplify(rows, config, now) {
  validList(rows);
  if (!rows.length || !rows.some(j => typeof j.active === 'boolean' && j.company_name && j.url))
    throw Error('Simplify response is empty or its format changed');
  const jobs = [], discovered = new Map();
  for (const j of rows) {
    if (!j.title || !j.company_name || !safeURL(j.url) || j.is_visible === false) continue;
    const job = {
      title:j.title, company:j.company_name, url:j.url, locations:strings(j.locations || []),
      type:'Intern', terms:j.terms, degrees:j.degrees, source:'Simplify',
      posted:timestamp(j.date_posted * 1000), dateLabel:'Feed date'
    };
    const fit = match(job, config, now);
    if (!fit) continue;
    const board = boardFromURL(job.url, job.company);
    if (board) {
      const score = fit.priority + (j.active ? 5 : 0);
      const id = boardId(board);
      if ((discovered.get(id)?.score ?? -1) < score) discovered.set(id, {...board,score});
    }
    if (j.active === true) jobs.push({...job,...fit});
  }
  return {jobs, boards:[...discovered.values()].sort((a,b) => b.score-a.score)};
}

function convert(board, j) {
  const base = {company:board.company, title:j.title, source:board.kind};
  if (board.kind === 'greenhouse') {
    return {...base,url:j.absolute_url,locations:strings([j.location?.name]),description:plain(j.content),
      posted:timestamp(j.first_published),dateLabel:'First published'};
  }
  if (board.kind === 'ashby') {
    const places = [j,...(j.secondaryLocations || [])].map(p => {
      const address = p.address?.postalAddress || p.address;
      return strings([p.location, address?.addressRegion, address?.addressCountry]).join(', ');
    });
    return {...base,url:j.jobUrl || j.applyUrl,type:j.employmentType,locations:strings(places),
      description:j.descriptionPlain || plain(j.descriptionHtml),posted:timestamp(j.publishedAt),
      dateLabel:'Last published',remote:j.isRemote};
  }
  return {...base,title:j.text,type:j.categories?.commitment,url:j.hostedUrl || j.applyUrl,
    locations:strings([j.categories?.location,...(j.categories?.allLocations || []),j.country?.toUpperCase() === 'US' ? 'US' : null]),
    description:plain([j.descriptionPlain || j.description,...(j.lists || []).map(l=>l.content),j.additionalPlain].join(' ')),
    remote:j.workplaceType === 'remote'};
}

export function boardURL({kind, slug}) {
  if (!/^[\w][\w.-]{0,99}$/.test(slug)) throw Error('Invalid board slug');
  switch (kind) {
    case 'greenhouse': return 'https://boards-api.greenhouse.io/v1/boards/' + slug + '/jobs';
    case 'lever': return 'https://api.lever.co/v0/postings/' + slug;
    case 'ashby': return 'https://api.ashbyhq.com/posting-api/job-board/' + slug;
    default: throw Error('Unsupported board type ' + kind);
  }
}

// Fetch Greenhouse details only for relevant listings. Never treat updated_at as a publication time.
export async function pullBoard(board, config, request, oldDetails = {}, now = Date.now()) {
  const url = boardURL(board);
  const rows = [];
  if (board.kind === 'lever') {
    const pageSize = 100;
    for (let offset=0; ; offset+=pageSize) {
      const page = validList(await request(url + '?mode=json&limit=' + pageSize + '&skip=' + offset));
      if (offset && page[0] && page[0].id === rows[0].id) throw Error('Repeated Lever page');
      rows.push(...page);
      if (page.length < pageSize) break;
      if (offset >= 9900) throw Error('Lever pagination exceeds safety limit');
    }
  } else {
    const response = await request(url);
    rows.push(...validList(response.jobs));
    if (Number(response.meta?.total) > rows.length) throw Error('Incomplete board response');
  }

  const jobs = [], details = {};
  let missedDetails = 0;
  for (const row of rows) {
    if (row.isListed === false) continue;
    const job = convert(board,row);
    if (!job.title || !job.url) throw Error('Missing title or link in board response');
    if (!safeURL(job.url) || !titleArea(job.title,job.type,config) || !geography(job.locations)) continue;
    if (board.kind === 'greenhouse' && !job.description && /^\d+$/.test(row.id)) {
      let detail = oldDetails[row.id];
      if (!detail || detail.updated !== row.updated_at) {
        try {
          const body = await request(url + '/' + row.id);
          if (typeof body.content !== 'string') throw Error('Missing Greenhouse description');
          detail = {updated:row.updated_at, description:plain(body.content),first:timestamp(body.first_published)};
        } catch (err) {
          if (err.retryAfter || err.status === 429) throw err;
          missedDetails++;
        }
      }
      if (detail) {
        details[row.id] = detail;
        job.description = detail.description;
        job.posted ||= detail.first;
      }
    }
    const fit = match(job,config,now);
    if (!fit) continue;
    if (job.remote && !fit.remote) {
      fit.remote = true;
      if (!fit.nearby) fit.priority += 3;
    }
    delete job.description;
    jobs.push({...job,...fit});
  }
  return {jobs,details,warning:missedDetails ? 'Missing job details: '+ missedDetails : null};
}

export async function firecrawl(query, config, apiKey, request) {
  const response = await request('https://api.firecrawl.dev/v2/search', {
    method:'POST', headers:{Authorization:'Bearer ' + apiKey,'Content-Type':'application/json'},
    body:JSON.stringify({query,limit:config.firecrawl.resultsPerQuery,includeDomains:[...boardHosts.keys()]})
  });
  if (!response.success) throw Error('Firecrawl search failed');
  return validList(response.data?.web).map(item => boardFromURL(item.url)).filter(Boolean);
}
