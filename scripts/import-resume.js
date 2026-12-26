import {mkdirSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {importResume,readResume} from '../src/resume.js';

function main() {
  const [source,flag,...extra]=process.argv.slice(2);
  if(!/\.(txt|md|tex)$/i.test(source) || flag && flag!=='--replace' || extra.length)
    throw Error('Usage: npm run resume:import -- path/to/resume.txt [--replace] (also .md or .tex)');
  if(statSync(source).size>256*1024) throw Error('Use a text résumé up to 256 KiB.');
  const dir=new URL('../.radar/',import.meta.url);
  const target=new URL('resume.json',dir);
  const resume=importResume(readFileSync(source,'utf8'));
  const prior=readResume(target);
  if(prior && !flag) throw Error('Résumé already exists. Review .radar/resume.json or use --replace.');
  if(!resume.interests.length && prior?.interests) resume.interests=prior.interests;
  mkdirSync(dir,{recursive:true});
  writeFileSync(target,JSON.stringify(resume,null,2)+'\n',{flag:prior?'w':'wx',mode:0o600});
  for(const [key,terms] of Object.entries(resume)) console.log(key,terms.length);
  console.log('Review .radar/resume.json, add any missing terms and career interests, then restart Radar.');
}
try {main();} catch(error) {console.error(error.message);process.exitCode=1;}
