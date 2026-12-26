import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {Store} from '../src/store.js';
import {scan,validate} from '../src/scan.js';
import {discover} from '../src/discovery/index.js';
import {acquire,release} from '../src/lock.js';
import {initialize,stage,record} from '../src/discovery/registry.js';

// Rebuild a small watchlist from the validation report, then use the production
// scan to check full enumeration, registry selection, matching and quiet baseline.
async function verifyMonitoring(report) {
  const subset=report.boards.filter(b=>b.student && b.listed<=150).slice(0,12);
  if(!subset.length) throw Error('No student board for the monitor check');
  const check=new Store(':memory:');
  try {
    initialize(check);
    for(const row of subset) {
      const {id,slug,company,origins,rank,verified,...proof}=row;
      const b={id,kind:id.split(':')[0],slug,company,origins,rank};
      stage(check,[b],verified);
      record(check,b,verified,config,proof);
    }
    // Avoid a second directory download. Supply the same refresh deadlines and
    // only fetch the current feed and full student listings from these boards.
    const insert=check.db.prepare('INSERT INTO discovery_sources VALUES(?,?,?,?,?)');
    for(const s of report.sources) insert.run(s.id,s.checked,s.due,s.leads,s.problem);
    const settings={...config,boards:{},customDetailBudget:0,discovery:{...config.discovery,target:subset.length}};
    await scan(check,settings);
    const selected=check.registry().filter(b=>b.origin==='discovery' && b.selected);
    const direct=check.catalog().filter(b=>b.provider!=='simplify');
    const stats={selected:selected.length,responding:selected.filter(b=>b.good).length,studentRoles:direct.length,
      descriptions:direct.filter(j=>j.description).length,pending:check.listings().filter(j=>j.pending).length};
    console.log('WATCH_CHECK '+JSON.stringify(stats));
    if(stats.selected!==subset.length || stats.responding<Math.ceil(subset.length*0.75) || !stats.descriptions || stats.pending)
      throw Error('Discovery monitor check failed');
    return stats;
  } finally {check.close();}
}

const root=fileURLToPath(new URL('../',import.meta.url));
const config=JSON.parse(readFileSync(join(root,'config.json'),'utf8').replace(/^\uFEFF/,''));
const dir=join(root,'.radar');
const test=process.argv.includes('--check');
const i=process.argv.indexOf('--target');
const target=i<0?config.discovery.target:Number(process.argv[i+1]);
if(test) config.firecrawl.enabled=false;
else if(existsSync(join(root,'.env'))) process.loadEnvFile(join(root,'.env'));
validate(config);
mkdirSync(dir,{recursive:true});
const db=new Store(test?':memory:':join(dir,'radar.sqlite'));
try {
  acquire(db);
  const report=await discover(db,config,{target,limit:Math.min(30000,3*target),apiKey:process.env.FIRECRAWL_API_KEY});
  const {boards,...summary}=report;
  report.attribution='Board leads adapted from Dougal Paw (CC BY 4.0) https://github.com/dougal-paw/ats-job-boards and the public sources listed in docs/PHASE3.md';
  const path=join(dir,test?'discovery-check.json':'discovery.json');
  writeFileSync(path,JSON.stringify(report,null,2));
  console.log('DISCOVERY '+JSON.stringify(summary));
  if(!report.complete) process.exitCode=1;
  if(test && process.argv.includes('--audit') && report.complete) {
    // Only emit public employer evidence from the isolated, key-free check.
    console.log('::group::Public board verification evidence');
    console.log(report.attribution);
    for(const b of boards) console.log('VERIFIED_BOARD '+JSON.stringify(b));
    console.log('::endgroup::');
    report.monitor=await verifyMonitoring(report);
    writeFileSync(path,JSON.stringify(report,null,2));
  }
} finally {release(db);}
