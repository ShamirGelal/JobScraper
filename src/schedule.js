import {boardURL} from './providers/index.js';

const levels=['high','normal','low'];
const overrides=store=>new Map(Object.entries(JSON.parse(store.meta('boardPriorities')||'{}')));

export function validateSchedule(config) {
  if(config.priorityMinutes!==undefined && (!Number.isSafeInteger(config.priorityMinutes)||config.priorityMinutes<1))
    throw Error('Invalid priorityMinutes');
  const ids=new Set();
  for(const key of ['priorityBoards','lowPriorityBoards']) {
    const boards=config[key]===undefined?[]:config[key];
    if(!Array.isArray(boards)) throw Error('Expected a list of board IDs in '+key);
    for(const id of boards) {
      if(typeof id!=='string'||!id.includes(':')||id!==id.toLowerCase()||ids.has(id))
        throw Error('Invalid or repeated priority board ID in '+key);
      const [kind,slug]=id.split(':',2);
      if(kind+':'+slug!==id) throw Error('Invalid priority board ID in '+key);
      boardURL({kind,slug});
      ids.add(id);
    }
  }
}

export function setPriority(store,id,level) {
  if(!store.registry().some(row=>row.id===id)) throw Error('Unknown board '+id);
  const choices=overrides(store);
  if(level==='auto') choices.delete(id);
  else if(levels.includes(level)) choices.set(id,level);
  else throw Error('Choose high, normal, low or auto');
  store.set('boardPriorities',JSON.stringify(Object.fromEntries(choices)));
}

// Explicit choices survive rediscovery. Do not overwrite a manually chosen
// interval, so resetting a board to auto can restore its original cadence.
export function scheduleFor(store,config) {
  const choices=overrides(store);
  const minutes={high:config.priorityMinutes??2,normal:config.boardMinutes,low:config.discoveredMinutes};
  const high=new Set(config.priorityBoards), low=new Set(config.lowPriorityBoards);
  return row=>{
    const choice=choices.get(row.id);
    if(!choice && row.origin==='manual' && row.minutes!=null) {
      const tier=row.minutes<=minutes.high?'high':row.minutes<=minutes.normal?'normal':'low';
      return {tier,minutes:row.minutes};
    }
    const tier=choice??(high.has(row.id)?'high':low.has(row.id)?'low':
      ['config','manual'].includes(row.origin)?'normal':'low');
    return {tier,minutes:minutes[tier]};
  };
}

export function dueAt(source,interval) {
  if(source?.checked==null) return 0;
  // Configuration changes take effect on the next pass, except during backoff.
  return source.failures||source.id.startsWith('search-')?source.due:source.checked+interval;
}

// Sort by oldest deadline within each tier. Under continuous overload reserve
// 30/20/10 slots, assigning any unused capacity in priority order.
export function batch(due,history,force=false) {
  const lanes=levels.map(level=>due.filter(([,b])=>b.tier===level)
    .sort(([a,,da],[b,,db])=>dueAt(history.get(a),da)-dueAt(history.get(b),db)));
  if(force) return lanes.flat();
  const count=[30,20,10].map((n,i)=>Math.min(n,lanes[i].length));
  let spare=60-count.reduce((a,b)=>a+b);
  for(let i=0;i<lanes.length;i++) {
    const extra=Math.min(spare,lanes[i].length-count[i]);
    count[i]+=extra;
    spare-=extra;
  }
  return lanes.flatMap((lane,i)=>lane.slice(0,count[i]));
}

// Never impose an extra 30-second sleep on overdue batches. Wake periodically
// even when idle to retry pending notifications and check discovery work.
export function nextDelay(store,now=Date.now()) {
  return Math.max(0,Math.min(30000,Number(store.meta('wakeAt')??0)-now));
}
