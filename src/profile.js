import {existsSync,readFileSync} from 'node:fs';

// Never load crawler settings or secrets from the ignored applicant profile.
export function readProfile(path) {
  if(!existsSync(path)) return {};
  const profile=JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
  const keys=['graduation','classYear','schoolAliases','majorAliases','priorInternships'];
  if(!profile || typeof profile!=='object'||Array.isArray(profile)||Object.keys(profile).some(k=>!keys.includes(k)))
    throw Error('Unexpected profile format. Allowed fields are '+keys.join(', '));
  return profile;
}
