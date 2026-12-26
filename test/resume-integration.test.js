import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadRanker,readResume,importResume,createRanker} from '../src/resume.js';
import {Store} from '../src/store.js';
import {scan,deliver} from '../src/scan.js';
import {dashboard} from '../src/dashboard.js';
import defaults from '../config.json' with {type:'json'};

function directory(t) {
  const dir=mkdtempSync(join(tmpdir(),'radar-resume-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}
const applicant={skills:['Python','Flask'],projects:['Flask at PrivateExample'],interests:['SWE']};
const config={...defaults,boards:{ashby:{example:'Example'}},discovery:undefined,priorityBoards:[]};
const posting={jobUrl:'https://jobs.ashbyhq.com/example/123',title:'Software Intern',location:'Reston, VA',
  descriptionPlain:'Build a private-service in Python and Flask. Class of 2029.'};

test('import ignores contact headers, LaTeX preambles, commented work and unrelated sections',()=>{
  const tex=['Jane Python','\\section{Education}', 'B.S. in ECE','\\section{Experience}',
    '% Undocumented Rust project','\\resumeItem{Built a \\textbf{React} app.}',
    '\\section{Projects}','\\textbf{JavaScript} and C++','\\section{Technical Skills}',
    'Java, C\\#, Python','\\section{Other}','Go'].join('\n');
  assert.deepEqual(importResume(tex),{education:["Bachelor's",'Electrical engineering','Computer engineering'],
    skills:['Java','C#','Python'],experience:['React'],projects:['JavaScript','C++'],interests:[]});
  const text=importResume('Rust\r\n## Work Experience\r\nPython\nSkills:\nSQL\nCareer interests\nRobotics');
  assert.deepEqual(text,{experience:['Python'],skills:['SQL'],education:[],projects:[],interests:['Robotics']});
  assert.throws(()=>importResume('Name\nNo headings here'),/headings/);
});

test('missing or malformed private files disable scoring without leaking input',t=>{
  const path=join(directory(t),'resume.json');
  const warnings=[];
  const load=()=>loadRanker(path,line=>warnings.push(line));
  assert.equal(load(),null);
  assert.deepEqual(warnings,[]);
  for(const data of ['{"skills":PrivateExample','{"skills":"Python"}','{"apiKey":"PrivateExample"}',
    '{"skills":[1]}','{"skills":["  "]}','{}','[]','{"skills":["PrivateExample"]}',' '.repeat(262145)]) {
    writeFileSync(path,data);
    assert.throws(()=>readResume(path));
    assert.equal(load(),null);
  }
  assert.equal(warnings.length,9);
  assert.doesNotMatch(warnings.join(' '),/PrivateExample/);
  writeFileSync(path,'\uFEFF'+JSON.stringify(applicant));
  assert.deepEqual(readResume(path),applicant);
});

test('cached scores track title, description, degree tags and profile without cross-contamination',()=>{
  const rank=createRanker({...applicant,education:['Computer science']});
  const job={id:'same',title:'Software Intern',description:'Python and Flask'};
  const initial=rank(job);
  assert.equal(rank({...job}),initial);
  assert.ok(rank({...job,title:'Hardware Intern'}).score<initial.score);
  assert.ok(rank({...job,description:'C++ and Rust'}).score<initial.score);
  assert.ok(rank({...job,degrees:['Computer science']}).score>initial.score);
  assert.equal(createRanker({skills:['SQL']})(job).score,0);
});

test('alerts deliver first, excluded jobs stay excluded, and scoring never writes back to shared records',async t=>{
  const store=new Store(':memory:');
  t.after(()=>store.close());
  const jobs=[];
  const options={directOnly:true,force:true,log:()=>{},pace:0,get:async()=>({jobs}),now:Date.UTC(2026,11,26)};
  await scan(store,config,options);
  jobs.push(posting,{...posting,jobUrl:posting.jobUrl+'4',descriptionPlain:'Python and Flask. Class of 2028.'});
  await scan(store,config,{...options,now:options.now+1});
  const order=[];
  const score=createRanker(applicant);
  const rank=job=>{order.push('score');return score(job);};
  const send=job=>{
    assert.ok(!('description' in job) && !('resume' in job));
    order.push('alert');
  };
  assert.deepEqual(await deliver(store,send),{sent:1,remaining:0});
  const file=join(directory(t),'dashboard.html');
  const rows=dashboard(store,file,config,{rank});
  assert.deepEqual(order,['alert','score']);
  assert.equal(rows.length,1);
  assert.equal(rows[0].resume.coverage,'description');
  assert.deepEqual(rows[0].resume.matched,['Python','Flask']);
  assert.doesNotMatch(readFileSync(file,'utf8'),/PrivateExample|private-service/);
  assert.equal(store.catalog().length,2);
  assert.ok(store.catalog().every(job=>!job.resume));
  assert.equal(store.listings()[0].resume,undefined);
  assert.equal(store.listings('default',{rank:createRanker({skills:['C++']})})[0].resume.score,0);
  assert.equal((await deliver(store,send)).sent,0);
});

test('offline import, refresh and profile changes preserve pending delivery and history across restarts',async t=>{
  const dir=directory(t);
  for(const item of ['package.json','src','scripts']) cpSync(new URL('../'+item,import.meta.url),join(dir,item),{recursive:true});
  const local=join(dir,'.radar');
  mkdirSync(local);
  const file=join(local,'radar.sqlite');
  const cli=(name,...args)=>execFileSync(process.execPath,['scripts/'+name+'.js',...args],
    {cwd:dir,encoding:'utf8',stdio:'pipe',timeout:15000});
  writeFileSync(join(dir,'config.json'),JSON.stringify(config));
  writeFileSync(join(dir,'candidate.md'),'# Skills\nPython, Flask\n# Career interests\nSWE');
  cli('import-resume','candidate.md');
  assert.throws(()=>cli('import-resume','candidate.md'),/already exists/);
  const db=new Store(file);
  const jobs=[];
  const opts={directOnly:true,force:true,get:async()=>({jobs}),log:()=>{},pace:0};
  await scan(db,config,opts);
  jobs.push({...posting,descriptionPlain:'Python and Flask'});
  await scan(db,config,opts);
  const prior=db.listings();
  const events=db.events();
  db.close();
  assert.equal(prior[0].pending,1);
  assert.match(cli('resume','--dashboard','Example'),/Showing 1 of 1/);
  assert.match(cli('resume','no-such-employer'),/Showing 0 of 0/);
  writeFileSync(join(local,'profile.json'),JSON.stringify({graduation:'2028-05'}));
  writeFileSync(join(dir,'candidate.md'),'Skills\nJava');
  cli('import-resume','candidate.md','--replace');
  assert.deepEqual(readResume(join(local,'resume.json')).interests,['Software engineering']);
  assert.match(cli('resume','--dashboard'),/Unmatched Python, Flask/);
  const reopened=new Store(file);
  try {
    assert.deepEqual(reopened.listings(),prior);
    assert.deepEqual(reopened.events(),events);
    assert.equal(reopened.meta('pid'),'0');
  } finally {reopened.close();}
});
