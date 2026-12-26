import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluate,metrics,tfidf} from '../scripts/resume-evaluation.js';
import fixture from './resume-relevance.json' with {type:'json'};

const {profiles,jobs}=fixture;

test('tie handling spreads credit across the precision and discounted gain cutoffs',()=>{
  const grades=[2,2,2,1,1,0];
  assert.deepEqual(metrics(grades,grades),{ndcgAt5:1,precisionAt3:1});
  const scores=grades.map(()=>0);
  const tied=metrics(grades,scores);
  assert.deepEqual(tied,metrics([...grades].reverse(),scores));
  assert.equal(tied.precisionAt3,0.5);
  const discounts=[2,3,4,5,6].map(x=>1/Math.log2(x));
  const sum=values=>values.reduce((a,b)=>a+b,0);
  const expected=(11/6)*sum(discounts)/sum(discounts.map((d,i)=>i<3?3*d:d));
  assert.ok(Math.abs(tied.ndcgAt5-expected)<1e-12);
});

test('TF-IDF cosine respects token boundaries, out-of-vocabulary input and rare words',()=>{
  const rank=tfidf(['C++ Node.js','C C#','C++ Java','C++ Python']);
  assert.deepEqual(rank('unseen'),[0,0,0,0]);
  const [full,c,partial]=rank('C++ Node.js');
  assert.ok(Math.abs(full-1)<1e-12);
  assert.equal(c,0);
  assert.ok(partial>0 && partial<1);
  assert.ok(rank('Node.js')[0]>rank('C++')[0]);
});

test('every fictional profile has independent grades and a reproducible ranking',()=>{
  const scores={};
  for(const name of Object.keys(profiles)) {
    scores[name]=jobs.map(job=>job.grades[name]);
    assert.ok(scores[name].every(grade=>[0,1,2].includes(grade)));
    assert.ok(scores[name].filter(grade=>grade===2).length>=3);
    assert.ok(scores[name].includes(1) && scores[name].includes(0));
  }
  const report=evaluate();
  assert.equal(report.judgments,Object.keys(profiles).length*jobs.length);
  assert.equal(report.results.length,3);
  for(const row of report.results) {
    assert.ok(row.ndcgAt5>=0 && row.ndcgAt5<=1);
    assert.ok(row.precisionAt3>=0 && row.precisionAt3<=1);
  }
  // Catch regressions such as scoring every role equally for every profile.
  for(const profile of Object.values(report.results[0].perProfile)) {
    assert.ok(profile.ndcgAt5>=0.8 && profile.precisionAt3>=2/3);
  }
  const extra=evaluate({name:'Ideal ordering',scores});
  assert.deepEqual(extra.results.slice(0,3),report.results);
  assert.equal(extra.results.at(-1).ndcgAt5,1);
  assert.throws(()=>evaluate({name:'Incomplete',scores:{}}),/one finite/);
  assert.throws(()=>metrics([2,1],[1,NaN]),/one finite/);
});
