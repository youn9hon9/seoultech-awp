// Deterministic evidence checks: never turn LLM prose into venue facts.
const DAY = 86400000;
const normalized = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
function distance(a, b) {
  if (![a?.latitude,a?.longitude,b?.latitude,b?.longitude].every(Number.isFinite)) return Infinity;
  const rad = Math.PI / 180, x = (a.longitude-b.longitude)*rad*Math.cos((a.latitude+b.latitude)/2*rad), y=(a.latitude-b.latitude)*rad;
  return 6371*Math.hypot(x,y);
}
function matchPlace(candidate, places, area) {
  const addr = s => normalized(s).replace('서울특별시','서울');
  const name=normalized(candidate.name), address=addr(candidate.address);
  const district = s => String(s || '').match(/(?:^|\s)([가-힣]+(?:구|군))(?=\s|$)/)?.[1] || '';
  const nameTokens = s => String(s || '').normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u)
    .map(token => token.replace(/점$/, ''))
    .filter(token => token.length >= 2 && !['카페','스터디룸','스터디카페','회의실','서울'].includes(token));
  const candidateTokens = nameTokens(candidate.name);
  const matches=places.filter(p => {
    const pn=normalized(p.name), pa=addr(p.address);
    const shared = candidateTokens.filter(token => nameTokens(p.name).includes(token));
    const nameMatch=pn===name || (name.length>=3 && pn.includes(name)) || shared.length>=2;
    const addressMatch=address.length>=5 && pa.length>=5 && (pa.includes(address) || address.includes(pa));
    // Places can return a lot-number address for a grounded street address, or
    // reorder a business name. Only accept that fallback for one nearby result
    // in the same district; never override a conflicting street number.
    const sameDistrict = district(candidate.address) && district(candidate.address)===district(p.address);
    const candidateStreet = String(candidate.address || '').match(/[가-힣\d]+(?:로|길)\s*\d+(?:-\d+)?/u)?.[0];
    const placeStreet = String(p.address || '').match(/[가-힣\d]+(?:로|길)\s*\d+(?:-\d+)?/u)?.[0];
    const streetConflict = candidateStreet && placeStreet && addr(candidateStreet)!==addr(placeStreet);
    const nearbyFallback = !streetConflict && sameDistrict && distance(p,area)<=2 && (pn===name || shared.length>=2);
    return nameMatch && (addressMatch || nearbyFallback || (pn===name && !address && distance(p,area)<=2)) && distance(p,area)<=5;
  });
  return matches.length===1 ? matches[0] : null;
}
const ymd = (d) => d && Number.isInteger(d.year) && Number.isInteger(d.month) && Number.isInteger(d.day)
  ? `${d.year}-${String(d.month).padStart(2,'0')}-${String(d.day).padStart(2,'0')}` : null;
function openingEvidence(place, {date,start,end}, now=Date.now()) {
  if (['CLOSED_PERMANENTLY','CLOSED_TEMPORARILY'].includes(place.businessStatus)) return {status:'closed',basis:'business_status'};
  if (place.utcOffsetMinutes!==540) return {status:'unknown',basis:'timezone_unavailable'};
  const from=Date.parse(`${date}T00:00:00+09:00`)+start*60000, to=Date.parse(`${date}T00:00:00+09:00`)+end*60000;
  if (!Number.isFinite(from)||!Number.isFinite(to)||to<=from) return {status:'unknown',basis:'invalid_time'};
  const today=new Date(now+540*60000).toISOString().slice(0,10), horizon=Date.parse(`${today}T00:00:00+09:00`);
  const current=from>=horizon && to<=horizon+7*DAY && place.currentOpeningHours;
  const hours=current || place.regularOpeningHours;
  if (!hours || !Array.isArray(hours.periods)) return {status:'unknown',basis:'hours_unavailable'};
  const basis=current?'dated_hours':'regular_hours';
  if (!hours.periods.length) return {status:current?'closed':'regular_closed',basis};
  const ranges=[];
  let malformed=false;
  for(const p of hours.periods) {
    if (p.open?.day===0 && (p.open.hour||0)===0 && (p.open.minute||0)===0 && !p.close) {ranges.push([-Infinity,Infinity]);continue;}
    if (!p.open || !p.close) {malformed=true;continue;}
    const min=x => (x.hour||0)*60+(x.minute||0);
    if (current) {
      const od=ymd(p.open.date), cd=ymd(p.close.date);
      if (!od || !cd) {malformed=true;continue;}
      ranges.push([Date.parse(`${od}T00:00:00+09:00`)+min(p.open)*60000,Date.parse(`${cd}T00:00:00+09:00`)+min(p.close)*60000]);
    } else {
      if (![p.open.day,p.close.day].every(x=>Number.isInteger(x)&&x>=0&&x<=6)) {malformed=true;continue;}
      const weekday=new Date(`${date}T00:00:00Z`).getUTCDay(), sunday=Date.parse(`${date}T00:00:00+09:00`)-weekday*DAY;
      for(const week of [-1,0,1]) {
        const a=sunday+(p.open.day+week*7)*DAY+min(p.open)*60000;
        let b=sunday+(p.close.day+week*7)*DAY+min(p.close)*60000;
        if(b<=a) b+=7*DAY;
        ranges.push([a,b]);
      }
    }
  }
  // Cover the full meeting, including breaks and overnight periods.
  ranges.sort((a,b)=>a[0]-b[0]); let covered=from;
  for(const [a,b] of ranges) if(a<=covered && b>covered) covered=b;
  if(covered>=to) return {status:current?'open':'regular_open',basis};
  return {status:malformed?'unknown':current?'closed':'regular_closed',basis};
}
function evaluate(place, meeting, needs='', now=Date.now()) {
  const opening=openingEvidence(place,meeting,now);
  const rating=Number.isFinite(place.rating)&&place.rating>=1&&place.rating<=5 ? place.rating : null;
  const review_count=Number.isInteger(place.userRatingCount)&&place.userRatingCount>=0 ? place.userRatingCount : null;
  const topics=[['conversation',/대화|이야기|conversation|talk/i],['quiet',/조용|소음|시끄|quiet|nois/i],['seating',/좌석|테이블|자리|넓|seat|table|spacious/i],['work',/콘센트|와이파이|노트북|공부|스터디|socket|wifi|laptop|study/i]];
  const requested=topics.filter(([,re])=>re.test(needs));
  const relevant=place.reviews?.filter(r=>(requested.length?requested:topics).some(([,re])=>re.test(r.text?.text||r.originalText?.text||''))) || [];
  const reviews=relevant.slice(0,3).map(r=>({text:(r.text?.text||r.originalText?.text||'').slice(0,2500),rating:r.rating??null,author:r.authorAttribution?.displayName||'',author_url:r.authorAttribution?.uri||'',url:r.googleMapsUri||'',published_at:r.publishTime||''}));
  // Rating is weighted by the number of ratings; relevant reviews improve evidence coverage,
  // not presumed sentiment or a guarantee that a stated requirement is satisfied.
  const score=(opening.status==='open'?100:opening.status==='regular_open'?50:0)+(rating===null?0:rating*Math.log1p(Math.min(review_count||0,10000)))+Math.min(reviews.length,3);
  return {opening,rating,review_count,reviews,score,checked_at:now};
}
function describe(e, english=false) {
  const opening={open:['조회된 날짜별 영업시간에 약속 전체 시간이 포함됩니다.','The fetched dated hours cover the full meeting.'],regular_open:['정기 영업시간에는 약속 시간이 포함되지만 해당 날짜의 특별 영업은 확인되지 않았습니다.','Regular hours cover the meeting; date-specific exceptions are unverified.'],closed:['조회된 영업정보와 약속 시간이 맞지 않습니다.','The fetched business hours do not cover this meeting.'],regular_closed:['정기 영업시간과 약속 시간이 맞지 않습니다.','Regular hours do not cover this meeting.'],unknown:['약속 시간의 영업 여부를 확인할 수 없습니다.','Opening hours for the meeting could not be verified.']}[e.opening.status];
  const parts=[opening[english?1:0]];
  parts.push(e.rating===null ? (english?'Rating unavailable.':'평점 정보 없음.') : english?`Google Maps rating ${e.rating}/5.`:`Google Maps 평점 ${e.rating}/5.`);
  parts.push(e.review_count===null ? (english?'Rating count unavailable.':'평가 수 정보 없음.') : english?`${e.review_count} ratings (including ratings without text).`:`평가 ${e.review_count}개(텍스트 없는 평가 포함).`);
  parts.push(e.reviews.length ? (english?`${e.reviews.length} returned reviews mention meeting-related topics; read the opinions below.`:`응답된 리뷰 중 모임 관련 주제를 언급한 리뷰 ${e.reviews.length}개를 참고했습니다. 아래 의견을 확인하세요.`) : (english?'No relevant reviews were returned.':'관련 리뷰가 반환되지 않았습니다.'));
  return parts.join(' ');
}
module.exports={matchPlace,openingEvidence,evaluate,describe};
