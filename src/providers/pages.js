export function array(rows) {
  if(!Array.isArray(rows)) throw Error('Expected a job list');
  return rows;
}
// A failed or truncated enumeration must never be treated as an authoritative empty board.
export async function pages(load,{size,limit=100,identity}) {
  const out=[], seen=new Set();
  let expected;
  for(let page=0;page<limit;page++) {
    const data=await load(out.length,page);
    const rows=array(data.rows);
    if(data.total!=null) {
      if(!['string','number'].includes(typeof data.total) || !/^\d+$/.test(String(data.total))) throw Error('Invalid result total');
      const count=Number(data.total);
      if(!Number.isSafeInteger(count)||count<0) throw Error('Invalid result total');
      if(expected===undefined) expected=count;
      if(count!==expected && count!==0) throw Error('Result total changed while paging');
    }
    for(const row of rows) {
      const id=identity(row);
      if(!id || seen.has(id)) throw Error('Repeated page or missing listing identifier');
      seen.add(id);
      out.push(row);
    }
    if(expected!==undefined) {
      if(out.length===expected) return out;
      if(!rows.length||out.length>expected) throw Error('Incomplete or inconsistent job list');
    } else if(data.more===false || (data.more==null && rows.length<size)) return out;
    if(!rows.length) throw Error('Empty intermediate page');
  }
  throw Error('Page safety limit reached');
}

export async function searches(fetchTerm) {
  const unique=new Map();
  for(const term of ['intern','co-op']) {
    for(const job of await fetchTerm(term)) unique.set(job.id,job);
  }
  return [...unique.values()];
}
