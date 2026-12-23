import {spawn} from 'node:child_process';
import {existsSync, mkdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {Store} from './store.js';
import {scan, deliver, validate, configuredBoards} from './scan.js';
import {notify} from './notify.js';
import {dashboard} from './dashboard.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const dir=join(root,'.radar');
const page=join(dir,'matches.html');
const filename=join(dir,'radar.sqlite');
const mode=process.argv[2] || 'watch';
const live=mode==='watch';

function acquire(store) {
  store.transaction(()=>{
    const pid=Number(store.meta('pid'));
    if (pid && pid!==process.pid) {
      let alive=true;
      try { process.kill(pid,0); } catch(e) { alive=e.code!=='ESRCH'; }
      if (alive) throw Error('A monitor is already running (PID '+pid+'). Open '+page);
    }
    store.set('pid',process.pid);
  });
}
function release(store) {
  if (Number(store.meta('pid'))===process.pid) store.set('pid',0);
  store.close();
}

function status(store) {
  const ids=new Set(JSON.parse(store.meta('ids')||'[]'));
  const active=store.status().filter(s=>ids.has(s.id));
  const jobs=store.listings(), time=Number(store.meta('lastScan'));
  console.log('Last scan:',time ? new Date(time).toLocaleString() : 'never');
  console.log(active.filter(s=>s.good&&!s.failures).length+'/'+active.length+' sources responding');
  console.log(jobs.length+' saved matches, '+jobs.filter(j=>j.pending).length+' alerts pending');
  for (const s of active.filter(s=>s.problem)) console.log(s.id+' — '+s.problem);
  if (existsSync(page)) console.log('Dashboard:',page);
}

async function main() {
  if (mode==='notify') {
    console.log('Test completed via '+await notify());
    return;
  }
  if (!['once','status','watch'].includes(mode)) throw Error('Choose watch, once, status or notify');
  if (mode==='status' && !existsSync(filename)) {
    console.log('No scan yet. Run npm start.');
    return;
  }
  const config=JSON.parse(readFileSync(join(root,'config.json'),'utf8').replace(/^\uFEFF/,''));
  validate(config);
  if (existsSync(join(root,'.env'))) process.loadEnvFile(join(root,'.env'));
  mkdirSync(dir,{recursive:true});
  const store=new Store(filename);
  if (mode==='status') {status(store);store.close();return;}
  acquire(store);
  const stop=new AbortController();
  process.on('SIGINT',()=>stop.abort());
  process.on('SIGTERM',()=>stop.abort());
  console.log('Internship Radar | '+configuredBoards(config).length+' configured boards + discovery');
  if (live) console.log('Keep this window running. Press Ctrl+C to stop.');
  console.log('The first successful scan of each source saves current matches without alerting for the backlog.');
  let opened=false;
  try {
    do {
      const warnings=new Map();
      const result=await scan(store,config,{force:!live,log:line=>{
        const parts=line.split(' — ');
        if (parts.length===1) console.log(line);
        else warnings.set(parts[1],(warnings.get(parts[1])||0)+1);
      }});
      for (const [warning,n] of warnings) console.warn(n+' source(s): '+warning);
      if (result.checked || !opened) {
        dashboard(store,page,config,{live});
        const jobs=store.listings();
        console.log(new Date().toLocaleString()+' | '+result.checked+' checked, '+result.failed+' failed, '+jobs.length+' matches.');
        if (!opened) {
          console.log('Dashboard:',page);
          if (process.argv.includes('--open') && process.platform==='win32') {
            const browser=spawn('explorer.exe',[page],{detached:true,stdio:'ignore',windowsHide:true});
            browser.on('error',()=>console.warn('Open the dashboard using the path shown above.'));
            browser.unref();
          }
          opened=true;
        }
      }
      const {sent,remaining}=await deliver(store,notify);
      if (sent) {
        console.log('Sent '+sent+' desktop alert(s).');
        dashboard(store,page,config,{live});
      }
      if (!live) {
        if (remaining || result.failed || !store.status().some(s=>s.good && !s.failures && !s.id.startsWith('search-'))) process.exitCode=1;
        break;
      }
      if (!stop.signal.aborted) await sleep(30000,null,{signal:stop.signal}).catch(e=>{if(e.name!=='AbortError')throw e});
    } while(!stop.signal.aborted);
  } finally {
    if (live && opened) dashboard(store,page,config,{live:false});
    release(store);
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
