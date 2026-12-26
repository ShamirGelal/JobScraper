// Fixed, fictional descriptions and judgments. This script does not load the
// user's résumé, saved catalog, credentials or watch settings.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {extractTerms,scoreResume} from '../src/resume-score.js';
import fixture from '../test/resume-relevance.json' with {type:'json'};

const {profiles,jobs}=fixture;
const names=Object.keys(profiles);
const postings=jobs.map(({title,description})=>({title,description}));
const texts=postings.map(job=>job.title+' '+job.description);
const mean=values=>values.reduce((sum,v)=>sum+v,0)/values.length;
const gain=grade=>2**grade-1;

// At equal scores, average relevance across the entire tie, including rows
// below a cutoff. This is the expectation over all permutations of tied rows.
export function metrics(grades,scores) {
  if(!Array.isArray(scores) || scores.length!==grades.length || !scores.every(Number.isFinite))
    throw Error('Expected one finite similarity score per job in fixture order');
  const ranked=grades.map((grade,i)=>({grade,score:scores[i]})).sort((a,b)=>b.score-a.score);
  const ideal=[...grades].sort((a,b)=>b-a);
  let dcg=0, best=0, direct=0;
  for(let i=0;i<Math.min(5,ranked.length);) {
    let end=i+1;
    while(end<ranked.length && ranked[end].score===ranked[i].score) end++;
    const tie=ranked.slice(i,end);
    const expectedGain=mean(tie.map(row=>gain(row.grade)));
    const expectedHit=mean(tie.map(row=>Number(row.grade===2)));
    for(;i<end && i<5;i++) {
      dcg+=expectedGain/Math.log2(i+2);
      best+=gain(ideal[i])/Math.log2(i+2);
      if(i<3) direct+=expectedHit;
    }
  }
  return {ndcgAt5:best?dcg/best:0,precisionAt3:direct/3};
}

// Independent lexical baseline. Fit smoothed inverse document frequencies on
// the postings alone, then project each résumé into the same unit vector space.
export function tfidf(documents) {
  const tokens=text=>text.toLowerCase().match(/[a-z0-9]+(?:\.[a-z]+)*(?:\+\+|#)?/g)??[];
  const frequency=new Map();
  for(const text of documents) {
    for(const word of new Set(tokens(text))) frequency.set(word,(frequency.get(word)??0)+1);
  }
  function vector(text) {
    const v=new Map();
    for(const word of tokens(text)) {
      if(frequency.has(word)) v.set(word,(v.get(word)??0)+1);
    }
    for(const [word,count] of v) {
      const idf=1+Math.log((documents.length+1)/(frequency.get(word)+1));
      v.set(word,(1+Math.log(count))*idf);
    }
    const norm=Math.hypot(...v.values());
    for(const [word,value] of v) v.set(word,value/norm);
    return v;
  }
  const vectors=documents.map(vector);
  return text=>{
    const query=vector(text);
    return vectors.map(v=>{
      let dot=0;
      for(const [word,value] of query) dot+=value*(v.get(word)??0);
      return dot;
    });
  };
}

export function evaluate(embeddings) {
  const cosine=tfidf(texts);
  const keywords=texts.map(text=>new Set(extractTerms(text)));
  const methods=new Map([
    ['Weighted résumé',resume=>postings.map(job=>scoreResume(job,resume).score)],
    ['Keyword coverage',(_,text)=>{
      const known=new Set(extractTerms(text));
      return keywords.map(terms=>terms.size?[...terms].filter(term=>known.has(term)).length/terms.size:0);
    }],
    ['TF-IDF cosine',(_,text)=>cosine(text)]
  ]);
  if(embeddings!==undefined) {
    if(typeof embeddings?.name!=='string' || !embeddings.name.trim() || methods.has(embeddings.name))
      throw Error('Expected a unique embedding model name');
    methods.set(embeddings.name,(_,text,name)=>embeddings.scores?.[name]);
  }
  const results=[];
  for(const [method,predict] of methods) {
    const perProfile={};
    for(const name of names) {
      const resume=profiles[name];
      const scores=predict(resume,Object.values(resume).flat().join(' '),name);
      perProfile[name]=metrics(jobs.map(job=>job.grades[name]),scores);
    }
    const average=key=>mean(names.map(name=>perProfile[name][key]));
    results.push({method,ndcgAt5:average('ndcgAt5'),precisionAt3:average('precisionAt3'),perProfile});
  }
  return {profiles:names.length,jobs:jobs.length,judgments:names.length*jobs.length,
    interpretation:'Macro averages with ties shared. Grades are 2 for direct, 1 for adjacent and 0 for unrelated. Precision counts only direct fits.',
    limitations:'Small synthetic ranking exercise with subjective labels. Does not measure eligibility, hiring outcomes or real-world accuracy.',
    results};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const args=process.argv.slice(2);
  if(args.length && (args.length!==2 || args[0]!=='--embeddings'))
    throw Error('Usage: node scripts/resume-evaluation.js [--embeddings scores.json|-]');
  const extra=args.length?JSON.parse(readFileSync(args[1]==='-'?0:args[1],'utf8').replace(/^\uFEFF/,'')):undefined;
  console.log(JSON.stringify(evaluate(extra),null,2));
}
