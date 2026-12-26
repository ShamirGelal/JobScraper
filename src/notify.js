import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFileSync} from 'node:fs';
import {safeURL} from './sources.js';

const script = readFileSync(new URL('./notify.ps1',import.meta.url),'utf8');

export async function notify(job) {
  if (process.platform !== 'win32') throw Error('Desktop alerts require Windows');
  if (job && !safeURL(job.applicationUrl||job.url)) throw Error('Invalid application URL');
  const data = job ? {
    RADAR_TITLE: (job.company+' | '+job.title).slice(0,140),
    RADAR_BODY: [(job.locations.join(' / ') || 'Location unknown').slice(0,90),job.term,
      job.flags[0]||job.reasons?.[0],job.source==='Simplify'?'Feed lead':'Employer board'].filter(Boolean).join(' · '),
    RADAR_LINK: job.applicationUrl||job.url
  } : {
    RADAR_TITLE:'Internship Radar | Test alert',
    RADAR_BODY:'Desktop delivery test. New matches will include a link to the posting.',
    RADAR_LINK:''
  };
  const env = {...process.env,...data};
  delete env.FIRECRAWL_API_KEY;
  // Only the bundled script is executable. Titles, descriptions and links stay in environment variables.
  const {stdout} = await promisify(execFile)('powershell.exe',
    ['-NoProfile','-NonInteractive','-STA','-Command',script],{env,windowsHide:true,timeout:25000});
  if (!/Windows notification|Desktop popup/.test(stdout)) throw Error('Notification did not complete');
  return stdout.trim();
}
