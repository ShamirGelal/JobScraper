import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {match,geography} from '../src/match.js';
import {jobKey, boardFromURL, simplify, pullBoard,firecrawl} from '../src/sources.js';
import {render} from '../src/dashboard.js';

const c=JSON.parse(readFileSync(new URL('../config.json',import.meta.url)));
const now=Date.UTC(2026,11,23);
const role=(title,description='',overrides={})=>match({title,locations:['McLean, VA'],description,...overrides},c,now);

test('covers nationwide roles, every term, early programs and ambiguous dates',()=>{
  assert.equal(role('Firmware Co-op — Spring 2027').area,'Embedded');
  assert.equal(role('NVIDIA Ignite Program').area,'Early talent');
  assert.ok(role('Software Engineering Intern (Summer 2027)').preferred);
  assert.equal(role('Robotics Internship').term,'Term unspecified');
  assert.ok(role('Quantitative Developer Intern, Fall 2027'));
  assert.ok(role('FPGA Hardware Engineer','',{type:'Intern'}));
  assert.equal(role('Software Engineering Intern Summer 2026'),null);
  assert.ok(role('Intern, Computer Vision','Open to freshmen and sophomores.').early);
  assert.ok(role('Intern, Computer Engineering','U.S. citizenship required.').flags.includes('Check work restrictions'));
});
test('excludes unrelated roles and strict class, degree and graduation conflicts',()=>{
  for(const title of ['Software Engineer','AI Product Manager Intern','Internal Software Engineer','Business Development Intern',
    'ML Intern - PhD','Marketing Intern','Software Engineer, Internship Mentor - PhD'])
    assert.equal(role(title),null,title);
  assert.equal(role('Embedded Intern','Must be a junior or senior.'),null);
  assert.equal(role('Software Intern','Expected graduation date between December 2027 and June 2028.'),null);
  assert.equal(role('Software Intern','Must graduate in 2028.'),null);
  assert.equal(role('Software Intern','Class of 2028.'),null);
  assert.equal(role('Software Intern','Expected graduation date: May 2028.'),null);
  assert.ok(role('Software Intern','Expected graduation date: May 2028 or later.'));
  assert.equal(role('ML Intern','',{degrees:["Master's","PhD"]}),null);
  assert.ok(role('Software Intern','Graduating between May 2028 and December 2029.'));
  assert.ok(role('Software Intern','Junior standing preferred. Summer 2027.'));
  assert.ok(role('Hardware Intern','Pursuing a bachelor’s, master’s, or PhD.'));
});
test('US location checks include SF, preserve mixed locations, flag unspecified remote',()=>{
  for(const places of [['SF'],['Austin, TX'],['Toronto, ON, Canada','NYC'],['Seattle, Washington'],['Remote in USA']])
    assert.ok(geography(places),String(places));
  for(const places of [['London, UK'],['Toronto, Canada'],['Remote in Canada'],['Bengaluru, India'],['Sydney, Australia']])
    assert.equal(geography(places),null,String(places));
  assert.ok(geography(['Remote']).unknown);
  assert.ok(geography(['Washington, D.C.']).nearby);
  assert.equal(geography(['Morgantown, West Virginia']).nearby,false);
});
test('identity keeps meaningful query ids and merges common tracking and application links',()=>{
  assert.equal(jobKey('https://job-boards.greenhouse.io/co/jobs/555?gh_src=text'),jobKey('https://co.com/job?gh_jid=555'));
  assert.equal(jobKey('https://jobs.lever.co/abc/123/apply'),jobKey('https://jobs.lever.co/abc/123?utm_source=other'));
  assert.equal(jobKey('https://x.com/job?j=2&utm_medium=gh'),jobKey('https://x.com/job?j=2'));
  assert.notEqual(jobKey('https://x.com/job?j=2'),jobKey('https://x.com/job?j=1'));
  assert.equal(boardFromURL('https://jobs.lever.co.bad.test/evil/jobs/1'),null);
  assert.equal(jobKey('javascript:alert(1)'),null);
});
test('feed ignores inactive and hidden jobs, can discover a board from a past internship',()=>{
  const j={active:true,company_name:'Acme',title:'Data Science Intern',locations:['New York, NY'],url:'https://jobs.ashbyhq.com/acme/xyz',date_posted:1780000000};
  const result=simplify([j,{...j,active:false,url:'https://jobs.lever.co/other/1'},{...j,is_visible:false}],c,now);
  assert.equal(result.jobs.length,1);
  assert.equal(result.boards.length,2);
  assert.throws(()=>simplify([],c,now));
});
test('Greenhouse fetches, caches and rechecks relevant details without relabeling update time',async()=>{
  const board={kind:'greenhouse',slug:'acme',company:'Acme'};
  let calls=0,updated='one';
  const get=async url=> {
    if (url.endsWith('/jobs')) return {jobs:[{id:8,updated_at:updated,title:'Embedded Intern',location:{name:'Reston, VA'},absolute_url:'https://company.test/job/8'}]};
    calls++;
    return {content:updated==='one'?'&lt;p&gt;Undergraduates welcome&lt;/p&gt;':'Must graduate in 2028'};
  };
  const result=await pullBoard(board,c,get,{},now);
  assert.equal(result.jobs[0].posted,null);
  await pullBoard(board,c,get,result.details,now);
  assert.equal(calls,1);
  updated='two';
  assert.equal((await pullBoard(board,c,get,result.details,now)).jobs.length,0);
  assert.equal(calls,2);
});
test('Lever pagination includes listings beyond page one',async()=>{
  const rows=Array.from({length:101},(_,i)=>({id:i,text:'Software Intern',hostedUrl:'https://jobs.lever.co/acme/'+i,categories:{location:'Phoenix, AZ'}}));
  const get=async u=>rows.slice(Number(new URL(u).searchParams.get('skip'))).slice(0,100);
  const result=await pullBoard({kind:'lever',slug:'acme',company:'Acme'},c,get,{},now);
  assert.equal(result.jobs.length,101);
});
test('Ashby skips unlisted jobs and includes secondary US locations',async()=>{
  const j={title:'Embedded Engineer',employmentType:'Intern',location:'Canada',secondaryLocations:[{location:'Herndon, VA'}],jobUrl:'https://jobs.ashbyhq.com/acme/z',isRemote:true};
  const result=await pullBoard({kind:'ashby',slug:'acme',company:'Acme'},c,async()=>({jobs:[j,{...j,isListed:false}]}),{},now);
  assert.equal(result.jobs.length,1);
  assert.ok(result.jobs[0].nearby&&result.jobs[0].remote);
});
test('Firecrawl results can add supported employers only',async()=>{
  const boards=await firecrawl('software intern',c,'demo',async(url,options)=>{
    assert.equal(url,'https://api.firecrawl.dev/v2/search');
    assert.equal(options.headers.Authorization,'Bearer demo');
    return {success:true,data:{web:[{url:'https://job-boards.greenhouse.io/acme/jobs/100'},{url:'https://evil.test/other'}]}};
  });
  assert.deepEqual(boards,[{kind:'greenhouse',slug:'acme',company:'acme'}]);
});
test('dashboard treats job text as data and links only to HTTPS',()=>{
  const page=render({jobs:[{title:'</script><script>bad()</script>',url:'https://example.org/jobs'},{url:'javascript:alert(1)'}]});
  assert.ok(!page.includes('<script>bad()'));
  assert.ok(!page.includes('javascript:alert'));
  assert.doesNotThrow(()=>new Function(page.split('<script>')[1].split('</script>')[0]));
});
