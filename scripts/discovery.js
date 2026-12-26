import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {Store} from '../src/store.js';
import {validate} from '../src/scan.js';
import {discover} from '../src/discovery/index.js';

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
  const report=await discover(db,config,{target,limit:Math.min(30000,3*target),apiKey:process.env.FIRECRAWL_API_KEY});
  const {boards,...summary}=report;
  writeFileSync(join(dir,test?'discovery-check.json':'discovery.json'),JSON.stringify(report,null,2));
  console.log('DISCOVERY '+JSON.stringify(summary));
  if(!report.complete) process.exitCode=1;
} finally {db.close();}
