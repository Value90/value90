// Read-only comparison of imported Serie A results with Highlightly.
const fs = require('fs');
const { createClient } = require('@supabase/supabase-js');
const env = Object.fromEntries(fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)
  .filter(x => x && !x.startsWith('#')).map(x => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1).replace(/^['"]|['"]$/g, '')]; }));
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.TARGET_SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
async function main() {
  for (const [season, localSeason] of [[2025, 1], [2026, 2]]) {
    const fixtures = [];
    for (let offset = 0; ; offset += 100) {
      const url = new URL('https://soccer.highlightly.net/matches');
      url.search = new URLSearchParams({ leagueId: '115669', season: String(season), limit: '100', offset: String(offset), timezone: 'Europe/Madrid' });
      const response = await fetch(url, { headers: { 'x-rapidapi-key': env.HIGHLIGHTLY_API_KEY }, signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw Error('Highlightly HTTP ' + response.status);
      const body = await response.json();
      fixtures.push(...body.data);
      if (!body.data.length || fixtures.length >= body.pagination.totalCount) break;
    }
    const matches = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await db.from('matches').select('id,status,home_score,away_score,date')
        .eq('competition_id', 7).eq('season_id', localSeason).order('id').range(offset, offset + 499);
      if (error) throw error;
      matches.push(...data);
      if (data.length < 500) break;
    }
    const mappings = [];
    for (let i = 0; i < matches.length; i += 100) {
      const { data, error } = await db.from('external_match_mappings').select('match_id,external_match_id,final_synced_at')
        .eq('provider', 'highlightly').in('match_id', matches.slice(i, i + 100).map(m => m.id));
      if (error) throw error;
      mappings.push(...data);
    }
    const local = new Map(matches.map(m => [m.id, m]));
    const byExternal = new Map(mappings.map(m => [Number(m.external_match_id), m]));
    const differences = [];
    let finished = 0, scheduled = 0, synced = 0;
    for (const fixture of fixtures) {
      const mapping = byExternal.get(fixture.id);
      const match = mapping && local.get(mapping.match_id);
      const isFinished = /finished|full.?time|after (penalt|over.?time)|awarded/i.test(fixture.state?.description || '');
      const cancelled = /cancel|abandoned/i.test(fixture.state?.description || '');
      if (isFinished) { finished++; if (mapping?.final_synced_at) synced++; } else scheduled++;
      const score = fixture.state?.score?.current?.match(/(\d+)\s*[-:]\s*(\d+)/);
      const expected = isFinished ? 'Jugado' : cancelled ? 'Cancelado' : 'Programado';
      if (!match || match.status !== expected || (isFinished && score && (match.home_score !== +score[1] || match.away_score !== +score[2]))) {
        differences.push({ external: fixture.id, local: match?.id, expected, actual: match?.status, score: score?.slice(1), actualScore: match && [match.home_score, match.away_score] });
      }
    }
    console.log(JSON.stringify({ season, provider: fixtures.length, local: matches.length, finished, scheduled, synced, differences }));
  }
}
main().catch(error => { console.error(error.message || error); process.exitCode = 1; });
