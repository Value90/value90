// Run with node --conditions=react-server scripts/recalculate-v90.cjs --apply
// Add --all to include all active competitions. Without --apply this only reports work.
require("@next/env").loadEnvConfig(process.cwd());
const path = require("path");
const { createJiti } = require("jiti");
const { createClient } = require("@supabase/supabase-js");
const root = process.cwd();
const load = createJiti(__filename, { alias: { "@": root,
  "server-only": path.join(root, "node_modules/next/dist/compiled/server-only/empty.js") } });
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY || process.env.TARGET_SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("Falta configurar Supabase.");
const db = createClient(url, key, { auth: { persistSession: false } });

async function main() {
  const competition = process.argv.includes("--all")
    ? await db.from("competitions").select("id").eq("active", true)
    : await db.from("competitions").select("id").eq("name", "Serie A");
  if (competition.error) throw competition.error;
  const matches = [];
  for (let from = 0; ; from += 1000) {
    const r = await db.from("matches").select("id,season_id,competition_id,stage_id,date")
      .in("competition_id", competition.data.map((c) => c.id)).eq("status", "Jugado")
      .order("date").order("id").range(from, from + 999);
    if (r.error) throw r.error;
    matches.push(...r.data);
    if (r.data.length < 1000) break;
  }
  const pending = new Set();
  let pendingPlayers = 0;
  for (let i = 0; i < matches.length; i += 20) {
    const ids = matches.slice(i, i + 20).map((m) => m.id);
    const [p, f] = await Promise.all([
      db.from("participations").select("id,match_id").in("match_id", ids).gt("minutes_played", 0).limit(1000),
      db.from("fact_player_v90_match").select("participation_id").in("match_id", ids)
        .eq("active", true).eq("status", "CALCULATED").not("v90_match", "is", null).limit(1000),
    ]);
    if (p.error || f.error) throw p.error || f.error;
    const ready = new Set(f.data.map((x) => x.participation_id));
    for (const row of p.data) if (!ready.has(row.id)) { pending.add(row.match_id); pendingPlayers++; }
  }
  console.log(JSON.stringify({ matches: matches.length, pendingMatches: pending.size, pendingPlayers }));
  if (!process.argv.includes("--apply") || !pending.size) return;
  const { recalculateOwnRatingsBatch } = load(path.join(root, "lib/recalculate-own-ratings-batch.server.ts"));
  const { calculateV90Stage, createV90SeasonSnapshot } = load(path.join(root, "services/v90-engine.service.ts"));
  const { compareV90Stages } = load(path.join(root, "lib/v90-stage-chronology.ts"));
  for (const season of [...new Set(matches.filter((m) => pending.has(m.id)).map((m) => m.season_id))]) {
    const seasonMatches = matches.filter((m) => m.season_id === season);
    const ownCount = await recalculateOwnRatingsBatch(db, seasonMatches.filter((m) => pending.has(m.id)));
    console.log("Valoraciones propias", season, ownCount);
    const snapshot = await createV90SeasonSnapshot(season, db);
    const stageNames = new Map(snapshot.stages.map((s) => [s.id, s.name]));
    const groups = new Map();
    for (const m of seasonMatches) {
      const key = `${m.competition_id}:${m.stage_id}`;
      const group = groups.get(key) || [];
      group.push(m); groups.set(key, group);
    }
    const queues = new Map();
    for (const [key, games] of groups) {
      const comp = games[0].competition_id;
      const queue = queues.get(comp) || [];
      queue.push([key, games]); queues.set(comp, queue);
    }
    for (const queue of queues.values()) queue.sort(([, x], [, y]) =>
      compareV90Stages(stageNames.get(x[0].stage_id), stageNames.get(y[0].stage_id))
      ?? (Date.parse(x[0].date) - Date.parse(y[0].date)));
    while (queues.size) {
      const next = [...queues.entries()].sort(([, a], [, b]) => Date.parse(a[0][1][0].date) - Date.parse(b[0][1][0].date))[0];
      const [comp, queue] = next;
      const [stage, games] = queue.shift();
      if (!queue.length) queues.delete(comp);
      if (!games.some((m) => pending.has(m.id))) continue;
      const result = await calculateV90Stage(games.map((m) => m.id), db, snapshot);
      if (result.status === "ERROR") throw new Error("Jornada " + stage + ": " + result.message);
      console.log("Jornada", stage, result.status, result.matches.reduce((n, m) => n + m.calculated, 0), "calculadas");
    }
  }
}
main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });

