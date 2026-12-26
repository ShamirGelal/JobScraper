import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ingestFeed} from '../src/sources.js';
import {enrichFeed,postingDetails} from '../src/providers/custom.js';
import {transport} from '../src/http.js';

const row={url:'https://jobs.example.com/position/1',company_name:'Example',title:'Hardware Intern',active:true};
const cfg={customHosts:['jobs.example.com'],customDetailBudget:5,firecrawl:{enabled:false}};
test('custom HTML retains nested requirements, ignores unrelated markup and incomplete pages',()=>{
  const text='Build electronics. '.repeat(12);
  const start='<div role="main"><div class="job-description"><div>'+text+'</div><p>Qualifications</p>';
  assert.equal(postingDetails(start),null);
  assert.equal(postingDetails('<article>'+text+'</article>'),null);
  assert.equal(postingDetails(start+'</div></div>').description,text.trim()+'\nQualifications');
});
test('custom HTML follows only bounded same-origin public GET redirects',async()=>{
  let hits=0;
  const get=transport({spacing:0,fetcher:async url=>{
    hits++;
    if(url.endsWith('/new')) return new Response('OK');
    return new Response(null,{status:302,headers:{Location:url.endsWith('/bad')?'https://other.example.com/':'/new'}});
  }});
  assert.equal(await get(row.url,{format:'text',redirects:1}),'OK');
  await assert.rejects(get(row.url+'/bad',{format:'text',redirects:1}),/redirect/);
  await assert.rejects(get(row.url,{format:'text',redirects:1,headers:{Authorization:'secret'}}),/redirect/);
  assert.equal(hits,4);
});
const html='<script type="application/ld+json">'+JSON.stringify({'@type':'JobPosting',
  description:'<p>Requirements</p><p>Expected graduation 2029</p>',datePosted:'2026-12-22'})+'</script>';

test('prefer the full job body over short metadata, reject unrelated and commented HTML',()=>{
  const text='Design circuits and write firmware. '.repeat(9);
  const full='<section itemprop="description"><div>'+text+'</div></section>';
  assert.equal(postingDetails(html+full).description,text.trim());
  assert.equal(postingDetails('<!--'+full+'-->'),null);
  const graph={'@graph':[{'@type':'JobPosting',description:{}},
    {'@type':'https://schema.org/JobPosting',description:text,jobLocation:[null,{address:'Reston, VA'}]}]};
  const details=postingDetails('<script type="application/ld+json">'+JSON.stringify(graph)+';</script>');
  assert.deepEqual(details.locations,['Reston, VA']);
  assert.equal(details.description,text.trim());
});

test('new public leads receive the limited detail budget before older leads',async()=>{
  const jobs=ingestFeed([{...row,date_posted:100},{...row,url:row.url+'b',date_posted:200}]);
  const data=await enrichFeed(jobs,{...cfg,customDetailBudget:1},async()=>html,new Map(),1000);
  assert.equal(data.jobs[0].description,null);
  assert.ok(data.jobs[1].description);
});

test('custom employer enrichment uses an explicit host allowlist, caches complete descriptions and never pays by default',async()=>{
  const input=[row,{...row,url:'https://other.example.com/jobs/2'}];
  const get=async url=>{assert.equal(url,row.url);return html;};
  const first=await enrichFeed(ingestFeed(input),cfg,get,new Map(),1000,'private');
  assert.equal(first.customDescribed,1);
  assert.equal(first.jobs[0].description,'Requirements\nExpected graduation 2029');
  assert.equal(first.jobs[1].description,null);
  const prior=new Map(first.jobs.map(j=>[j.id,j]));
  const next=await enrichFeed(ingestFeed(input),cfg,()=>assert.fail('cached'),prior,5000);
  assert.equal(next.customChecked,0);
  assert.equal(next.jobs[0].description,first.jobs[0].description);
});

test('custom site failures retain leads, obey cooldown, require a separate Firecrawl budget',async()=>{
  const input=[row,{...row,url:row.url+'b'}];
  let calls=0;
  const get=async(url,opts)=>{
    if(url==='https://api.firecrawl.dev/v2/scrape') {
      calls++;
      assert.equal(opts.headers.Authorization,'Bearer secret');
      return {success:true,data:{html}};
    }
    return 'no structured data';
  };
  const disabled=await enrichFeed(ingestFeed(input),cfg,get,new Map(),1000,'secret');
  assert.equal(calls,0);
  assert.equal(disabled.jobs.length,2);
  const prior=new Map(disabled.jobs.map(j=>[j.id,j]));
  const retry=await enrichFeed(ingestFeed(input),cfg,get,prior,3000,'secret');
  assert.equal(retry.customChecked,0);
  const enabled={...cfg,firecrawl:{enabled:true,customDetailBudget:1}};
  const result=await enrichFeed(ingestFeed(input),enabled,get,prior,86402000,'secret');
  assert.equal(result.customDescribed,1);
  assert.equal(calls,1);
});
