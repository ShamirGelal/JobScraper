import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {dashboard} from '../src/dashboard.js';
import {acquire,release} from '../src/lock.js';
import {readProfile} from '../src/profile.js';
import {createRanker,readResume} from '../src/resume.js';
import {validate} from '../src/scan.js';
import {Store} from '../src/store.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const dir=join(root,'.radar');
const clean=value=>String(value).replace(/[\x00-\x1f\x7f-\x9f]/g,' ');

function report() {
  const args=process.argv.slice(2);
  const refresh=args.includes('--dashboard');
  const filter=args.filter(arg=>arg!=='--dashboard').join(' ').toLowerCase();
  const input=readResume(join(dir,'resume.json'));
  if(!input) throw Error('Add .radar/resume.json or use npm run resume:import first.');
  const rank=createRanker(input);
  const filename=join(dir,'radar.sqlite');
  if(!existsSync(filename)) throw Error('No saved jobs yet. Run npm start first.');
  const config=JSON.parse(readFileSync(join(root,'config.json'),'utf8').replace(/^\uFEFF/,''));
  Object.assign(config,readProfile(join(dir,'profile.json')));
  validate(config);
  const store=new Store(filename);
  const page=join(dir,'matches.html');
  let jobs;
  try {
    if(refresh) acquire(store);
    // Preview current eligibility even for an older database. Discard any
    // changes to matches, history and pending delivery before returning.
    store.db.exec('BEGIN');
    try {
      const now=Date.now();
      if(store.needsRematch('default',config,now)) store.rematch('default',config,now);
      jobs=refresh?dashboard(store,page,config,{rank}):store.listings('default',{rank});
    } finally {store.db.exec('ROLLBACK');}
  } finally {release(store);}
  const rows=jobs.filter(j=>[j.company,j.title,j.url].join(' ').toLowerCase().includes(filter))
    .sort((a,b)=>b.resume.score-a.resume.score || b.priority-a.priority || b.seen-a.seen);
  for(const j of rows.slice(0,20)) {
    const {score,coverage,matched,missing}=j.resume;
    console.log([score+'/100',coverage,j.eligibility,j.company,j.title,j.url].map(clean).join('\t'));
    console.log('  Matched',matched.join(', ')||'—',' | Unmatched',missing.join(', ')||'—');
  }
  const limited=rows.filter(job=>job.resume.coverage==='limited').length;
  console.log('Showing '+Math.min(20,rows.length)+' of '+rows.length+' matches. '+limited+' have limited evidence.');
  if(refresh) console.log('Dashboard:',page);
}

try {report();} catch(error) {console.error(error.message);process.exitCode=1;}
