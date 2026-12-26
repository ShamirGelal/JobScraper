import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {assess} from '../src/match.js';
import {readProfile} from '../src/profile.js';
import {scan,deliver,validate} from '../src/scan.js';
import {Store} from '../src/store.js';
import base from '../config.json' with {type:'json'};

const profile={...base,schoolAliases:['Example University','EXU'],
  majorAliases:['Computer Engineering','Electrical Engineering','ECE'],priorInternships:['Software Engineering']};
const now=Date.UTC(2026,11,26);
const check=(description,job={},settings={})=>assess({
  title:'Software Intern',locations:['Reston, VA'],description,...job
},{...profile,...settings},now);

for(const [status,examples] of Object.entries({
  excluded:[
    'Must graduate before Summer 2028.', 'Expected to graduate between Fall 2027 and Summer 2028.',
    'Current junior or senior in an undergraduate program, or a graduate student.',
    'Graduate in December 2027 or Spring 2028.', 'Only open to students at Other University.',
    'Graduation in 2028.', 'Must graduate by April 2029.', 'Expected graduation: June 2029 or later.',
    'Expected graduation date between May 2027 and Dec. 2028.', 'Graduating 2027–2028.',
    'Class of 2028 or 2030.', 'Must graduate after May 2029.', 'Graduation before 2029.',
    'Expected graduation: 2029-06.', 'Degree completion in December 2029.',
    'Must be a sophomore.', 'Must be at least a junior.', 'Only open to juniors and seniors.',
    'Freshmen are not eligible.', 'Must be in your penultimate year.',
    'Must have completed one year of college coursework at the time of application.',
    'Must be enrolled in a master’s program.', 'Ph.D. students only.',
    'Open to Other University students only.', 'Only open to accounting majors.',
    'Must have two prior internships.', 'Applicants must have no prior internships.'
  ],
  compatible:[
    'Graduating May 2029.', 'Class of 2028 or 2029.', 'Graduation: 05/2029.',
    'Graduating in December 2028 through May 2029.', 'Must graduate no earlier than May 2029.',
    'Graduation on or before May 2029.', 'Graduating May 2029 or later.',
    'Graduating 2028, 2029, or 2030.', 'All class years welcome.',
    'Open to freshmen and sophomores.', 'Must be a first-year student.',
    'Class of 2029. Must collaborate with senior engineers.',
    'Open to EXU students only. All class years welcome.',
    'Open to computer engineering majors only. Freshmen welcome.',
    'Prior software engineering internship required. Class of 2029.',
    'No prior internship experience required. Class of 2029.'
  ],
  review:[
    '', 'Summer 2028 internship.', 'Class of 2028 preferred.', 'Preferred Qualifications:\nGraduating in 2028.',
    'Seniors graduating in May 2027 are welcome to apply.',
    'Open to full-time students only.', 'Ideal candidates graduate in 2028.',
    'Graduating between 2027 and TBD.', 'Graduating spring 2029.',
    'Graduating in 2028. Class of 2029 also considered.', 'Junior standing preferred.',
    'Must be a rising sophomore.', 'Must be a junior by the start of the internship.',
    'Must have completed one year of college by the internship start.',
    'Class of 2029. U.S. citizenship required.', 'Freshmen welcome. No sponsorship available.',
    'Freshmen welcome. GPA of 3.0 required.', 'Class of 2029. Security clearance required.',
    'All class years welcome. Prior finance internship required.', 'Freshmen welcome. Degree in CS or related field.',
    'Class of 2029. Two years of industry experience required.', 'Must be pursuing a bachelor’s or master’s degree.'
  ]
})) {
  for(const example of examples) test(status+' | '+(example||'missing description'),()=>{
    const result=check(example);
    assert.equal(result.status,status,JSON.stringify(result));
    assert.ok(result.reasons.length);
    assert.equal(!!result.fit,status!=='excluded');
    if(result.fit) assert.equal(result.fit.eligibility,status);
  });
}

test('honor profile overrides and do not assume missing school or experience',()=>{
  assert.equal(check('Must be a sophomore.',{},{classYear:2}).status,'compatible');
  assert.equal(check('Class of 2028.',{},{graduation:'2028-05'}).status,'compatible');
  assert.equal(check('Prior internship required.',{},{priorInternships:[]}).status,'excluded');
  assert.equal(check('Class of 2029. Prior internship required.',{},{priorInternships:undefined}).status,'review');
  assert.equal(check('Open to EXU students only. Class of 2029.',{},{schoolAliases:undefined}).status,'review');
  assert.equal(check('Only open to accounting majors.',{},{majorAliases:['Accounting']}).status,'review');
  assert.equal(check('Class of 2029.',{degrees:['PhD']}).status,'excluded');
  assert.equal(check('Class of 2029.',{degrees:['Bachelor’s','PhD']}).status,'compatible');
  assert.equal(check('Class of 2029.',{locations:['Toronto, Canada']}).status,'excluded');
  assert.equal(check('Class of 2029.',{locations:['Remote']}).status,'review');
  assert.equal(check('Class of 2029.',{locations:['New Mexico']}).status,'compatible');
  assert.equal(check('Class of 2029.',{title:'Software Intern - Summer 2027'}).fit.preferred,true);
  assert.equal(check('Freshmen welcome.',{title:'Software Intern - Class of 2029'}).fit.term,'Term unspecified');
});

test('private settings are optional, validated and restricted to applicant fields',t=>{
  const dir=mkdtempSync(join(tmpdir(),'profile-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'profile.json');
  assert.deepEqual(readProfile(file),{});
  writeFileSync(file,'{"classYear":2}');
  assert.equal(readProfile(file).classYear,2);
  writeFileSync(file,'{"boards":{}}');
  assert.throws(()=>readProfile(file),/profile format/);
  for(const bad of [{classYear:0},{graduation:'2029-13'},{priorInternships:1},{majorAliases:['']}]) {
    assert.throws(()=>validate({...base,...bad}));
    assert.throws(()=>validate({...base,profiles:{other:bad}}));
  }
});

test('recheck pending alerts before next poll without changing catalog or replaying old jobs',async t=>{
  const db=new Store(':memory:');
  t.after(()=>db.close());
  const config={...profile,boards:{ashby:{example:'Example'}},profiles:{second:{graduation:'2028-05'}}};
  const jobs=[];
  const opts={directOnly:true,now,log:()=>{},pace:0,get:async()=>({jobs})};
  await scan(db,config,opts);
  for(const year of [2028,2029]) jobs.push({jobUrl:'https://jobs.ashbyhq.com/example/'+year,
    title:'Software Intern',location:'New York, NY',descriptionPlain:'Graduation in '+year});
  await scan(db,config,{...opts,now:now+1,force:true});
  assert.equal(db.catalog().length,2);
  assert.deepEqual(db.listings().map(j=>[j.eligibility,j.pending]),[['compatible',1]]);
  assert.equal(db.listings('second')[0].url.endsWith('2028'),true);
  const result=await scan(db,{...config,graduation:'2028-05'},{...opts,now:now+2});
  assert.equal(result.checked,0);
  assert.equal(db.listings()[0].url.endsWith('2028'),true);
  assert.equal(db.listings()[0].pending,0);
  assert.deepEqual(await deliver(db,()=>assert.fail()),{sent:0,remaining:0});
  assert.equal(db.events().length,2);
});
