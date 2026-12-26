import test from 'node:test';
import assert from 'node:assert/strict';
import {extractTerms,prepareResume,scoreResume} from '../src/resume-score.js';

const job={
  title:'Software Engineering Intern',
  description:'Develop REST APIs in Python on Linux. Pursuing a BS in ECE.'
};
const work='Software development with RESTful APIs, Linux and Python.';
const resume={
  skills:['Python','Linux','REST API'],
  experience:[work],
  projects:[work],
  education:['B.S. in electrical and computer engineering'],
  interests:['SWE']
};

test('scoring is deterministic and weighted independently of eligibility or location',()=>{
  const result=scoreResume(job,resume);
  assert.equal(result.score,100);
  assert.equal(result.coverage,'description');
  assert.deepEqual(result.components.map(c=>[c.key,c.weight,c.score]),[
    ['skills',35,100],['experience',25,100],['projects',20,100],['education',10,100],['interests',10,100]
  ]);
  assert.deepEqual(result,scoreResume({...job,locations:['Boston'],priority:7,flags:['Check GPA']},prepareResume(resume)));
  assert.equal(scoreResume(job,{...resume,projects:[]}).score,80);
  assert.equal(scoreResume(job,{...resume,experience:[]}).score,75);
  assert.equal(scoreResume(job,{skills:resume.skills}).score,35);
  assert.equal(scoreResume(job,{}).score,0);
});

test('language names and punctuation are whole terms',()=>{
  assert.deepEqual(extractTerms('Javascript, NOSQL, C# and C++20; not rusted, coffeejava or capping.'),
    ['JavaScript','NoSQL','C#','C++']);
  assert.deepEqual(extractTerms('C/C++, c sharp, Java. Go, R, .NET, Objective-C and Python3.'),
    ['C','C++','C#','Java','Go','R','.NET','Objective-C','Python']);
  assert.deepEqual(extractTerms('Go beyond. R&D. C-level. TS/SCI clearance. Series C. Grade of C or higher. We go further.'),[]);
  assert.deepEqual(extractTerms('SWE | back-end | NodeJS, React.js, JS, TypeScript, k8s, CI/CD | cpp'),
    ['Software engineering','Backend','Node.js','React','JavaScript','TypeScript','Kubernetes','CI/CD','C++']);
  assert.deepEqual(extractTerms('ML, machine-learning, NLP, scikit-learn/sklearn, ROS2, I²C, ECE'),
    ['Machine learning','Natural language processing','scikit-learn','ROS','I2C','Electrical engineering','Computer engineering']);
});

test('a duplicated term or repeated sentence cannot pad the score',()=>{
  const once=scoreResume(job,resume);
  const repeated=scoreResume({...job,description:(job.description+'\n').repeat(100)},
    {...resume,skills:Array(100).fill('Python'),projects:[work,work]});
  assert.deepEqual(repeated,once);
  const sparse=scoreResume({title:'Intern',description:'Python '.repeat(1000)},
    {skills:['Python'],experience:['Python'],projects:['Python']});
  assert.deepEqual(sparse.components.map(c=>c.score),[50,33,33,0,0]);
  assert.equal(sparse.score,32);
});

test('coverage limits sparse titles even when they contain multiple exact matches',()=>{
  const limited=scoreResume({title:'Software engineering intern - Python, REST API, Linux',
    description:'Join our team of software engineers.',degrees:['Bachelor','ECE']},resume);
  assert.equal(limited.coverage,'limited');
  assert.equal(limited.score,60);
  assert.deepEqual(limited.components.map(c=>c.score),[50,50,50,100,100]);
  assert.equal(scoreResume({title:'SWE Intern',description:null},resume).score,25);
  assert.equal(scoreResume({title:'Intern'},resume).score,0);
});

test('interests are never used as proof of prior skills or experience',()=>{
  const result=scoreResume(job,{interests:['SWE','Python','Linux','REST API','ECE']});
  assert.equal(result.score,10);
  assert.deepEqual(result.matched,[]);
  assert.deepEqual(result.missing,['REST API','Python','Linux']);
  assert.deepEqual(result.components[1].missing,['Software engineering','REST API','Python','Linux']);
});

test('specific technical interests can also be skills when separately documented',()=>{
  const posting={title:'ML intern',description:'Use deep learning for computer vision.'};
  const preferences={interests:['Machine learning and computer vision']};
  const result=scoreResume(posting,{...preferences,skills:['ML','Computer vision']});
  assert.deepEqual(result.matched,['Machine learning','Computer vision']);
  assert.deepEqual(result.missing,['Deep learning']);
  assert.equal(result.coverage,'description');
  assert.equal(scoreResume(posting,preferences).score,10);
  assert.equal(scoreResume({title:'ML intern'},preferences).coverage,'limited');
});

test('results expose only canonical evidence and separate work, project and coursework matches',()=>{
  const result=scoreResume({title:'Embedded firmware intern',description:'C++, Arduino, digital logic, SPI'},
    {experience:['C++ firmware at SecretPlace'],projects:['PrivateName: an Arduino robot'],
      education:['Digital design'],interests:['Embedded']});
  assert.deepEqual(result.matched,['C++','Arduino','Digital logic']);
  assert.deepEqual(result.missing,['SPI']);
  assert.deepEqual(result.components[1].matched,['Firmware','C++']);
  assert.deepEqual(result.components[2].matched,['Arduino']);
  assert.deepEqual(result.components[3].matched,['Digital logic']);
  assert.doesNotMatch(JSON.stringify(result),/SecretPlace|PrivateName/);
});

test('profile edits and refreshed descriptions affect scores without sharing index state',()=>{
  const source={skills:['Python']};
  const previous=prepareResume(source);
  source.skills.push('Linux','REST API');
  assert.ok(scoreResume(job,source).score>scoreResume(job,previous).score);
  assert.equal(scoreResume({...job,description:'C++, Java.'},source).score,0);
  assert.deepEqual(scoreResume(job,previous).matched,['Python']);
});
