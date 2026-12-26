// A scan and a bulk verification pass must not share the writer role.
export function acquire(store) {
  store.transaction(()=>{
    const pid=Number(store.meta('pid'));
    if(pid && pid!==process.pid) {
      let alive=true;
      try {process.kill(pid,0);} catch(e) {alive=e.code!=='ESRCH';}
      if(alive) throw Error('Radar is already running (PID '+pid+'). Stop it before starting another scan or discovery pass.');
    }
    store.set('pid',process.pid);
  });
}
export function release(store) {
  if(Number(store.meta('pid'))===process.pid) store.set('pid',0);
  store.close();
}
