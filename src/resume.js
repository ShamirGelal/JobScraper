import {readFileSync,statSync} from 'node:fs';
import {extractTerms,prepareResume,scoreResume} from './resume-score.js';

const sections=['skills','experience','projects','education','interests'];
const badFormat='Expected résumé sections with arrays of nonempty strings: '+sections.join(', ');

export function readResume(path) {
  // Never print JSON parse errors. They can contain fragments of private input.
  let input;
  try {
    if(statSync(path).size>256*1024) throw Error();
    input=JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
  } catch(error) {
    if(error.code==='ENOENT') return null;
    throw Error('Cannot read résumé. Use UTF-8 JSON up to 256 KiB.');
  }
  if(!input || Array.isArray(input) || typeof input!=='object' ||
    Object.entries(input).some(([key,lines])=>!sections.includes(key) || !Array.isArray(lines) ||
      lines.some(line=>typeof line!=='string'||!line.trim()))) throw Error(badFormat);
  if(!Object.values(input).some(lines=>lines.some(line=>extractTerms(line).length)))
    throw Error('No recognized résumé terms. Check section contents.');
  return input;
}

// Build once per profile and monitor session. Cache only the job evidence and
// derived score, never raw résumé text or applicant data in the shared catalog.
export function createRanker(input) {
  const index=prepareResume(input);
  const cache=new Map();
  return job=>{
    const signature=JSON.stringify([job.title,job.description,job.degrees]);
    const entry=cache.get(job.id);
    if(entry?.signature===signature) return entry.fit;
    const fit=scoreResume(job,index);
    if(cache.size>=5000) cache.delete(cache.keys().next().value);
    cache.set(job.id,{signature,fit});
    return fit;
  };
}

// A malformed private file must never stop monitoring or suppress a notification.
export function loadRanker(path,warn=console.warn) {
  try {
    const input=readResume(path);
    if(input) return createRanker(input);
  } catch(error) {
    warn('Résumé scoring disabled. '+error.message);
  }
  return null;
}

// Read simple text, Markdown or LaTeX headings. Never execute TeX or follow
// references. Keep only recognized vocabulary, skipping the contact header.
export function importResume(text) {
  const output=Object.fromEntries(sections.map(key=>[key,[]]));
  const headings=[
    ['skills',/^(?:(?:technical|core|programming) )?skills(?: (?:and|&) tools)?$/i],
    ['experience',/^(?:(?:work|professional|relevant|research|internship) )?experience$/i],
    ['projects',/^(?:(?:academic|selected|personal|technical) )?projects$/i],
    ['education',/^(?:education|academic background|coursework)$/i],
    ['interests',/^(?:career )?interests$/i]
  ];
  const tex=/\\section\*?\{/.test(text);
  let current;
  for(let line of text.split(/\r?\n/)) {
    if(tex) line=line.replace(/(?<!\\)%.*/,'').replace(/\\([#&%])/g,'$1');
    line=line.trim();
    const heading=line.match(/^\\section\*?\{([^}]*)\}|^#{1,6}\s+(.+)/);
    const title=(heading?.[1]??heading?.[2]??line).replace(/[*:]+$/,'').replace(/^\*+/,'').trim();
    const section=headings.find(([,re])=>re.test(title));
    if(section || heading || /^(awards|publications|certifications|activities|references|leadership)$/i.test(title)) {
      current=section?.[0];
      continue;
    }
    if(!current || !line) continue;
    if(tex) line=line.replace(/\\(?:begin|end)\{[^}]*\}(?:\[[^\]]*\])?/g,'')
      .replace(/\\[a-zA-Z]+|[{}$\\]/g,' ');
    output[current].push(line);
  }
  for(const key of sections) output[key]=extractTerms(output[key].join(' '));
  if(!Object.values(output).some(lines=>lines.length))
    throw Error('No recognized terms under résumé headings. See docs/PHASE6.md.');
  return output;
}
