import {boardId,jobKey,safeURL} from './identity.js';

const entities={amp:'&',apos:"'",quot:'"',nbsp:' ',lt:'<',gt:'>',ndash:'–',mdash:'—',rsquo:'’',lsquo:'‘',bull:'•'};
export function decode(value) {
  return String(value??'').replace(/&(#x[\da-f]+|#\d+|\w+);/gi,(all,code)=>{
    if(code[0]!=='#') return Object.hasOwn(entities,code)?entities[code]:all;
    const n=Number(code.slice(1).replace(/^x/i,'0x'));
    return n>0 && n<=0x10ffff?String.fromCodePoint(n):all;
  });
}
export function plain(value) {
  return decode(decode(value).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
    .replace(/<(?:br|\/(?:li|p|div|h[1-6]))\b[^>]*>/gi,'\n').replace(/<\/?[a-z][^>]*>/gi,' '))
    .replace(/[^\S\n]+/g,' ').replace(/ *\n[ \n]*/g,'\n').trim();
}
export function strings(values) {
  return [...new Set(values.filter(x=>typeof x==='string').map(s=>s.trim()).filter(Boolean))];
}
export function timestamp(value) {
  if(!value || (typeof value==='string' && !/^\d{4}-\d\d-\d\d/.test(value))) return null;
  const d=new Date(value);
  return Number.isFinite(d.getTime())?d.toISOString():null;
}
export function normalize(board,row) {
  const title=typeof row.title==='string'?plain(row.title):'';
  const url=safeURL(row.url)?.href;
  if(!title || !url || !board.company) throw Error('Missing title, company or HTTPS posting URL');
  const id=board.kind==='greenhouse' && /^\d+$/.test(row.externalId)?'greenhouse:'+row.externalId:jobKey(url);
  const type=typeof row.type==='string' ? row.type : null;
  const date=timestamp(row.posted);
  return {
    id, externalId: String(row.externalId??id), company:board.company, provider:board.kind,
    providerBoard:board.slug?boardId(board):null,
    precisePublication:row.precisePublication??(!!date && /T\d\d:\d\d.*(?:Z|[+-]\d\d:?\d\d)$/i.test(row.posted)),
    source:board.kind==='simplify'?'Simplify':board.kind, title,locations:strings(row.locations||[]),
    description:typeof row.description==='string'?row.description.trim()||null:null,
    type,employmentType:type,remote:typeof row.remote==='boolean'?row.remote:null,
    salaryMin:Number.isFinite(row.salaryMin)?row.salaryMin:null,
    salaryMax:Number.isFinite(row.salaryMax)?row.salaryMax:null,
    salaryUnit:row.salaryUnit||null,currency:row.currency||null,
    posted:date,postedAt:board.kind==='simplify'?null:date,dateLabel:row.dateLabel||'Published',
    url,applicationUrl:safeURL(row.applicationUrl)?.href||url,
    terms:strings(row.terms||[]),degrees:strings(row.degrees||[]),
    revision:row.revision??null
  };
}

// This is a fixed acquisition policy for a shared internship catalog. No profile is read.
export const isStudentRole=j=>/\b(intern(?:s|ship|ships)?|co[- ]?op|student|apprentice(?:ship)?|undergrad\w*|fellowship|early career|freshm[ae]n|sophomore|explore microsoft|microsoft explore|nvidia ignite|amazon propel|google step|meta university|fttp)\b/i.test(j.title+' '+(j.type||''));
