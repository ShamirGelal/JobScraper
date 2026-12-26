import {newestFirst} from './postings.js';
import {readFileSync, writeFileSync, renameSync} from 'node:fs';
import {safeURL} from './sources.js';
import {discoveryStatus} from './discovery/registry.js';

const template = readFileSync(new URL('./dashboard.html',import.meta.url),'utf8');

export function render(data) {
  const jobs = data.jobs.filter(j=>safeURL(j.url)).map(({description, degrees, id, ...job})=>job).sort(newestFirst);
  const events=(data.events||[]).map(({at,type,title,company,changed})=>({at,type,title,company,changed}));
  const json = JSON.stringify({...data,jobs,events}).replaceAll('<','\\u003c');
  return template.replace('/*RADAR_DATA*/',()=>json);
}

export function dashboard(store,path,config,{live=false,sample=false,controls}={}) {
  const ids = new Set(JSON.parse(store.meta('ids') || '[]'));
  const jobs=store.listings();
  const notifications={enabled:store.notificationsEnabled(),endpoint:controls?.endpoint,key:controls?.key};
  const html = render({jobs, notifications, sources:store.status().filter(s=>ids.has(s.id)),
    events:store.events({profile:'default',limit:50,excludeBaseline:true}),
    lastScan:Number(store.meta('lastScan')),discovery:discoveryStatus(store,config),preferred:config.preferredTerm,live,sample});
  writeFileSync(path+'.tmp',html);
  renameSync(path+'.tmp',path);
  return jobs;
}
