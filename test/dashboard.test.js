import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {render} from '../src/dashboard.js';
import {startNotifications} from '../src/notifications.js';
import {Store} from '../src/store.js';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {deliver,scan} from '../src/scan.js';
import config from '../config.json' with {type:'json'};

// Run the actual embedded dashboard script without installing a browser or a DOM package.
function openDashboard(jobs,{sample=false,saved=null,notifications,request}={}){
  const html=render({jobs,sources:[],preferred:'Summer 2027',sample,notifications});
  class Element {
    children=[]; options=[]; style={}; textContent=''; value='';
    constructor(tag){this.tag=tag}
    add(option){this.options.push(option)}
    append(...nodes){this.children.push(...nodes)}
    replaceChildren(...nodes){this.children=nodes}
    setAttribute(key,value){this[key]=value}
    get text(){return this.textContent+this.children.map(child=>child.text).join(' ')}
  }
  const elements={};
  for(const [tag,id] of html.matchAll(/<[^>]* id="([^"]+)"[^>]*>/g)){
    const node=elements[id]=new Element(tag);
    node.hidden=tag.includes(' hidden');
  }
  for(const [,id,body] of html.matchAll(/<select id="([^"]+)"[^>]*>(.*?)<\/select>/g)){
    for(const [,value] of body.matchAll(/<option value="([^"]*)">/g))elements[id].add({value});
    elements[id].value=elements[id].options[0].value;
  }
  runInNewContext(html.split('<script>')[1].split('</script>')[0],{
    document:{getElementById:id=>elements[id],createElement:tag=>new Element(tag)},
    Option:class {constructor(text,value){this.text=text;this.value=value}},
    location:{pathname:'/matches.html'},window:{addEventListener(){}},fetch:request,AbortSignal,
    sessionStorage:{getItem:()=>JSON.stringify(saved),setItem:()=>{}}
  });
  const change=(key,value)=>{elements[key].value=value;elements[key].oninput()};
  return {html,elements,change,rows:()=>elements.list.children.map(item=>item.text)};
}

const job={title:'Engineering Intern',company:'Acme',term:'Summer 2027',locations:[],flags:[],
  eligibility:'compatible',area:'Software',url:'https://example.com/job',priority:10};

test('newest postings beat discovery time and priority, including feed and missing dates',()=>{
  const {rows,change,elements,html}=openDashboard([
    {...job,company:'Undated',seen:8},
    {...job,company:'Invalid',posted:'invalid',seen:6},
    {...job,company:'Start',dateLabel:'Workday start date',posted:'2027-05-01',seen:7},
    {...job,company:'Old',posted:'2026-12-01',seen:9,priority:99},
    {...job,company:'Feed',posted:'2026-12-20',seen:5,dateLabel:'Feed date'},
    {...job,company:'Latest',postedAt:'2026-12-21T02:00:00Z',priority:0,seen:1},
    {...job,company:'Tied',posted:'2026-12-20',seen:3}
  ],{saved:{sort:'fit'}});
  assert.equal(elements.sort.value,'date');
  assert.doesNotMatch(html,/fitScore|Unscored|Limited evidence|Best résumé fit/);
  const expected=['Latest','Feed','Tied','Old','Undated','Start','Invalid'];
  rows().forEach((text,i)=>assert.ok(text.includes(expected[i]),text));
  change('sort','priority');
  assert.match(rows()[0],/Old/);
  change('sort','date');
  assert.match(rows()[0],/Latest/);
  change('q','Feed');
  assert.equal(rows().length,1);
});

test('notification switch persists, clears pending alerts and never replays muted openings',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'radar-notices-'));
  const path=join(dir,'test.sqlite');
  let db=new Store(path);
  let controls=await startNotifications(db);
  t.after(()=>{controls.close();db.close();rmSync(dir,{recursive:true,force:true});});
  const jobs=[];
  const cfg={...config,discovery:undefined,boards:{ashby:{example:'Example'}}};
  let now=Date.UTC(2026,11,25);
  const poll=()=>scan(db,cfg,{directOnly:true,force:true,log:()=>{},pace:0,get:async()=>({jobs}),now:now++});
  const add=n=>jobs.push({jobUrl:'https://jobs.ashbyhq.com/example/'+n,title:'Software Intern '+n,
    location:'Reston, VA',descriptionPlain:'Class of 2029.'});
  await poll();
  add(1);
  await poll();
  assert.equal(db.listings()[0].pending,1);
  const {endpoint,key}=controls;
  for(const headers of [{Origin:'null'},{Origin:'https://example.org','X-Radar-Key':key}]){
    assert.equal((await fetch(endpoint+'/off',{method:'PUT',headers})).status,403);
  }
  assert.ok(db.notificationsEnabled());
  const preflight=await fetch(endpoint+'/off',{method:'OPTIONS',headers:{Origin:'null'}});
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get('access-control-allow-origin'),'null');
  async function button(){
    let loaded;
    const initial=new Promise(resolve=>{loaded=resolve;});
    const request=async(url,opts)=>{
      const res=await fetch(url,{...opts,headers:{...opts.headers,Origin:'null'}});
      const body=await res.json();
      loaded();
      return {ok:res.ok,json:()=>body};
    };
    const {elements}=openDashboard([],{notifications:{...controls,enabled:db.notificationsEnabled()},request});
    await initial;
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(elements.notifications.disabled,false);
    return elements.notifications;
  }
  const off=await button();
  await off.onclick();
  assert.equal(off.textContent,'Notifications off');
  assert.equal(db.listings()[0].pending,0);
  controls.close();
  db.close();
  db=new Store(path);
  controls=await startNotifications(db);
  assert.equal(db.notificationsEnabled(),false);
  add(2);
  await poll();
  assert.equal(db.listings().length,2);
  const sent=[];
  const notify=j=>sent.push(j.title);
  await deliver(db,notify);
  assert.deepEqual(sent,[]);
  const on=await button();
  await on.onclick();
  assert.equal(on.textContent,'Notifications on');
  add(3);
  await poll();
  await deliver(db,notify);
  assert.deepEqual(sent,['Software Intern 3']);
});
