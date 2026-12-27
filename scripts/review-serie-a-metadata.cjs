// Read-only review of missing Serie A club fields. Writes a local proposal file.
const fs = require('fs');
const { createClient } = require('@supabase/supabase-js');
const env = Object.fromEntries(fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)
  .filter(line => line && !line.startsWith('#')).map(line => {
    const i = line.indexOf('=');
    return [line.slice(0, i), line.slice(i + 1).replace(/^['"]|['"]$/g, '')];
  }));
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.TARGET_SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function wiki(params) {
  const url = new URL('https://www.wikidata.org/w/api.php');
  for (const [k, v] of Object.entries({ format: 'json', maxlag: 5, ...params })) url.searchParams.set(k, v);
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': 'Value90/1.0 football data review', Accept: 'application/json' }, signal: AbortSignal.timeout(25000) });
    if (res.status === 429 || res.status === 503) {
      await pause(Math.max(Number(res.headers.get('retry-after')) || 0, 30 * (attempt + 1)) * 1000);
      continue;
    }
    if (!res.ok) throw Error(`Wikidata ${res.status}`);
    const data = await res.json();
    if (data.error?.code === 'maxlag') { await pause(30000); continue; }
    await pause(2500);
    return data;
  }
  throw Error('Wikidata rate limit');
}
function values(entity, property) {
  return (entity?.claims?.[property] || []).filter(c => c.rank !== 'deprecated' && !c.qualifiers?.P582)
    .map(c => c.mainsnak?.datavalue?.value).filter(Boolean);
}
function normalize(s) {
  return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\b(fc|cf|ac|as|us|ssc|ss|calcio|club|football|sporting|1913|1907|1909|1908|1900)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}
async function main() {
  const { data: memberships, error } = await db.from('hist_team_competitions')
    .select('team_id,team:teams(id,name,active,city,stadium,foundation_year,stadium_capacity)')
    .eq('competition_id', 7).in('season_id', [1, 2]);
  if (error) throw error;
  const teams = [...new Map(memberships.filter(x => x.team?.active).map(x => [x.team_id, x.team])).values()]
    .filter(t => [t.city, t.stadium, t.foundation_year, t.stadium_capacity].some(x => x == null));
  const searches = [];
  for (const team of teams) {
    const result = await wiki({ action: 'wbsearchentities', search: team.name, language: 'en', limit: 7 });
    searches.push({ team, ids: (result.search || []).map(x => x.id) });
  }
  const ids = [...new Set(searches.flatMap(x => x.ids))];
  const entities = {};
  for (let i = 0; i < ids.length; i += 40) Object.assign(entities, (await wiki({ action: 'wbgetentities', ids: ids.slice(i, i + 40).join('|'), props: 'claims|labels|aliases', languages: 'en|it|es' })).entities);
  const proposals = searches.map(({ team, ids }) => {
    const candidates = ids.map(id => entities[id]).filter(e => e && values(e, 'P17').some(v => v.id === 'Q38')
      && values(e, 'P31').some(v => v.id === 'Q476028') && values(e, 'P118').some(v => v.id === 'Q15804'))
      .filter(e => [...Object.values(e.labels || {}).map(v => v.value), ...Object.values(e.aliases || {}).flat().map(v => v.value)]
        .some(label => normalize(label) === normalize(team.name)));
    if (candidates.length !== 1) return { teamId: team.id, name: team.name, review: 'unverified', candidates: candidates.map(e => e.id) };
    const e = candidates[0];
    const singleId = property => { const ids = [...new Set(values(e, property).map(v => v.id).filter(Boolean))]; return ids.length === 1 ? ids[0] : null; };
    const inception = values(e, 'P571').find(v => v.precision >= 9)?.time;
    return { teamId: team.id, name: team.name, source: `https://www.wikidata.org/wiki/${e.id}`, venueId: singleId('P115'), cityId: singleId('P159'), year: inception ? Number(inception.slice(1, 5)) : null,
      missing: { city: team.city == null, stadium: team.stadium == null, year: team.foundation_year == null, capacity: team.stadium_capacity == null } };
  });
  const detailIds = [...new Set(proposals.flatMap(p => [p.venueId, p.cityId]).filter(Boolean))];
  const details = {};
  for (let i = 0; i < detailIds.length; i += 40) Object.assign(details, (await wiki({ action: 'wbgetentities', ids: detailIds.slice(i, i + 40).join('|'), props: 'claims|labels', languages: 'es|it|en' })).entities);
  for (const p of proposals) if (p.source) {
    const label = id => details[id]?.labels?.it?.value || details[id]?.labels?.en?.value || null;
    p.city = label(p.cityId); p.stadium = label(p.venueId);
    const caps = [...new Set(values(details[p.venueId], 'P1083').map(v => Number(v.amount)).filter(Number.isSafeInteger))];
    p.capacity = caps.length === 1 ? caps[0] : null;
  }
  fs.writeFileSync('database/repairs/serie-a-metadata-review.json', JSON.stringify(proposals, null, 2));
  console.log(JSON.stringify({ reviewed: proposals.length, verified: proposals.filter(p => p.source).length }));
}
main().catch(error => { console.error(error.message || error); process.exitCode = 1; });
