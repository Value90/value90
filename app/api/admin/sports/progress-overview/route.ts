import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
async function pages<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if ((data ?? []).length < 1000) return rows;
  }
}
async function batches<T, R>(values: T[], size: number, run: (batch: T[]) => Promise<R[]>) {
  const groups: T[][] = [];
  for (let i = 0; i < values.length; i += size) groups.push(values.slice(i, i + size));
  const rows: R[] = [];
  for (let i = 0; i < groups.length; i += 4) {
    const results = await Promise.all(groups.slice(i, i + 4).map(run));
    rows.push(...results.flat());
  }
  return rows;
}
export async function GET(request: NextRequest) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "Inicia sesión para consultar el progreso." }, { status: 401 });
  const params = request.nextUrl.searchParams;
  const season = Number(params.get("seasonId"));
  const competition = Number(params.get("competitionId")) || null;
  const stage = Number(params.get("stageId")) || null;
  if (![season, ...(competition ? [competition] : []), ...(stage ? [stage] : [])].every((v) => Number.isSafeInteger(v) && v > 0))
    return NextResponse.json({ error: "Filtros no válidos." }, { status: 400 });
  try {
    if (params.get("details") === "1") {
      const matches = await pages((from, to) => {
        let query = db.from("matches").select("id,home_team_id,away_team_id").eq("season_id", season).order("id");
        if (competition) query = query.eq("competition_id", competition);
        if (stage) query = query.eq("stage_id", stage);
        return query.range(from, to);
      });
      const participants = await batches(matches.map((m) => Number(m.id)), 150, (ids) =>
        pages((from, to) => db.from("participations").select("id,match_id,team_id,player_match_stats(id)").in("match_id", ids).order("id").range(from, to)));
      const details: Record<number, { count: number; statsCount: number; teams: number[]; statsTeams: number[] }> = {};
      for (const p of participants) {
        const key = Number(p.match_id);
        const entry = details[key] ??= { count: 0, statsCount: 0, teams: [], statsTeams: [] };
        entry.count++;
        if (p.team_id != null && !entry.teams.includes(Number(p.team_id))) entry.teams.push(Number(p.team_id));
        if (Array.isArray(p.player_match_stats) ? p.player_match_stats.length > 0 : Boolean(p.player_match_stats)) {
          entry.statsCount++;
          if (p.team_id != null && !entry.statsTeams.includes(Number(p.team_id))) entry.statsTeams.push(Number(p.team_id));
        }
      }
      return NextResponse.json({ details });
    }
    const [matches, squads, stages] = await Promise.all([
      pages((from, to) => db.from("matches").select("id,competition_id,season_id,stage_id,home_team_id,away_team_id,date")
        .eq("season_id", season).order("id").range(from, to)),
      pages((from, to) => db.from("hist_player_teams").select("team_id").eq("season_id", season).eq("active", true).order("id").range(from, to)),
      pages((from, to) => db.from("stages").select("id,season_id,name,display_order,active").eq("season_id", season).order("id").range(from, to)),
    ]);
    const squadCounts: Record<number, number> = {};
    for (const row of squads) squadCounts[Number(row.team_id)] = (squadCounts[Number(row.team_id)] ?? 0) + 1;
    return NextResponse.json({ stages: stages.map((s) => ({ id: Number(s.id), seasonId: Number(s.season_id),
      name: s.name, displayOrder: s.display_order, active: s.active })), matches: matches.map((m) => ({
      id: Number(m.id), competitionId: Number(m.competition_id), seasonId: Number(m.season_id),
      stageId: Number(m.stage_id), homeTeamId: Number(m.home_team_id), awayTeamId: Number(m.away_team_id), date: m.date,
    })), squadCounts });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo cargar el progreso." }, { status: 500 });
  }
}
