// Dates are inclusive intervals. A bare year covers all twelve months.
// Only read dates attached to graduation language, never a season in isolation.
const months='jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const month='jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const date='(?:(?:'+month+'|spring|summer|winter|fall|autumn)\\.?[ ,]+|(?:0?[1-9]|1[012])/)?20\\d\\d(?:-(?:0[1-9]|1[012]))?\\b';
const anchor=/\b(?:graduat(?:e(?! (?:student|school|program|degree|research|intern))|ing|ion)(?: (?:dates?|window|range|year))?|class(?:es)? of|degree completion|grad date)\b/i;
const prefix=/^[\s:,-]*(?:(?:is|must be|expected|should be|will be|of|in|on(?! or)|the|a|year|during|from|between|for|around|approximately)\s+)*(no earlier than|no later than|on or after|on or before|at least|after|before|by)?\s*/i;
const nextDate=new RegExp('^('+date+')','i');
const join=/^\s*(-|to|through|and|or|\/|,)\s*(?:(?:and|or|class of|in)\s+)*/i;
const suffix=/^\s*(or later|or after|or earlier|or before|and later|and beyond|\+)/i;

function bounds(value) {
  const year=Number(value.match(/20\d\d/)[0])*100;
  const numeric=value.match(/^(\d{1,2})\/|-(\d\d)$/);
  const m=numeric?Number(numeric[1]||numeric[2]):months.indexOf(value.slice(0,3))+1;
  if(m) return [year+m,year+m];
  if(/^[a-z]/.test(value)) return [year+1,year+12,true];
  return [year+1,year+12];
}

export function graduationRule(line, graduation) {
  const marker=anchor.exec(line);
  if(!marker) return;
  const tail=line.slice(marker.index+marker[0].length);
  const [lead,op]=prefix.exec(tail);
  let rest=tail.slice(lead.length);
  const first=nextDate.exec(rest)?.[0];
  if(!first) {
    if(/\b20\d\d\b/.test(tail.slice(0,65)) || /\b(?:window|range|dates?)\b/.test(marker[0])) return 'review';
    return;
  }
  const grad=Number(graduation.replace('-',''));
  const dates=[bounds(first)];
  const joins=[];
  rest=rest.slice(first.length);
  while(rest) {
    const link=join.exec(rest);
    if(!link) break;
    const value=nextDate.exec(rest.slice(link[0].length))?.[0];
    if(!value) break;
    joins.push(link[1]);
    dates.push(bounds(value));
    rest=rest.slice(link[0].length+value.length);
  }
  if(/\b(?:around|approximately)\b/.test(lead) || (dates.length===1 && /\bbetween\b/.test(lead)) || /\b20\d\d\b/.test(rest) ||
     /^\s*(?:or\b(?! later| after| earlier| before)|[-/]|to\b|through\b)/.test(rest)) return 'review';
  // A season that overlaps the applicant's year requires review. A window
  // ending in a previous year is a conflict regardless of the semester dates.
  if(dates.some(([a,b,season])=>season && grad>=a && grad<=b)) return 'review';
  const [start,end]=dates[0];
  const post=suffix.exec(rest)?.[1];
  if(!post && /^(?:or |and )?(?:later|earlier|above|beyond|after|before)/.test(rest.trimStart())) return 'review';
  if(dates.length>1) {
    if(op || post) return 'review';
    if(joins.every(j=>['or','/',','].includes(j))) return dates.some(([a,b])=>grad>=a&&grad<=b)?'pass':'conflict';
    if(dates.length!==2 || dates[1][1]<start) return 'review';
    return grad>=start && grad<=dates[1][1]?'pass':'conflict';
  }
  if(op && post) return 'review';
  switch(op||post) {
    case 'after': return grad>end?'pass':'conflict';
    case 'before': return grad<start?'pass':'conflict';
    case 'or later': case 'or after': case 'and later': case 'and beyond': case '+':
    case 'on or after': case 'no earlier than': case 'at least': return grad>=start?'pass':'conflict';
    case 'by': case 'no later than': case 'on or before':
    case 'or before': case 'or earlier': return grad<=end?'pass':'conflict';
    default: return grad>=start && grad<=end?'pass':'conflict';
  }
}
