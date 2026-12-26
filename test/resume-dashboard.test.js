import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {render} from '../src/dashboard.js';

// Run the actual embedded dashboard script without installing a browser or a DOM package.
function openDashboard(jobs,{sample=false,saved=null}={}){
  const html=render({jobs,sources:[],preferred:'Summer 2027',sample});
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
    location:{pathname:'/matches.html'},
    sessionStorage:{getItem:()=>JSON.stringify(saved),setItem:()=>{}}
  });
  const change=(key,value)=>{elements[key].value=value;elements[key].oninput()};
  return {html,elements,change,rows:()=>elements.list.children.map(item=>item.text)};
}

const job={title:'Engineering Intern',company:'Acme',term:'Summer 2027',locations:[],flags:[],
  eligibility:'compatible',area:'Software',url:'https://example.com/job',priority:10};
const fit={score:85,coverage:'description',matched:['Python'],missing:['C++'],
  components:[{label:'Technical skills',weight:35,score:50,matched:['Python'],missing:['C++']}]};

test('fit and evidence controls combine with eligibility while priority remains the default',()=>{
  const {elements,change,rows}=openDashboard([
    job,
    {...job,company:'Beta',priority:3,resume:{...fit,score:0}},
    {...job,company:'Gamma',priority:2,resume:{...fit,score:50,coverage:'limited'}},
    {...job,company:'Delta',priority:1,eligibility:'review',resume:fit}
  ]);
  assert.equal(elements.fit.hidden,false);
  assert.equal(elements.evidence.hidden,false);
  assert.match(rows()[0],/Acme/);
  change('sort','fit');
  assert.deepEqual(rows().map(s=>s.match(/Acme|Beta|Gamma|Delta/)[0]),['Delta','Gamma','Beta','Acme']);
  assert.match(rows()[1],/Limited evidence/);
  assert.match(rows()[2],/Résumé fit 0\/100/);
  change('fit','50');
  assert.equal(rows().length,2);
  change('evidence','description');
  assert.equal(rows().length,1);
  assert.match(rows()[0],/Delta.*Needs review/);
  change('eligibility','compatible');
  assert.match(elements.results.textContent,/0 of 0/);
  change('evidence','limited');
  assert.match(rows()[0],/Gamma/);
});

test('expandable fit evidence shows weights and treats keyword text as data',()=>{
  const unsafe='</script><script>alert(1)</script>';
  const {html,elements}=openDashboard([{...job,resume:{...fit,matched:[unsafe]}}]);
  assert.ok(!html.includes(unsafe));
  const details=elements.list.children[0].children.find(node=>node.tag==='details');
  assert.equal(details.children[0].tag,'summary');
  assert.ok(details.children[0].text.includes(unsafe));
  assert.match(details.text,/Technical skills.*35% weight.*50\/100.*Matched · Python.*Unmatched · C\+\+/);
});

test('fit filters persist for scored listings and reset on unscored or preview listings',()=>{
  const saved={q:'',fit:'85',evidence:'description',sort:'fit'};
  const scored=openDashboard([job,{...job,company:'Beta',resume:fit}],{saved});
  assert.equal(scored.elements.sort.value,'fit');
  assert.equal(scored.rows().length,1);
  assert.match(scored.rows()[0],/Beta/);
  for(const sample of [false,true]){
    const {elements,rows}=openDashboard([sample?{...job,resume:fit}:job],{sample,saved});
    assert.equal(elements.fit.hidden,true);
    assert.equal(elements.evidence.hidden,true);
    assert.equal(elements.sort.value,'priority');
    assert.match(rows()[0],/Acme/);
    assert.doesNotMatch(rows()[0],/Résumé fit/);
  }
});
