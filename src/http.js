import {setTimeout as sleep} from 'node:timers/promises';
import {safeURL,brandedICIMS} from './identity.js';
const limits=new Map();
let feedCache;
export function retryDelay(value,now=Date.now()) {
  if(!value) return 0;
  const delay=Number.isFinite(Number(value))?Number(value)*1000:Date.parse(value)-now;
  return Number.isFinite(delay)?Math.max(0,Math.ceil(delay)):0;
}

export function transport({fetcher=fetch,spacing=350,timeout=20000}={}) {
  return async function send(raw,{format='json',redirects=0,...opts}={}){
    const url=safeURL(raw);
    if(!url) throw Error('Expected HTTPS endpoint');
    const host=url.hostname;
    const state=limits.get(host) || {next:0,blocked:0};
    limits.set(host,state);
    const start=Math.max(Date.now(),state.next);
    state.next=start+(brandedICIMS(host)?Math.max(5000,spacing):spacing);
    if(start>Date.now()) await sleep(start-Date.now());
    if(state.blocked>Date.now()) throw Object.assign(Error('Host on cooldown'),{status:429,retryAfter:state.blocked-Date.now()});
    const feed=host==='raw.githubusercontent.com';
    const headers={'User-Agent':'InternshipRadar/2.0 (public job board monitor)',
      Accept:format==='text'?'text/html':'application/json',...opts.headers};
    if(feed && feedCache?.etag) headers['If-None-Match']=feedCache.etag;
    const response=await fetcher(url.href,{...opts,headers,redirect:'manual',signal:AbortSignal.timeout(timeout)});
    if(feed && response.status===304 && feedCache) return feedCache.rows;
    if([301,302,303,307,308].includes(response.status)) {
      await response.body?.cancel();
      const target=response.headers.get('location');
      const next=target && safeURL(new URL(target,url).href);
      if(redirects>0 && next && next.origin===url.origin && !opts.headers && !opts.method)
        return send(next.href,{format,redirects:redirects-1});
      throw Object.assign(Error('Unsupported redirect'),{status:response.status});
    }
    if(!response.ok) {
      const retryAfter=retryDelay(response.headers.get('retry-after')) || (response.status===429 ? 60000 : 0);
      if(retryAfter) state.blocked=Date.now()+retryAfter;
      await response.body?.cancel();
      throw Object.assign(Error('HTTP '+response.status+' from '+host),{status:response.status,retryAfter});
    }
    if(format==='text') return response.text();
    const rows=await response.json();
    if(feed && Array.isArray(rows)&&rows.length) feedCache={rows,etag:response.headers.get('etag')};
    return rows;
  };
}
export const request=transport();
