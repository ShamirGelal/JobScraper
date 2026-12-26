import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/store.js';
import {scan,deliver,validate} from '../src/scan.js';
import {discover,checkBoardLive} from '../src/discovery/index.js';
import {initialize,inventory,stage,day,discoveryStatus} from '../src/discovery/registry.js';
import {combine,companyKey,urls,tableLeads,internshipLeads,directoryLeads,startupLeads,tenantKey} from '../src/discovery/sources.js';
import {transport} from '../src/http.js';
import {acquire,release} from '../src/lock.js';
import config from '../config.json' with {type:'json'};

const start=Date.UTC(2026,11,25), log=()=>{};
const base={...config,boards:{},customHosts:[],discovery:{...config.discovery,target:10,virginia:[]}};
const board=(slug,company=slug)=>({kind:'ashby',slug,company,rank:100,origins:['simplify']});
const item=(slug,id='A')=>({id:slug+'-'+id,jobUrl:'https://jobs.ashbyhq.com/'+slug+'/'+slug+'-'+id,
  title:'Software Engineering Intern',location:'Herndon, VA',descriptionPlain:'Work with the engineering team on software projects. Applicants should have programming experience.'});
const feed=(slug,active=true)=>({company_name:slug,title:'Intern',url:item(slug).jobUrl,active,locations:['Herndon, VA']});
const header='ats,slug,company_name,open_jobs,remote_jobs,jobs_with_pay_range,top_department,board_url,api_url\n';
const row=(slug,company=slug)=>'ashby,'+slug+','+company+',20,5,3,Engineering,https://jobs.ashbyhq.com/'+slug+',https://untrusted.example/api\n';
function memory(t) {
  const db=new Store(':memory:');
  t.after(()=>db.close());
  return db;
}
function mock(overrides={}) {
  const hits=[];
  const get=async(url,opts)=>{
    hits.push(url);
    if(Object.hasOwn(overrides,url)) return typeof overrides[url]==='function'?overrides[url](opts):overrides[url];
    if(url===urls.simplify) return [feed('acme')];
    if(url===urls.alumni) return [feed('acme',false)];
    if(url===urls.speedy) return '| <strong>Acme</strong> | Intern | VA | <a href="https://jobs.ashbyhq.com/acme/1">Apply</a> |';
    if(url===urls.directory) return header+row('acme');
    if(url===urls.startups) return [{name:'Acme'}];
    assert.ok(url.startsWith('https://api.ashbyhq.com/posting-api/job-board/'),url);
    return {jobs:[item(url.split('/').at(-1))]};
  };
  return {hits,get,log,pace:0,now:start};
}
const api='https://api.ashbyhq.com/posting-api/job-board/';
test('directory honors CSV quoting and validates the provider, slug, host and open count',()=>{
  const data=header+row('a','"Acme, ""Labs"""')+row('b').replace('ashby,b','lever,b')+
    row('c').replace('ashbyhq.com','ashbyhq.com.invalid')+row('d').replace(',20,',',0,')+
    row('e').replace('hq.com/e','hq.com/other');
  const list=directoryLeads(data);
  assert.deepEqual(list.map(b=>b.company),['Acme, "Labs"']);
  assert.throws(()=>directoryLeads('not,a,directory'));
  assert.throws(()=>directoryLeads(header+'"unterminated'));
  assert.equal(companyKey('A&B, Inc.'),companyKey('A and B, LLC'));
  assert.equal(tenantKey({kind:'workday',slug:'wd1.myworkdaysite.com/recruiting/Foo/Jobs'}),
    tenantKey({kind:'workday',slug:'foo.wd1.myworkdayjobs.com/External'}));
});
test('identify embedded ATS and local employers, preserve inactive leads and ignore hidden links',()=>{
  const rows=internshipLeads([feed('acme',false),{...feed('nope'),is_visible:false},
    {...feed('hid'),url:'http://jobs.ashbyhq.com/x'},
    {...feed('emb'),url:'https://boards.greenhouse.io/embed/job_board?for=va_tech'}],'simplify');
  assert.equal(rows.length,2);
  assert.deepEqual(rows[0].origins,['simplify','virginia','alumni']);
  assert.equal(rows[1].slug,'va_tech');
  const table=tableLeads('| <a href="https://untrusted.example"><strong>Acme</strong></a> | Intern | Reston, VA | <a href="https://jobs.ashbyhq.com/Acme/b">Apply</a> |');
  assert.equal(table[0].company,'Acme');
  assert.equal(combine([...rows,...table]).length,2);
  assert.equal(startupLeads([{name:'Acme LLC'},{name:'No matching board'}],rows).length,1);
});
test('verified leads persist across restarts with all sources and without replacing the catalog',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'radar-discovery-'));
  const file=join(dir,'radar.sqlite');
  let db=new Store(file);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  const r=await discover(db,base,mock());
  assert.equal(r.complete,false);
  assert.equal(r.verified,1);
  assert.equal(r.studentBoards,1);
  assert.deepEqual(r.boards[0].origins.sort(),['alumni','directory','simplify','speedy','startups','virginia']);
  assert.equal(db.registry()[0].origin,'discovery');
  assert.equal(db.catalog().length,0);
  assert.equal(db.priorJobs('ashby:acme').size,0);
  db.close(); db=new Store(file);
  const opts=mock();
  assert.equal((await discover(db,base,opts)).checked,0);
  assert.equal(opts.hits.length,0);
  assert.equal(discoveryStatus(db,base,start).verified,1);
});
test('do not count seeded employers, blocked, disabled, manually registered or aliased boards',async t=>{
  const db=memory(t);
  db.register(board('mine'),'manual',7);
  db.register(board('disabled'),'feed',12);
  db.enable('ashby:disabled',false);
  const cfg={...base,boards:{lever:{seed:'Seed LLC'}},blockedBoards:['ashby:block']};
  const opts=mock({[urls.directory]:header+row('disabled')+row('other','Mine Inc.')+row('seed2','Seed')+row('block')+row('new-acme','Acme Ltd.')});
  const r=await discover(db,cfg,opts);
  assert.equal(r.verified,1);
  assert.equal(r.suppressed,5);
  assert.equal(db.registry().find(r=>r.id==='ashby:mine').minutes,7);
  assert.equal(db.registry().find(r=>r.id==='ashby:disabled').enabled,0);
  assert.deepEqual(opts.hits.filter(x=>x.startsWith(api)),[api+'acme']);
});
test('incomplete, empty and cross-tenant responses cannot verify a board',async()=>{
  for(const jobs of [[],[item('other')],[{...item('acme'),descriptionPlain:'short'}],
    [{...item('acme'),jobUrl:'http://example.org/test'}]]) {
    await assert.rejects(checkBoardLive(board('acme'),async()=>({jobs})));
  }
  const valid=await checkBoardLive(board('acme'),async()=>({jobs:[{...item('acme'),title:'Accountant'}]}));
  assert.equal(valid.student,false);
});
test('retries honor cooldowns, revalidate stale evidence, and never enroll a failed lead',async t=>{
  const db=memory(t);
  const retryAfter=5*3600000;
  const opts=mock({[api+'acme']:()=>{throw Object.assign(Error('busy'),{status:429,retryAfter});}});
  const r=await discover(db,base,opts);
  assert.equal(r.waiting,1);
  assert.equal(db.registry().length,0);
  assert.equal((await discover(db,base,{...opts,now:start+retryAfter-1})).checked,0);
  const when=start+retryAfter;
  assert.equal((await discover(db,base,{...mock(),now:when})).verified,1);
  const future=when+day*base.discovery.recheckDays;
  assert.equal(inventory(db,base,future).summary.verified,0);
  assert.equal((await discover(db,base,{...opts,now:future})).verified,0);
  assert.equal(db.registry().length,1);
});
test('broken directories are isolated, never clear existing employers, and retry on schedule',async t=>{
  const db=memory(t);
  await discover(db,base,mock());
  const failed=mock({[urls.directory]:'<html>error</html>',[urls.speedy]:'malformed'});
  const report=await discover(db,base,{...failed,now:start+day});
  assert.equal(report.sources.filter(r=>r.problem).length,2);
  assert.equal(report.verified,1);
  assert.equal(report.candidates,1);
});
test('watch discovers a past advertiser, fetches once, uses full inventory and alerts only on a new match',async t=>{
  const db=memory(t);
  let jobs=[item('acme'),item('acme','B')];
  const opts=mock({[urls.simplify]:[feed('acme',false)],[api+'acme']:()=>({jobs})});
  const cfg={...base,profiles:{second:{classYear:2}}};
  await scan(db,cfg,opts);
  assert.equal(opts.hits.filter(u=>u===api+'acme').length,1);
  assert.equal(opts.hits.filter(u=>u===urls.simplify).length,1);
  assert.equal(db.registry()[0].selected,1);
  assert.equal(db.catalog().length,2);
  assert.equal(db.listings('second').length,2);
  assert.ok(db.listings().every(j=>!j.pending));
  jobs.push(item('acme','C'));
  await scan(db,cfg,{...opts,now:start+config.discoveredMinutes*60000});
  const alerted=[];
  await deliver(db,job=>alerted.push(job.id),log);
  assert.deepEqual(alerted,['ashby:acme-c']);
  assert.equal((await deliver(db,()=>{},log)).sent,0);
});
test('Firecrawl charges no default calls, requires explicit enablement and observes the daily budget',async t=>{
  const db=memory(t);
  const endpoint='https://api.firecrawl.dev/v2/search';
  const opts=mock({[endpoint]:()=>({success:true,data:{web:[{url:item('searchco').jobUrl},{url:'https://untrusted.example/company'}]}})});
  await discover(db,base,opts);
  assert.ok(!opts.hits.includes(endpoint));
  const cfg={...base,firecrawl:{enabled:true,queries:['query'],resultsPerQuery:5}};
  const enabled={...opts,apiKey:'test'};
  const r=await discover(db,cfg,enabled);
  assert.equal(r.bySource.firecrawl,1);
  await scan(db,cfg,{...enabled,force:true});
  assert.equal(opts.hits.filter(u=>u===endpoint).length,1);
  assert.ok(!opts.hits.some(u=>u.startsWith('https://untrusted.example/')));
});
test('raw feed ETags are isolated by URL and oversized inputs are rejected',async()=>{
  const get=transport({spacing:0,fetcher:async(url,{headers})=>{
    if(headers['If-None-Match']) return new Response(null,{status:304});
    return new Response(JSON.stringify([url]),{headers:{etag:url}});
  }});
  const a='https://raw.githubusercontent.com/test/current',b='https://raw.githubusercontent.com/test/archive';
  assert.deepEqual(await get(a),[a]);
  assert.deepEqual(await get(b),[b]);
  assert.deepEqual(await get(a),[a]);
  await assert.rejects(get('https://raw.githubusercontent.com/test/huge',{maxBytes:4}),/size limit/);
});
test('1,000 synthetic employers hydrate incrementally, stop exactly at both targets and resume idempotently',async t=>{
  const db=memory(t); initialize(db);
  const rows=Array.from({length:1100},(_,i)=>board('firm'+i));
  db.transaction(()=>stage(db,rows,start));
  const opts=mock();
  const first=await discover(db,base,{...opts,target:500,limit:1500});
  assert.equal(first.verified,500);
  assert.equal(first.checked,500);
  const last=await discover(db,base,{...opts,target:1000,limit:1500});
  assert.equal(last.verified,1000);
  assert.equal(last.checked,500);
  assert.equal(db.registry().length,1000);
  assert.equal((await discover(db,base,{...opts,target:1000})).checked,0);
});
test('input limits and single-writer protection',()=>{
  assert.throws(()=>validate({...base,discovery:{...base.discovery,batch:0}}));
  assert.throws(()=>validate({...base,discovery:{...base.discovery,virginia:[['X','https://example.com']]}}));
  const db=new Store(':memory:');
  db.set('pid',process.ppid);
  assert.throws(()=>acquire(db),/already running/);
  release(db);
});
test('only allowlisted career pages can contribute an embedded board, with no off-site traversal',async t=>{
  const db=memory(t);
  const url='https://careers.example.org/engineering';
  const cfg={...base,customHosts:['careers.example.org'],discovery:{...base.discovery,careerPages:[['Firm',url]]}};
  assert.throws(()=>validate({...cfg,customHosts:[]}),/approved/);
  const opts=mock({[url]:'<!-- <a href="https://jobs.lever.co/fake"> --> <iframe src="//jobs.ashbyhq.com/Firm"></iframe><a href="https://untrusted.example/">bad</a>'});
  const report=await discover(db,cfg,opts);
  assert.equal(report.bySource.careers,1);
  assert.ok(report.boards.some(b=>b.id==='ashby:firm'));
  assert.ok(!opts.hits.some(x=>x.includes('untrusted')||x.includes('fake')));
});
test('a new local internship advertiser can replace a low-priority board at capacity',async t=>{
  const db=memory(t);
  const cfg={...base,discovery:{...base.discovery,target:1}};
  const opts=mock({[urls.alumni]:[],[urls.simplify]:[feed('acme',false)],[urls.speedy]:'',[urls.startups]:[]});
  await scan(db,cfg,opts);
  const selected=()=>db.registry().filter(b=>b.selected).map(b=>b.id);
  assert.deepEqual(selected(),['ashby:acme']);
  await scan(db,cfg,{...mock({[urls.simplify]:[feed('newco')]}),now:start+2000000});
  assert.deepEqual(selected(),['ashby:newco']);
  assert.equal(db.listings().filter(b=>b.pending).length,1);
});
test('a disabled discovery section stops auto-enrollment and paid searches',async t=>{
  const db=memory(t);
  const opts=mock();
  await scan(db,{...base,discovery:{...base.discovery,enabled:false},firecrawl:{...config.firecrawl,enabled:true}},opts);
  assert.deepEqual(opts.hits,[urls.simplify]);
  assert.equal(db.registry().length,0);
});
test('a failed recheck retains the last inventory without creating duplicate alerts',async t=>{
  const db=memory(t);
  const cfg={...base,discovery:{...base.discovery,target:1}};
  const options=mock({[urls.simplify]:[feed('acme',false)]});
  await scan(db,cfg,options);
  const down=mock({[urls.simplify]:[feed('acme',false)],[api+'acme']:()=>{throw Error('offline');}});
  await scan(db,cfg,{...down,now:start+14*day+1});
  assert.equal(db.registry().find(r=>r.id==='ashby:acme').selected,1);
  assert.equal(db.catalog().length,1);
  assert.equal(db.listings()[0].pending,0);
  assert.equal(db.listings()[0].stale,true);
});
test('watch rotates through the verified backlog and checks priority boards first',async t=>{
  const db=memory(t);
  initialize(db);
  const rows=Array.from({length:80},(_,i)=>board('company'+i));
  db.transaction(()=>stage(db,rows,start));
  const cfg={...base,boards:{ashby:{first:'First'}},discovery:{...base.discovery,target:80}};
  await discover(db,cfg,{...mock(),limit:100});
  const opts=mock();
  await scan(db,cfg,opts);
  assert.equal(opts.hits.filter(u=>u.startsWith(api))[0],api+'first');
  assert.equal(db.registry().filter(b=>b.good).length,60);
  await scan(db,cfg,{...opts,now:start+30000});
  assert.equal(db.registry().filter(b=>b.good).length,81);
});
