import {mkdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {configuredBoards,validate} from './scan.js';
import {Store} from './store.js';
import {scheduleFor,setPriority} from './schedule.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const config=JSON.parse(readFileSync(join(root,'config.json'),'utf8').replace(/^\uFEFF/,''));
validate(config);
mkdirSync(join(root,'.radar'),{recursive:true});
const store=new Store(join(root,'.radar','radar.sqlite'));
try {
  const [cmd='list',arg,slug,company,minutes]=process.argv.slice(2);
  store.transaction(()=>{
    for (const b of configuredBoards(config)) store.register(b,'config',config.boardMinutes);
    if(cmd==='add'){
      if(!arg||!slug||!company) throw Error('Expected add <provider> <slug> "Company name" [minutes]');
      console.log(store.register({kind:arg,slug,company},'manual',minutes==null?null:Number(minutes)));
    } else if(cmd==='priority') {
      setPriority(store,arg,slug);
      console.log(arg+' '+slug);
    } else if(cmd==='enable'||cmd==='disable') {
      if(!arg) throw Error('Expected a board ID from the list');
      store.enable(arg,cmd==='enable');
      console.log(arg+' '+(cmd==='enable'?'enabled':'disabled'));
    } else if (cmd==='list') {
      const schedule=scheduleFor(store,config);
      for(const row of store.registry()){
        const {tier,minutes}=schedule(row);
        console.log([row.id,row.company,row.origin,!row.enabled?'disabled':config.blockedBoards.includes(row.id)?
          'blocked':row.selected?'selected':'available',tier,minutes+'m',row.good?new Date(row.good).toISOString():'never',row.problem||''].join('\t'));
      }
    } else throw Error('Choose list, add, priority, enable or disable');
  });
} catch(error) {
  console.error(error.message);
  process.exitCode=1;
} finally {store.close();}
