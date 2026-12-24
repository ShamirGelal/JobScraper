import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boardFromURL,jobKey} from '../src/identity.js';
import {boardURL,harvest} from '../src/providers/index.js';
import {pages} from '../src/providers/pages.js';
import {retryDelay,transport} from '../src/http.js';
import {verifyPlatforms} from '../scripts/validate.js';

const board=(kind,slug)=>({kind,slug,company:'Example'});
const workday=board('workday','icf.wd5.myworkdayjobs.com/ICFExternal_Career_Site');
const oracle=board('oracle','edix.fa.us2.oraclecloud.com/CX_1');
const icims=board('icims','careers-gdms.icims.com');
const smart=board('smartrecruiters','LLNL');
const row=n=>({title:'Software Intern '+n,externalPath:'/job/VA/Intern_R'+n,locationsText:'VA',postedOn:'Posted Today'});
const html='<p>Core &amp; logic</p><p>Eligibility</p>';
const expected='Core & logic\nEligibility';

test('branded iCIMS boards paginate public JSON, retain descriptions and agree with feed IDs',async()=>{
  const b=board('icims','careers.jhuapl.edu');
  const data=await harvest(b,async url=>{
    const u=new URL(url);
    assert.equal(u.pathname,'/api/jobs');
    const id=u.searchParams.get('page');
    assert.equal(u.searchParams.get('limit'),'100');
    return {totalCount:2,jobs:[{data:{req_id:id,slug:'unused',title:'Software Intern',description:html}}]};
  });
  assert.equal(data.jobs.length,2);
  assert.equal(data.jobs[0].description,expected);
  assert.equal(data.jobs[1].id,jobKey('https://careers.jhuapl.edu/jobs/2?lang=en-us&icims=1'));
  assert.equal(boardFromURL('https://example.com/jobs/2?icims=1'),null);
  await assert.rejects(harvest(b,async()=>({jobs:[]})),/Unrecognized/);
});
test('live acceptance requires both 50 employers and a successful posting per provider',()=>{
  const config={boards:{workday:{a:'A'},icims:{b:'B'}},blockedBoards:[]};
  const ok={employers:51,providers:{workday:50,icims:1}};
  verifyPlatforms(ok,config);
  assert.throws(()=>verifyPlatforms({...ok,employers:49},config),/50 verified/);
  assert.throws(()=>verifyPlatforms({...ok,providers:{workday:51}},config),/icims/);
});

test('Workday paginates both searches, unifies requisitions and fetches multiple locations',async()=>{
  const calls=[];
  const result=await harvest(workday,async(url,options)=>{
    if(options) {
      assert.equal(options.method,'POST');
      const {offset,searchText,limit}=JSON.parse(options.body);
      assert.equal(limit,20);
      calls.push([offset,searchText]);
      return {total:offset?0:2,jobPostings:[row(offset)]};
    }
    assert.match(url,/wday\/cxs\/icf\/ICFExternal_Career_Site\/job\/VA\/Intern_R[01]$/);
    return {jobPostingInfo:{jobDescription:html,location:'Reston, VA',additionalLocations:[{location:'Tysons, VA'}]}};
  });
  assert.deepEqual(calls,[[0,'intern'],[1,'intern'],[0,'co-op'],[1,'co-op']]);
  assert.equal(result.jobs.length,2);
  const j=result.jobs[0];
  assert.deepEqual(j.locations,['Reston, VA','Tysons, VA']);
  assert.equal(j.description,expected);
  assert.equal(j.postedAt,null);
  assert.equal(j.id,jobKey('https://icf.wd5.myworkdayjobs.com/en-US/ICFExternal_Career_Site/job/New-title_R0?source=abc'));
});

test('Oracle retains site, secondary locations, responsibilities and full qualifications',async()=>{
  const res=await harvest(oracle,async url=>{
    if(url.includes('RequisitionDetails')) return {Id:17,ExternalDescriptionStr:html,
      ExternalResponsibilitiesStr:'<p>Build software</p>',ExternalQualificationsStr:'C++'};
    assert.ok(url.includes('siteNumber=CX_1'));
    return {items:[{SiteNumber:'CX_1',TotalJobsCount:1,requisitionList:[
      {Id:17,Title:'Embedded Intern',PrimaryLocation:'Herndon, VA',secondaryLocations:[{Name:'Austin, TX'}]}]}]};
  });
  assert.equal(res.jobs[0].description,expected+'\nBuild software\nC++');
  assert.equal(res.jobs[0].externalId,'17');
  assert.deepEqual(res.jobs[0].locations,['Herndon, VA','Austin, TX']);
  await assert.rejects(harvest(oracle,async()=>({items:[{SiteNumber:'CX_2',TotalJobsCount:0}]})),/Wrong Oracle/);
});

test('Workday rejects changing totals and never mistakes relative dates for publication times',async()=>{
  await assert.rejects(harvest(workday,async (_,options)=>{
    const {offset}=JSON.parse(options.body);
    return {total:offset?3:2,jobPostings:[row(offset)]};
  }),/changed/);
  await assert.rejects(harvest(workday,async()=>({total:1,jobPostings:[{...row(1),externalPath:'/job/../bad'}]})),/path/);
  const res=await harvest(workday,async(_,options)=>options?{total:1,jobPostings:[row(1)]}:
    {jobPostingInfo:{title:'Software Engineering Intern',jobDescription:html,startDate:'2026-12-24'}});
  assert.equal(res.jobs[0].postedAt,'2026-12-24T00:00:00.000Z');
  assert.equal(res.jobs[0].precisePublication,false);
  assert.equal(res.jobs[0].title,'Software Engineering Intern');
});

test('Workday shared recruiting URLs include the tenant and keep the original identity',async()=>{
  const url='https://wd3.myworkdaysite.com/recruiting/magna/Magna/job/MI/Intern_R1';
  const b=boardFromURL(url,'Example');
  assert.equal(boardURL(b),'https://wd3.myworkdaysite.com/wday/cxs/magna/Magna/jobs');
  assert.equal(jobKey(url),jobKey('https://magna.wd3.myworkdayjobs.com/Magna/job/MI/Intern_R1/apply'));
  assert.equal(boardFromURL('https://wd3.myworkdaysite.com/recruiting/magna'),null);
  const result=await harvest(b,async(url,opts)=>opts?{total:1,jobPostings:[row(1)]}:
    {jobPostingInfo:{jobDescription:html}});
  assert.equal(result.jobs[0].id,jobKey(url));
});
test('Workday never switches endpoints on throttling',async()=>{
  const b=board('workday','avav.wd1.myworkdayjobs.com/avav');
  const requests=[];
  await assert.rejects(harvest(b,async url=>{
    requests.push(url);
    throw Object.assign(Error('Too many requests'),{status:429,retryAfter:60000});
  }),e=>e.retryAfter===60000);
  assert.deepEqual(requests,[boardURL(b)]);
});

test('iCIMS reads HTML pagination and structured details, rejects interstitials',async()=>{
  const res=await harvest(icims,async url=>{
    if(!url.includes('/jobs/search')) return '<script type="application/ld+json">'+JSON.stringify({
      '@graph':[{'@type':'JobPosting',title:'Hardware Intern',description:html,datePosted:'2026-10-11T00:00:00Z',
        jobLocation:{address:{addressLocality:'Tempe',addressRegion:'AZ',addressCountry:'US'}},
        baseSalary:{currency:'USD',value:{minValue:20,maxValue:31,unitText:'HOUR'}}}]
    })+'</script>';
    const page=Number(new URL(url).searchParams.get('pr'));
    return '<a href="/jobs/'+(100+page)+'/hardware/job?source=feed"><span>Job Title</span> Hardware Intern</a> Page '+(page+1)+' of 2';
  });
  assert.equal(res.jobs.length,2);
  const j=res.jobs[1];
  assert.equal(j.id,'icims:careers-gdms.icims.com:101');
  assert.equal(j.description,expected);
  assert.equal(j.salaryMax,31);
  assert.deepEqual(j.locations,['Tempe, AZ, US']);
  await assert.rejects(harvest(icims,async()=>'<h1>Temporarily unavailable</h1>'),/Unrecognized/);
  await assert.rejects(harvest(icims,async()=>'<a href="/jobs/7/job">Test Intern</a> Page 3 of 3'),/page number/);
});

test('SmartRecruiters keeps the public application URL, release date, employment type and all sections',async()=>{
  const data=await harvest(smart,async url=>url.endsWith('/600')?
    {applyUrl:'https://example.com/apply',jobAd:{sections:{jobDescription:{text:html},qualifications:{text:'Python'}}}}:
    {totalFound:1,content:[{id:'600',name:'Research',location:{remote:true,fullLocation:'USA'},
       typeOfEmployment:{label:'Internship'},releasedDate:'2026-10-11T00:00:00Z'}]});
  const j=data.jobs[0];
  assert.equal(j.applicationUrl,'https://example.com/apply');
  assert.equal(j.employmentType,'Internship');
  assert.equal(j.description,expected+'\nPython');
  assert.equal(j.remote,true);
  assert.equal(j.postedAt,'2026-10-11T00:00:00.000Z');
});

test('iCIMS HTML preserves requirements after nested elements without duplicating sections',async()=>{
  const html='<section class="iCIMS_JobContent"><div class="iCIMS_JobSection"><div>Overview</div>'+
    '<p>Write code</p></div><div class="iCIMS_JobSection">Qualifications</div>Must graduate in 2028.</section>';
  const listing='<a href="/jobs/30/example/job">Software Intern</a>';
  const data=await harvest(icims,async url=>url.includes('/search')?listing:html);
  assert.equal(data.jobs[0].description,'Overview\nWrite code\nQualifications\nMust graduate in 2028.');
  await assert.rejects(harvest(icims,async()=>'<h1>Our careers site is unavailable</h1>'),/Unrecognized/);
});

test('new and never attempted details take precedence, revisions refresh, 429 interrupts safely',async()=>{
  const records=[row(1),row(2)];
  const get=async(url,options)=>options?{total:records.length,jobPostings:records}:
    {jobPostingInfo:{jobDescription:html}};
  const first=await harvest(workday,get,{now:10,budget:1});
  assert.equal(first.missingDetails,1);
  records.push(row(3));
  const previous=new Map(first.jobs.map(j=>[j.id,j]));
  const next=await harvest(workday,get,{now:20,budget:1,previous});
  assert.equal(next.jobs[0].detailsAt,10);
  assert.equal(next.jobs[2].detailsAt,20);
  records[0].postedOn='Changed';
  await assert.rejects(harvest(workday,async(url,opt)=>{
    if(!opt) throw Object.assign(Error('Limited'),{status:429});
    return get(url,opt);
  },{previous}),/Limited/);
});

test('pagination rejects partial, repeated, changing or oversized result sets',async()=>{
  const opts={size:1,identity:r=>r.id,limit:2};
  await assert.rejects(pages(async()=>({rows:[],total:1}),opts),/Incomplete/);
  await assert.rejects(pages(async()=>({rows:[{id:'a'}]}),opts),/Repeated/);
  await assert.rejects(pages(async n=>({rows:[{id:n+1}],total:2+n}),opts),/changed/);
  await assert.rejects(pages(async n=>({rows:[{id:n+1}]}),opts),/safety/);
});

test('discovered sources stay on configured ATS domains and IDs are scoped to the board',()=>{
  for(const b of [icims,workday,smart,oracle]) assert.ok(boardURL(b).startsWith('https://'));
  for(const url of ['https://evilicims.com/jobs/1/job','https://jobs.icims.com.example.com','http://jobs.lever.co/abc',
    'https://user:pass@jobs.lever.co/abc','https://jobs.lever.co/%2F..']) assert.equal(boardFromURL(url),null);
  assert.notEqual(jobKey('https://a.icims.com/jobs/1/job'),jobKey('https://b.icims.com/jobs/1/job'));
  assert.throws(()=>boardURL(board('workday','example.org/foo')),/Invalid/);
});

test('HTTP respects date and seconds Retry-After and shares cooling across requests on one host',async()=>{
  assert.equal(retryDelay('10'),10000);
  assert.equal(retryDelay('Thu, 01 Jan 1970 00:01:00 GMT',1000),59000);
  let calls=0;
  const get=transport({spacing:0,fetcher:async()=>{
    calls++;
    return new Response('Busy',{status:429,headers:{'Retry-After':'60'}});
  }});
  await assert.rejects(get('https://test.example/1'),e=>e.status===429&&e.retryAfter===60000);
  await assert.rejects(get('https://test.example/2'),/cooldown/);
  assert.equal(calls,1);
});
