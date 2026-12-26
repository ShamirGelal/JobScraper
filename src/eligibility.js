import {graduationRule} from './graduation.js';

const normalize=s=>s.toLowerCase().replace(/[’‘]/g,"'").replace(/[–—−]/g,'-')
  .replace(/\bu\.s\.(?:a\.)?/g,'us').replace(/\bph\.?d\.?/g,'phd')
  .replace(/\b(jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\./g,'$1')
  .replace(/\s+/g,' ').trim();
const optional=/\b(prefer\w*|desired|ideally|ideal|recommended|optional|bonus|plus|examples?|such as|not required|but not required|encouraged|exceptions?|waiv\w*)\b/;
const required=/\b(must|require[ds]?|only|limited to|restricted to|minimum|at least|open to|need to|eligible applicants)\b/;
const bachelor=/\b(bachelor\w*|undergrad\w*|b\.?s|bsc|b\.?a)\b/;
const advanced=/\b(master'?s|master(?: of| degree)|phd|doctoral|doctorate|mba|graduate (?:students?|research|interns?|program|degree|school))\b/;
const standing=/\b(freshm[ae]n|first[ -]years?|sophomores?|second[ -]years?|juniors?|third[ -]years?|seniors?|fourth[ -]years?)\b/g;
const yearOf=word=>/^(fresh|first)/.test(word)?1:/^(soph|second)/.test(word)?2:/^(junior|third)/.test(word)?3:4;
const classContext=/\b(students?|standing|class|college|university|undergrad\w*|currently|rising|year of study|welcome|applicants?|candidates?|open to|only|must be)\b/;
const checkYear='Check class year';
const checkGrad='Check graduation date';

export function validateProfile(profile) {
  if(!/^\d{4}-(0[1-9]|1[012])$/.test(profile.graduation)) throw Error('Use YYYY-MM for graduation');
  if(typeof profile.preferredTerm!=='string'||!profile.preferredTerm.trim()||
    !Number.isInteger(profile.classYear)||profile.classYear<1) throw Error('Check preferredTerm and classYear');
  for(const key of ['schoolAliases','majorAliases','priorInternships','extraTitlePhrases','ignoreTitlePhrases']) {
    const list=profile[key];
    if(list===undefined && !['extraTitlePhrases','ignoreTitlePhrases'].includes(key)) continue;
    if(!Array.isArray(list)||list.some(x=>typeof x!=='string'||!x.trim())) throw Error('Invalid list for '+key);
  }
}

// Preserve the difference between a preferred qualifications section and a
// mandatory one. HTML adapters retain line breaks for headings and list items.
function* clauses(job) {
  yield {line:normalize(job.title),title:true};
  let soft=false;
  for(const raw of (job.description||'').split(/[\r\n•]+/)) {
    const text=normalize(raw);
    if(/^(?:preferred|desired|nice to have|bonus)(?: qualifications| skills| experience| requirements)?\s*:?\s*$/.test(text)) soft=true;
    if(/^(?:(?:basic|minimum|required|essential) )?(?:qualifications|requirements|skills|experience|eligibility|what you need)\s*:?\s*$/.test(text)) soft=false;
    for(const line of text.split(/[.!?;](?:\s+|$)/)) if(line) yield {line,soft};
  }
}

function namedRestriction(line,profile,pass,review,conflict) {
  const school=line.match(/\b(?:only open to|open only to|limited to|restricted to|open to|exclusively for|only for)\s+([a-z][a-z &'-]{1,55}?)\s+students?\b(?:\s+only)?/) ||
    line.match(/\b(?:only open to|open only to|limited to|restricted to|exclusively for) students? (?:at|from|attending) ([a-z][a-z &'-]{1,55})$/);
  if(school && (school[0].includes('only')||/limited|restricted|exclusively/.test(school[0]))) {
    const name=school[1];
    const known=profile.schoolAliases?.some(a=>normalize(a)===name);
    if(known) pass.add('School matches');
    else {
      // A restriction on a *type* of student does not name a campus.
      const generic=/\b(?:or|and|any|all|accredited|college|undergrad\w*|graduate|engineering|year|based|enrolled|local|us|international|current|full-time|freshm\w+|sophomore|junior|senior|domestic|returning|community|partner|participating|eligible|stem|exchange)\b/;
      const named=/\buniversity\b/.test(name)||!name.includes(' ');
      if(profile.schoolAliases?.length && named && name!=='university' && !generic.test(name))
        conflict.add('Different school required');
      else review.add('Check school restriction');
    }
  }
  const major=line.match(/\b(?:only open to|limited to|restricted to|open to|only)\s+([a-z][a-z &'-]{1,55}?)\s+majors?\b(?:\s+only)?/);
  if(major || /\b(?:major(?:ing)? in|degree in|majors? only)\b/.test(line)) {
    const field=major?.[1]||line.split(/\b(?:major(?:ing)? in|degree in)\b/).at(-1);
    const fits=profile.majorAliases?.some(a=>(' '+field.replace(/[^a-z0-9&]+/g,' ')+' ').includes(' '+normalize(a)+' '));
    if(fits) pass.add('Major matches');
    else if(major && profile.majorAliases?.length && /\bonly\b|limited|restricted/.test(major[0]) &&
      !/\b(engineering|stem|related|or|and)\b/.test(field)) conflict.add('Different major required');
    else review.add('Check eligible majors');
  }
}

function experience(line,profile,pass,review,conflict) {
  const prior=/\b(?:prior|previous|past|completed|had|one|two|\d+\+?)\s+(?:[a-z-]+ ){0,3}internships?\b|\binternship experience\b/.test(line);
  if(!prior && !/\b(?:years?|months?) (?:of )?(?:\w+ ){0,3}experience\b/.test(line)) return;
  const count=profile.priorInternships?.length;
  const none=/\b(?:no|without)\b.{0,25}\b(?:prior|previous|past)\b/.test(line);
  const minimum=/\b(?:two|2\+?)\s+(?:(?:prior|previous|completed|software engineering) )*internships\b/.test(line)?2:1;
  if(none && /not required|necessary|needed|welcome|experience (?:is )?required/.test(line) && !/must have no/.test(line)) return;
  if(prior && count!=null && (required.test(line)||/\bwithout\b/.test(line)) &&
     !/\bor\b|(?:college|university|paid|summer|full.time) internship/.test(line)) {
    if(none && count>0 && /(?:must (?:have|be)|only|limited to|restricted to)/.test(line)) conflict.add('Prior internships disallowed');
    else if(!none && count<minimum) conflict.add('More prior internships required');
    else if(!none && (profile.priorInternships.some(v=>line.includes(normalize(v))) ||
      /\b(?:prior|previous|past|one|completed) internships?\b/.test(line)) && !/\b(?:years?|months?)\b/.test(line)) {
      pass.add('Prior internship matches');
      return;
    }
  }
  review.add('Check experience requirement');
}

export function eligibility(job,profile,geo) {
  const pass=new Set(), review=new Set(), conflict=new Set();
  if(geo.unknown) review.add('Verify U.S. location');
  if(!job.description?.trim()) review.add('Verify eligibility');
  const degrees=(job.degrees||[]).map(normalize);
  if(degrees.length && degrees.every(d=>advanced.test(d)&&!bachelor.test(d))) conflict.add('Graduate degree required');
  if(degrees.some(d=>bachelor.test(d))) pass.add('Undergraduates accepted');
  let early=false;
  const gradResults=new Set();
  for(const {line,soft,title} of clauses(job)) {
    const tentative=soft||optional.test(line)||/\b(?:not limited to|not restricted to|not only|do not need|need not|not mandatory|no requirement|not necessary|not a requirement|not be required|not have to|not require|not need to)\b/.test(line);
    const hard=required.test(line)&&!tentative;
    const grad=graduationRule(line,profile.graduation);
    if(grad) gradResults.add(tentative||/\b(?:also considered|welcome to apply|encouraged to apply)\b/.test(line)?'review':grad);

    if(/\b(?:clearance|citizenship|citizens?|us persons?|sponsor\w*|work authori[sz]\w*|authori[sz]ed to work|visa|itar|export control\w*|permanent residents?)\b/.test(line))
      review.add('Check work restrictions');
    if(/\bgpa\b|grade point average/.test(line)) review.add('Check GPA');
    if(/\b(?:return(?:ing)? to (?:school|university|college)|semester remaining|credit hours?)\b/.test(line)) review.add('Check enrollment');
    if(!tentative) {
      namedRestriction(line,profile,pass,review,conflict);
      experience(line,profile,pass,review,conflict);
    } else if(/\b(?:internship experience|prior internship|major|degree in)\b/.test(line)) review.add('Check preferred qualifications');

    if(advanced.test(line) && !bachelor.test(line)) {
      if(!tentative && (title || /\b(?:must (?:currently )?be|must (?:have|hold)|only open to|limited to|restricted to|requires?|must be pursuing)\b.{0,60}\b(?:master'?s|master of|phd|graduate|doctoral|mba)\b|\b(?:master'?s?|phd|graduate students?|doctoral|mba)(?: degree| students?)? (?:only|required)\b/.test(line))
        && (title || !/\b(?:or equivalent|or related experience|mentor|report to|work with)\b/.test(line))) conflict.add('Graduate degree required');
      else review.add('Check degree requirement');
    } else if(bachelor.test(line)) pass.add('Undergraduates accepted');

    const years=[...line.replace(/\b(?:senior|junior) (?:staff|engineers?|developers?|leaders?|scientists?|management|managers?|team|mentors?)\b/g,'').matchAll(standing)].map(m=>yearOf(m[0]));
    const all=/\ball (?:class years|undergraduates|class levels)\b/.test(line);
    const future=/\b(?:rising|upcoming|by|at (?:the )?start|entering|upon|next|when (?!applying)|during|at the time of the internship)\b/.test(line);
    const negative=/\b(?:no (?:freshmen|first[ -]year students)|(?:freshmen|first[ -]year students) (?:are )?(?:not eligible|ineligible|not accepted)|excluding freshmen)\b/.test(line);
    if(negative && profile.classYear===1 && !tentative) conflict.add('First-year students excluded');
    if(all || (years.includes(1)&&!negative&&!future&&(title||classContext.test(line)||/\bfreshm[ae]n\b/.test(line)))) early=true;
    if(years.length && (title||classContext.test(line)||hard||tentative||/\bcurrent\b/.test(line))) {
      const minimum=/\b(?:at least|minimum|or higher|or above|or greater|or later|or beyond)\b|\+/.test(line);
      const fits=years.includes(profile.classYear)||(minimum && profile.classYear>=Math.min(...years));
      if(tentative||future||negative||/\b(?:high school|mentor|work with|reports? to|prior to|completed)\b/.test(line)) review.add(checkYear);
      else if(fits) pass.add('Class year matches');
      else if((hard || /\bcurrent (?:junior|senior|sophomore)|\bjunior or senior standing\b/.test(line))
        && !/\b(?:or equivalent|or related|or have|or be|or pursuing)\b/.test(line)) conflict.add('Class year outside allowed years');
      else review.add(checkYear);
    }
    if(all) pass.add('Class year matches');
    if(/\b(?:penultimate|final) year\b/.test(line)) {
      if(hard && !future && profile.classYear===1 && !years.includes(1) && !/\bor equivalent\b/.test(line)) conflict.add('Final or penultimate year required');
      else review.add(checkYear);
    }
    if(/\b(?:final|last) internship before graduat|graduate within|remaining (?:terms?|semesters?)\b/.test(line)) review.add(checkGrad);
    const completed=line.match(/\bcompleted (?:at least )?(one|two|three|[123]) (?:full |academic )?years? of (?:college|university|undergraduate)/);
    if(completed) {
      const n=Number(completed[1])||['','one','two','three'].indexOf(completed[1]);
      if(hard && !future && n>=profile.classYear && /\b(?:at (?:the )?time of application|when applying|currently|already)\b/.test(line))
        conflict.add('Insufficient completed college years at application');
      else review.add('Check completed coursework');
    }
  }
  if(gradResults.size>1 || gradResults.has('review')) review.add(checkGrad);
  else if(gradResults.has('conflict')) conflict.add('Graduation outside required dates');
  else if(gradResults.has('pass')) pass.add('Graduation matches');
  if(!pass.has('Class year matches') && !pass.has('Graduation matches')) review.add(checkYear);
  return {early,flags:[...review],reasons:[...pass],conflicts:[...conflict]};
}
