import {eligibility} from './eligibility.js';

const areas = [
  ['AI / ML', /\b(ai|ml|mlops|deep learning|machine learning|artificial intelligence|computer vision|nlp|llms?|generative ai|genai|applied scien(?:ce|tist)|data scien(?:ce|tist)|perception|neural networks?|reinforcement learning)\b/i],
  ['Embedded', /\b(firmware|embedded|microcontrollers?|rtos|avionics|linux kernel)\b/i],
  ['Robotics', /\b(robot(?:ic)?s?|autonom(?:y|ous)|mechatronics|motion planning|controls? engineer(?:ing)?|self[- ]driving|robotic systems)\b/i],
  ['Hardware / ECE', /\b(hardware|electrical|electronics?|computer engineering|ece|ee|fpga|asic|soc|rtl|vlsi|circuit(?:s| design)?|semiconductor|silicon|chip design|board design|pcb|eda|rf|radio frequency|signal processing|design verification|digital design|power systems|microelectronics|photonics|cpu|gpu|analog|mixed[- ]signal|validation engineer(?:ing)?)\b/i],
  ['Quant', /\b(quant(?:itative)? (?:dev\w*|research\w*|trad\w*|engineer\w*|analyst)|algorithmic trading|trading systems|trading technology)\b/i],
  ['Software', /\b(software|developer|development engineer(?:ing)?|programmer|programming|full[ -]?stack|back[ -]?end|front[ -]?end|swe|sde|sdet|web development|mobile engineer(?:ing)?|android|ios|devops|infrastructure engineer(?:ing)?|site reliability|platform engineer(?:ing)?|cloud engineer(?:ing)?|data engineer(?:ing)?|systems? engineer(?:ing)?|computer science|distributed systems|test automation|network engineer(?:ing)?|cybersecurity engineer(?:ing)?)\b/i],
  ['Early talent', /\b(freshm[ae]n|first[ -]year|sophomore|explore microsoft|microsoft explore|nvidia ignite|amazon propel|google step|meta university|first[ -]year trading and technology program|fttp)\b/i]
];
const intern = /\b(interns?|internships?|co[ -]?op(?:erative education)?|student trainee|working student|undergraduate researcher)\b/i;
const excluded = /\b(business development|sales development|real estate|talent acquisition|account executive|technical recruit(?:er|ing)|product marketing|developer relations marketing|software sales|ai sales|hr|social media|finance and accounting|human resources)\b/i;
const states = /\b(AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|PR)\b/;
const statesFull = /\b(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|wisconsin|wyoming|district of columbia|puerto rico)\b/i;
const local = /\b(VA|MD|DC|D\.C|Maryland|District of Columbia|Charlottesville|Arlington, VA|Herndon|McLean|Reston|Tysons|Chantilly|Baltimore|Fairfax|Blacksburg)\b|(?<!West )\bVirginia\b/i;
const cities = /\b(nyc|san francisco|bay area|san diego|santa clara|seattle|boston|chicago|los angeles|palo alto|san jose|austin|dallas|denver|houston|philadelphia|pittsburgh|atlanta|raleigh|bellevue|cupertino|sunnyvale|menlo park|mountain view|redmond|san mateo|san antonio|las vegas|brooklyn|miami|detroit|minneapolis|boulder|phoenix|san carlos|irvine|fremont|oakland|bentonville|silicon valley)\b/i;
const foreign = /\b(Canada|Toronto|Vancouver, BC|Quebec|Calgary|Ontario|Montreal|British Columbia|UK|United Kingdom|England|London|Dublin|Ireland|Australia|New Zealand|India|Poland|Spain|Germany|France|China|Brazil|Japan|Taiwan|Korea|Israel|Singapore|Netherlands|Hong Kong|Europe|EMEA|LATAM|Mexico|APAC|Bengaluru|Bangalore|Berlin|Greece|Switzerland|Sweden|Finland|Italy|Denmark|Belgium|Indonesia|Philippines|Madrid|Glasgow|Portugal|Pakistan|Austria|South Africa|Vietnam|Türkiye|Argentina|Chile|Colombia|Tbilisi)\b/i;
const country = /\b(united states|usa|u\.?s\.?a?)\b/i;

export function geography(locations) {
  const parts = locations.flatMap(s => s.split(/\s*[;|]\s*|\s+\/\s+/)).map(s => s.trim()).filter(Boolean);
  let us = false, nearby = false, remote = false, unconfirmed = !parts.length;
  for (const s of parts) {
    const home = country.test(s) || states.test(s) || local.test(s) || statesFull.test(s) || cities.test(s) || /\bSF\b/.test(s);
    if (foreign.test(s.replace(/\bNew Mexico\b/gi,'')) && !country.test(s) && !states.test(s.replace(/\bIN\b/g,''))) continue;
    const telework = /\b(remote|anywhere|distributed)\b/i.test(s);
    if (home) {
      us = true;
      nearby ||= local.test(s);
      remote ||= telework;
    } else if (/^(?:remote|anywhere|worldwide|global|multiple locations|north america|various|distributed|americas|tbd)(?:\s*[-,() ]\s*(?:remote|anywhere|worldwide|north america|americas|global))?\)?$/i.test(s)) {
      unconfirmed = true;
      remote ||= telework;
    }
  }
  return us || unconfirmed ? {nearby, remote, unknown: !us} : null;
}

export function titleArea(title, type, config) {
  if(/\bgo[- ]to[- ]market\b/i.test(title)) return null;
  const early = areas.at(-1)[1].test(title);
  if (!intern.test(title + ' ' + type) && !(early && /\b(program|explore|ignite|propel|step|university|fellowship|fttp|summit)\b/i.test(title))) return null;
  if (excluded.test(title) || config.ignoreTitlePhrases.some(x => title.toLowerCase().includes(x.toLowerCase()))) return null;
  if (/\b(product manag\w*|project manag\w*|program manag\w*|accounting|marketing intern|business analyst)\b/i.test(title) && !/engineer/i.test(title)) return null;
  if(/\badas\b/i.test(title)) return 'Robotics';
  if(/\breverse engineer(?:ing)?\b/i.test(title)) return 'Software';
  return areas.find(([,pattern]) => pattern.test(title))?.[0] ??
    (config.extraTitlePhrases.some(x => title.toLowerCase().includes(x.toLowerCase())) ? 'Custom' : null);
}

export function assess(job, config, now = Date.now()) {
  const area = titleArea(job.title, job.type, config);
  if (!area) return {status:'outside',reasons:['Outside target roles']};
  const geo = geography(job.locations||[]);
  if (!geo) return {status:'excluded',reasons:['Outside U.S. search']};
  if (job.remote === true) geo.remote = true;
  const {early,flags,reasons,conflicts}=eligibility(job,config,geo);
  if(conflicts.length) return {status:'excluded',reasons:conflicts};
  const terms = (job.terms || []).filter(t => /20\d{2}/.test(t));
  if (!terms.length) {
    const termTitle=job.title.replace(/\b(?:class(?:es)? of|graduat\w*|degree completion)\b[^|;]*/ig,'');
    const t = termTitle.match(/\b(?:summer|spring|fall|winter|autumn)\s*[-,/]?\s*20\d{2}\b|\b20\d{2}\s+(?:summer|spring|fall|winter|autumn)\b/i);
    const bare = !/\b(?:graduat\w*|class(?:es)? of|degree completion)\b/i.test(job.title) && job.title.match(/\b20\d{2}\b/);
    if (t || bare) terms.push((t || bare)[0]);
  }
  if (terms.length && terms.every(t => {
    const y = Number(t.match(/20\d{2}/)[0]);
    const end = /spring/i.test(t) ? 6 : /summer/i.test(t) ? 9 : 12;
    return Date.UTC(y, end, 1) <= now || y > Number(config.graduation.slice(0,4));
  })) return {status:'excluded',reasons:['Outside internship dates']};
  const preferred = terms.some(t => t.toLowerCase().includes(config.preferredTerm.toLowerCase()) ||
    config.preferredTerm.split(' ').every(s => t.toLowerCase().includes(s.toLowerCase())));
  const priority = (geo.nearby ? 5 : geo.remote ? 3 : 0) + (preferred ? 3 : !terms.length ? 1 : 0) + (early ? 2 : 0);
  const status=flags.length?'review':'compatible';
  const fit={eligibility:status,reasons,area, ...geo, early, priority, flags, preferred, term: terms.join(' / ') || 'Term unspecified'};
  return {status,reasons:[...flags,...reasons],fit};
}

export function match(job,config,now) {
  return assess(job,config,now).fit??null;
}
