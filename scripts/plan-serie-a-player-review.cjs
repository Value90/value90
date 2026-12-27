// Read-only production review. The output is a proposal, never applied by this script.
const fs = require('fs');
const { createClient } = require('@supabase/supabase-js');
const env = Object.fromEntries(fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)
  .filter(x => x && !x.startsWith('#')).map(x => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1).replace(/^['"]|['"]$/g, '')]; }));
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.TARGET_SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\b(fc|cf|club|de|del|the|afc|sc)\b/g, ' ').replace(/[^a-z0-9]/g, '');
function parts(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); }
function nameMatch(a, b, short = '') {
  if (norm(a) && [norm(b), norm(short)].includes(norm(a))) return true;
  const x = parts(a), y = parts(b);
  if (x.length === 1 && x[0].length >= 4 && y.some(part => part.startsWith(x[0]))) return true;
  return x.length >= 2 && y.length >= 2 && x[0].length === 1 && y[0].startsWith(x[0])
    && (x.slice(1).join('') === y.slice(1).join('') || x.at(-1) === y.at(-1));
}
function similarity(a, b) {
  const x = norm(a), y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const left = new Set(parts(a)), right = new Set(parts(b));
  const common = [...left].filter(t => right.has(t)).length;
  let score = common ? 2 * common / (left.size + right.size) : 0;
  if (Math.abs(x.length - y.length) / Math.max(x.length, y.length) > .55) return score;
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const row = [i];
    for (let j = 1; j <= y.length; j++) row[j] = Math.min(row[j-1]+1, prev[j]+1, prev[j-1]+(x[i-1] === y[j-1] ? 0 : 1));
    prev = row;
  }
  return Math.max(score, 1 - prev[y.length] / Math.max(x.length, y.length));
}
async function pages(table, columns, filter) {
  const rows = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await filter(db.from(table).select(columns)).range(i, i + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  const matches = await pages('matches', 'id', q => q.eq('competition_id', 7).in('season_id', [1,2]).eq('status','Jugado').order('id'));
  const keys = new Set();
  for (let i = 0; i < matches.length; i += 15) {
    const rows = await pages('external_player_mappings', 'external_player_key', q => q.eq('provider','highlightly')
      .eq('status','pending').is('player_id',null).in('match_id', matches.slice(i,i+15).map(m => m.id)));
    rows.forEach(r => keys.add(r.external_player_key));
  }
  const all = [];
  const keyList = [...keys];
  for (let i = 0; i < keyList.length; i += 40) all.push(...await pages('external_player_mappings',
    'external_player_key,external_player_id,source_name,player_id,position_id,team_id,season_id,match_id',
    q => q.eq('provider','highlightly').eq('status','pending').in('external_player_key',keyList.slice(i,i+40)).order('match_id')));
  const players = await pages('players','id,name,short_name,birth_date', q => q.order('id'));
  const groups = new Map();
  for (const row of all) { const g = groups.get(row.external_player_key) || []; g.push(row); groups.set(row.external_player_key,g); }
  if (groups.size > 1200) throw Error('Review exceeds the 1,200 profile request limit.');
  const ids = [...new Set(all.map(r => Number(r.external_player_id)).filter(n => Number.isSafeInteger(n) && n > 0))];
  const linked = new Map();
  for (let i = 0; i < ids.length; i += 40) {
    const rows = await pages('external_player_mappings','external_player_id,player_id', q => q.eq('provider','highlightly')
      .eq('status','linked').not('player_id','is',null).in('external_player_id',ids.slice(i,i+40)).order('match_id'));
    for (const row of rows) { const s = linked.get(Number(row.external_player_id)) || new Set(); s.add(Number(row.player_id)); linked.set(Number(row.external_player_id),s); }
  }
  const plan = [];
  const previous = process.argv.includes('--resume') && fs.existsSync('database/repairs/serie-a-player-review-plan.json')
    ? new Map(JSON.parse(fs.readFileSync('database/repairs/serie-a-player-review-plan.json','utf8')).map(p => [p.key,p])) : new Map();
  for (const [key, rows] of groups) {
    const id = Number(rows[0].external_player_id), source = rows[0].source_name;
    const item = { key, externalPlayerId: id || null, source, matchIds: [...new Set(rows.map(r => r.match_id))], teamIds: [...new Set(rows.map(r => r.team_id))], action: 'review' };
    const saved = previous.get(key);
    if (saved && saved.externalPlayerId === item.externalPlayerId && saved.source === item.source) {
      plan.push({ ...saved, matchIds: item.matchIds, teamIds: item.teamIds });
      continue;
    }
    plan.push(item);
    if (!Number.isSafeInteger(id) || id <= 0 || rows.some(r => r.player_id != null || r.position_id == null || Number(r.external_player_id) !== id)) { item.reason = 'incomplete_mapping'; continue; }
    const response = await fetch(`https://soccer.highlightly.net/players/${id}`, { headers: { 'x-rapidapi-key': env.HIGHLIGHTLY_API_KEY }, signal: AbortSignal.timeout(20000) });
    if (response.status === 429) throw Error('Highlightly rate limit; partial plan saved');
    if (!response.ok) { item.reason = `provider_${response.status}`; await pause(500); continue; }
    const data = await response.json(), p = Array.isArray(data) ? data[0] : data;
    const full = String(p?.fullName ?? p?.profile?.fullName ?? '').trim();
    const date = String(p?.profile?.birthDate ?? '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    const birth = date ? `${date[3]}-${date[2]}-${date[1]}` : null;
    Object.assign(item, { fullName: full || null, birthDate: birth, citizenship: p?.profile?.citizenship ?? null });
    if (Number(p?.id) !== id || !full || !birth || Number.isNaN(Date.parse(`${birth}T00:00:00Z`))
      || new Date(`${birth}T00:00:00Z`).toISOString().slice(0,10) !== birth
      || !(norm(source) === norm(p?.name) || nameMatch(source,full))) { item.reason = 'identity_not_verified'; await pause(500); continue; }
    const linkedIds = [...(linked.get(id) || [])];
    const exact = players.filter(x => norm(x.name) === norm(full) && x.birth_date === birth);
    const existing = linkedIds.length === 1 ? players.find(x => x.id === linkedIds[0] && nameMatch(full,x.name,x.short_name) && (!x.birth_date || x.birth_date === birth)) : null;
    if (linkedIds.length > 1 || (linkedIds.length && !existing) || exact.length > 1) item.reason = 'conflicting_identity';
    else if (existing || exact.length === 1) { item.action = 'link'; item.playerId = (existing || exact[0]).id; }
    else {
      const partial = players.filter(x => [source,full].some(n => nameMatch(n,x.name,x.short_name) || Math.max(similarity(n,x.name),similarity(n,x.short_name)) >= .58));
      if (partial.length) { item.reason = 'possible_match'; item.candidateIds = partial.slice(0,5).map(x => x.id); }
      else item.action = 'create';
    }
    if (plan.length % 25 === 0) {
      fs.writeFileSync('database/repairs/serie-a-player-review-plan.json', JSON.stringify(plan,null,2));
      console.log(JSON.stringify({ reviewed: plan.length, total: groups.size }));
    }
    await pause(500);
  }
  // Distinct provider IDs with the same proposed identity require manual review.
  const proposed = new Map();
  for (const item of plan.filter(x => x.action === 'create')) {
    const key = `${norm(item.fullName)}:${item.birthDate}`; const group = proposed.get(key) || []; group.push(item); proposed.set(key,group);
  }
  for (const group of proposed.values()) if (group.length > 1) for (const item of group) { item.action = 'review'; item.reason = 'duplicate_proposal'; }
  const scope = new Set(matches.map(m => Number(m.id)));
  for (const item of plan) if (item.action !== 'review' && item.matchIds.some(id => !scope.has(Number(id)))) {
    item.action = 'review'; item.reason = 'pending_outside_serie_a_scope';
  }
  fs.writeFileSync('database/repairs/serie-a-player-review-plan.json', JSON.stringify(plan,null,2));
  console.log(JSON.stringify({ total: plan.length, actions: plan.reduce((a,p) => (a[p.action] = (a[p.action] || 0) + 1,a), {}) }));
}
main().catch(error => { console.error(error.message || error); process.exitCode = 1; });
