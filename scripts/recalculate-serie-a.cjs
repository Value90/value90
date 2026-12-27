// Recalculate Serie A V90 in round order using the application's engine.
// Run with --apply after the match synchronization has completed.
const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const { createJiti } = require('jiti');
for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const i = line.indexOf('=');
  if (i > 0) process.env[line.slice(0, i)] = line.slice(i + 1).replace(/^['"]|['"]$/g, '');
}
const key = process.env.SUPABASE_SECRET_KEY || process.env.TARGET_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!key || !process.env.NEXT_PUBLIC_SUPABASE_URL) throw Error('Falta la configuración de Supabase.');
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, key, { auth: { persistSession: false } });
const jiti = createJiti(path.join(process.cwd(), 'package.json'), { alias: { '@': process.cwd() }, fsCache: false });
const { calculateV90Stage } = jiti('./services/v90-engine.service.ts');
const { compareV90Stages } = jiti('./lib/v90-stage-chronology.ts');
async function main() {
  const apply = process.argv.includes('--apply');
  const option = name => Number(process.argv.find(arg => arg.startsWith(`--${name}=`))?.split('=')[1]) || null;
  const seasonOption = option('season');
  const fromRound = option('from-round') || 1;
  const limit = option('limit') || Infinity;
  const summaries = [];
  for (const season of [1, 2].filter(s => !seasonOption || s === seasonOption)) {
    const { data: matches, error } = await db.from('matches').select('id,stage_id,date,stage:stages(name)')
      .eq('competition_id', 7).eq('season_id', season).eq('status', 'Jugado').order('date').limit(1000);
    if (error) throw error;
    const ready = new Set();
    for (let i = 0; i < matches.length; i += 100) {
      const { data, error: mappingError } = await db.from('external_match_mappings').select('match_id,final_synced_at')
        .eq('provider', 'highlightly').in('match_id', matches.slice(i, i + 100).map(m => m.id));
      if (mappingError) throw mappingError;
      for (const row of data) if (row.final_synced_at) ready.add(Number(row.match_id));
    }
    const stages = new Map();
    for (const match of matches) {
      const stage = stages.get(match.stage_id) || { name: match.stage?.name, ids: [], date: match.date };
      stage.ids.push(Number(match.id)); stages.set(match.stage_id, stage);
    }
    const ordered = [...stages.values()].sort((a, b) => compareV90Stages(a.name, b.name) ?? a.date.localeCompare(b.date));
    for (const stage of ordered) {
      const round = Number(String(stage.name).match(/Jornada\s+(\d+)/i)?.[1]) || 1;
      if (round < fromRound) continue;
      if (summaries.length >= limit) return;
      if (!stage.ids.every(id => ready.has(id))) {
        console.log(JSON.stringify({ season, stage: stage.name, skipped: 'partidos pendientes' }));
        break;
      }
      if (!apply) { console.log(JSON.stringify({ season, stage: stage.name, matches: stage.ids.length })); continue; }
      const result = await calculateV90Stage(stage.ids, db);
      const summary = { season, stage: stage.name, status: result.status, calculated: 0, pending: 0, errors: 0 };
      for (const row of result.matches || []) for (const key of ['calculated', 'pending', 'errors']) summary[key] += Number(row[key]) || 0;
      console.log(JSON.stringify(summary));
      summaries.push(summary);
      if (result.status === 'ERROR') throw Error(result.message || 'Error calculando V90');
    }
  }
  if (apply) console.log(JSON.stringify({ stages: summaries.length, calculated: summaries.reduce((n, s) => n + s.calculated, 0), pending: summaries.reduce((n, s) => n + s.pending, 0) }));
}
main().catch(error => { console.error(error.message || error); process.exitCode = 1; });
