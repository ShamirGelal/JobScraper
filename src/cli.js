import {startNotifications} from './notifications.js';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {assess} from './match.js';
import {readProfile} from './profile.js';
import {Store} from './store.js';
import {scan, deliver, validate, configuredBoards} from './scan.js';
import {notify} from './notify.js';
import {dashboard} from './dashboard.js';
import {acquire,release} from './lock.js';
import {discoveryStatus} from './discovery/registry.js';
import {nextDelay} from './schedule.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const dir=join(root,'.radar');
const page=join(dir,'matches.html');
const filename=join(dir,'radar.sqlite');
const mode=process.argv[2] || 'watch';
const live=mode==='watch';

function openDashboard() {
  console.log('Dashboard:',page);
  if (process.argv.includes('--open') && process.platform==='win32') {
    const browser=spawn('explorer.exe',[page],{detached:true,stdio:'ignore',windowsHide:true});
    browser.on('error',()=>console.warn('Open the dashboard using the path shown above.'));
    browser.unref();
  }
}

function status(store,config) {
  const ids=new Set(JSON.parse(store.meta('ids')||'[]'));
  const active=store.status().filter(s=>ids.has(s.id));
  console.log('Notifications:',store.notificationsEnabled()?'on':'off');
  const jobs=store.listings(), time=Number(store.meta('lastScan'));
  console.log('Last scan:',time ? new Date(time).toLocaleString() : 'never');
  console.log(active.filter(s=>s.good&&!s.failures).length+'/'+active.length+' sources responding');
  console.log(jobs.length+' saved matches, '+jobs.filter(j=>j.pending).length+' alerts pending');
  const d=discoveryStatus(store,config);
  if(d) {
    console.log('Discovery:',d.verified+'/'+d.target+' verified employers, '+d.monitored+' selected, '+d.studentBoards+' with a student posting in the sample.');
    console.log(d.candidates+' candidate boards, '+d.waiting+' waiting to retry.');
    for(const row of d.sources) console.log('  '+row.id+' — '+(row.problem||row.leads+' boards'));
  }
  for (const s of active.filter(s=>s.problem)) console.log(s.id+' — '+s.problem);
  if (existsSync(page)) console.log('Dashboard:',page);
}

async function main() {
  if (mode==='notify') {
    console.log('Test completed via '+await notify());
    return;
  }
  if (!['once','status','watch','history','eligibility','dashboard'].includes(mode)) throw Error('Choose watch, dashboard, once, status, history, eligibility or notify');
  if (['history','status','eligibility','dashboard'].includes(mode) && !existsSync(filename)) {
    console.log('No scan yet. Run npm start.');
    return;
  }
  const config=JSON.parse(readFileSync(join(root,'config.json'),'utf8').replace(/^\uFEFF/,''));
  Object.assign(config,readProfile(join(dir,'profile.json')));
  validate(config);
  if (existsSync(join(root,'.env'))) process.loadEnvFile(join(root,'.env'));
  mkdirSync(dir,{recursive:true});
  const store=new Store(filename);
  if (mode==='eligibility') {
    try {
      const filter=process.argv.slice(3).join(' ').toLowerCase();
      const totals={compatible:0,review:0,excluded:0};
      for(const job of store.catalog()) {
        if(![job.company,job.title,job.url].join(' ').toLowerCase().includes(filter)) continue;
        const {status,reasons}=assess(job,config);
        if(status==='outside') continue;
        totals[status]++;
        console.log([status,job.company,job.title,reasons.join(' | '),job.url]
          .map(value=>String(value).replace(/[\x00-\x1f\x7f-\x9f]/g,' ')).join('\t'));
      }
      console.log(totals);
    } finally {store.close();}
    return;
  }
  if (mode==='history') {
    try {
      const events=store.events({profile:'default',limit:100,excludeBaseline:!process.argv.includes('--baseline')});
      if(!events.length) console.log('No matching changes yet.');
      for(const e of events) {
        const fields=e.changed.length?' ('+e.changed.join(', ')+')':'';
        const label=e.baseline?'baseline':e.type;
        console.log([new Date(e.at).toISOString(),label+fields,e.company,e.title,e.url]
          .map(value=>String(value).replace(/[\x00-\x1f\x7f-\x9f]/g,' ')).join('\t'));
      }
    } finally {store.close();}
    return;
  }
  if (mode==='status') {status(store,config);store.close();return;}
  if(mode==='dashboard') {
    // A saved dashboard can change the switch without fetching or sending.
    // Yield to the regular monitor as soon as it acquires the writer lock.
    let controls;
    try {
      controls=await startNotifications(store);
      if(Number(store.meta('pid'))) throw Error('Radar is already running. Use its live dashboard.');
      dashboard(store,page,config,{controls});
      openDashboard();
      console.log('Saved matches only. Start the monitor for scans and alerts.');
      await new Promise(resolve=>{
        const check=setInterval(()=>{if(Number(store.meta('pid'))) finish();},1000);
        function finish(){clearInterval(check);resolve();}
        process.once('SIGINT',finish);
        process.once('SIGTERM',finish);
      });
      if(!Number(store.meta('pid'))) dashboard(store,page,config);
    } finally {controls?.close();store.close();}
    return;
  }
  acquire(store);
  const stop=new AbortController();
  process.on('SIGINT',()=>stop.abort());
  process.on('SIGTERM',()=>stop.abort());
  console.log('Internship Radar | '+configuredBoards(config).length+' configured boards + discovery');
  if (live) console.log('Keep this window running. Press Ctrl+C to stop.');
  console.log('The first successful scan of each source saves current matches without alerting for the backlog.');
  let opened=false,controls;
  try {
    if(live) {
      try {controls=await startNotifications(store);}
      catch {console.warn('Notification switch unavailable. Check local network permissions.');}
      const initial=dashboard(store,page,config,{live,controls});
      openDashboard();
      if(process.argv.includes('--open') && controls && initial.some(j=>j.pending)) {
        console.log('Queued alerts will start in 15 seconds. Use the dashboard switch to mute them.');
        await sleep(15000,null,{signal:stop.signal}).catch(e=>{if(e.name!=='AbortError')throw e;});
        if(stop.signal.aborted) return;
      }
    }
    do {
      const warnings=new Map();
      const result=await scan(store,config,{force:!live,watch:live,signal:stop.signal,log:line=>{
        const parts=line.split(' — ');
        if (parts.length===1) console.log(line);
        else warnings.set(parts[1],(warnings.get(parts[1])||0)+1);
      }});
      for (const [warning,n] of warnings) console.warn(n+' source(s): '+warning);
      const {sent,remaining}=await deliver(store,notify);
      if (sent) console.log('Sent '+sent+' desktop alert(s).');
      if (result.checked || !opened || sent) {
        const jobs=dashboard(store,page,config,{live,controls});
        console.log(new Date().toLocaleString()+' | '+result.checked+' checked, '+result.failed+' failed, '+jobs.length+' matches.');
        if(!live) console.log('Dashboard:',page);
        opened=true;
      }
      if (!live) {
        if (remaining || result.failed || !store.status().some(s=>s.good && !s.failures && !s.id.startsWith('search-'))) process.exitCode=1;
        break;
      }
      if (!stop.signal.aborted) await sleep(nextDelay(store),null,{signal:stop.signal}).catch(e=>{if(e.name!=='AbortError')throw e});
    } while(!stop.signal.aborted);
  } finally {
    controls?.close();
    try {if (live) dashboard(store,page,config,{live:false});}
    finally {release(store);}
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
