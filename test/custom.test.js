import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ingestFeed} from '../src/sources.js';
import {enrichFeed} from '../src/providers/custom.js';

const row={url:'https://jobs.example.com/position/1',company_name:'Example',title:'Hardware Intern',active:true};
const cfg={customHosts:['jobs.example.com'],customDetailBudget:5,firecrawl:{enabled:false}};
const html='<script type="application/ld+json">'+JSON.stringify({'@type':'JobPosting',
  description:'<p>Requirements</p><p>Expected graduation 2029</p>',datePosted:'2026-12-22'})+'</script>';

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
