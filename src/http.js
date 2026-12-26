import {setTimeout as sleep} from 'node:timers/promises';
import {safeURL,brandedICIMS} from './identity.js';
const limits=new Map();
const feedCache=new Map();
export function retryDelay(value,now=Date.now()) {
  if(!value) return 0;
  const delay=Number.isFinite(Number(value))?Number(value)*1000:Date.parse(value)-now;
  return Number.isFinite(delay)?Math.max(0,Math.ceil(delay)):0;
}

export function transport({fetcher=fetch,spacing=350,timeout=20000}={}) {
  return async function send(raw,{format='json',redirects=0,maxBytes,...opts}={}){
    const url=safeURL(raw);
    if(!url) throw Error('Expected HTTPS endpoint');
    const host=url.hostname;
    const state=limits.get(host) || {next:0,blocked:0};
    limits.set(host,state);
    const start=Math.max(Date.now(),state.next);
    state.next=start+(brandedICIMS(host)?Math.max(5000,spacing):spacing);
    if(start>Date.now()) await sleep(start-Date.now());
    if(state.blocked>Date.now()) throw Object.assign(Error('Host on cooldown'),{status:429,retryAfter:state.blocked-Date.now()});
    const feed=host==='raw.githubusercontent.com' && !opts.method && !opts.headers;
    const key=format+':'+url.href;
    const cached=feed && feedCache.get(key);
    const headers={'User-Agent':'InternshipRadar/3.0 (public job board monitor)',
      Accept:format==='text'?'text/html':'application/json',...opts.headers};
    if(cached) headers['If-None-Match']=cached.etag;
    const response=await fetcher(url.href,{...opts,headers,redirect:'manual',signal:AbortSignal.timeout(timeout)});
    if(response.status===304 && cached) return cached.rows;
    if([301,302,303,307,308].includes(response.status)) {
      await response.body?.cancel();
      const target=response.headers.get('location');
      const next=target && safeURL(new URL(target,url).href);
      if(redirects>0 && next && next.origin===url.origin && !opts.headers && !opts.method)
        return send(next.href,{format,redirects:redirects-1,maxBytes});
      throw Object.assign(Error('Unsupported redirect'),{status:response.status});
    }
    if(!response.ok) {
      const retryAfter=retryDelay(response.headers.get('retry-after')) || (response.status===429 ? 60000 : 0);
      if(retryAfter) state.blocked=Date.now()+retryAfter;
      await response.body?.cancel();
      throw Object.assign(Error('HTTP '+response.status+' from '+host),{status:response.status,retryAfter});
    }
    let rows;
    if(maxBytes) {
      let bytes=0;
      const chunks=[];
      for await (const chunk of response.body) {
        bytes+=chunk.length;
        if(bytes>maxBytes) throw Error('Response exceeds size limit');
        chunks.push(chunk);
      }
      const value=Buffer.concat(chunks).toString('utf8');
      rows=format==='text'?value:JSON.parse(value);
    } else rows=format==='text'?await response.text():await response.json();
    const etag=response.headers.get('etag');
    if(feed && etag) {
      if(feedCache.size>=8) feedCache.delete(feedCache.keys().next().value);
      feedCache.set(key,{rows,etag});
    }
    return rows;
  };
}
export const request=transport();
