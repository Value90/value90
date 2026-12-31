import "server-only";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { recalculateOwnRatingsBatch } from "@/lib/recalculate-own-ratings-batch.server";
import { calculateV90Stage, createV90SeasonSnapshot } from "@/services/v90-engine.service";
import { compareV90Stages } from "@/lib/v90-stage-chronology";

type Admin = ReturnType<typeof createAdminSupabaseClient>;
type Match = { id: number; season_id: number; competition_id: number; stage_id: number; date: string };

/** Claim a bounded batch and reuse one historical snapshot per season. */
export async function retryIncompleteV90(db: Admin) {
  const claimed = await db.rpc("claim_v90_retries", { p_limit: 25 });
  if (claimed.error) throw new Error(`No se pudo consultar la cola V90: ${claimed.error.message}`);
  const ids: number[] = (claimed.data ?? []).map((r: { match_id: number }) => Number(r.match_id));
  if (!ids.length) return [];
  const results: Array<{ matchId: number; complete: boolean; error?: string }> = [];
  const problems = new Map<number, string>();
  const fetched = await db.from("matches").select("id,season_id,competition_id,stage_id,date").in("id", ids);
  if (fetched.error) throw new Error(fetched.error.message);
  const matches = (fetched.data ?? []) as Match[];
  const seasons = [...new Set(matches.map((m) => m.season_id))];
  for (const season of seasons) {
    const seasonMatches = matches.filter((m) => m.season_id === season);
    try {
      // Only rebuild own ratings where a usable match rating is missing.
      const needsOwn: Match[] = [];
      for (let i = 0; i < seasonMatches.length; i += 15) {
        const batch = seasonMatches.slice(i, i + 15);
        const read = await db.from("participations").select("match_id,match_ratings(final_match_rating,external_average)")
          .in("match_id", batch.map((m) => m.id)).gt("minutes_played", 0).limit(1000);
        if (read.error) throw new Error(read.error.message);
        const missing = new Set((read.data ?? []).filter((p) => {
          const r = Array.isArray(p.match_ratings) ? p.match_ratings[0] : p.match_ratings;
          return r?.final_match_rating == null && r?.external_average == null;
        }).map((p) => Number(p.match_id)));
        needsOwn.push(...batch.filter((m) => missing.has(m.id)));
      }
      if (needsOwn.length) await recalculateOwnRatingsBatch(db, needsOwn);
      const snapshot = await createV90SeasonSnapshot(season, db);
      const names = new Map(snapshot.stages.map((s) => [Number(s.id), s.name]));
      const groups = new Map<string, Match[]>();
      for (const match of seasonMatches) {
        const key = `${match.competition_id}:${match.stage_id}`;
        groups.set(key, [...(groups.get(key) ?? []), match]);
      }
      const ordered = [...groups.values()].sort((a, b) => {
        const x = a[0], y = b[0];
        const chronology = x.competition_id === y.competition_id
          ? compareV90Stages(names.get(x.stage_id), names.get(y.stage_id)) : null;
        return chronology || (Date.parse(x.date) - Date.parse(y.date));
      });
      for (const group of ordered) {
        const result = await calculateV90Stage(group.map((m) => m.id), db, snapshot);
        for (const row of result.matches) {
          if (row.pending || row.errors) problems.set(row.matchId,
            row.errorMessages[0] ?? row.participationResults.find((p) => p.status !== "CALCULATED")?.message ?? result.message);
        }
        if (result.status === "ERROR" && !result.matches.length)
          for (const m of group) problems.set(m.id, result.message);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Error al recalcular V90.";
      for (const m of seasonMatches) problems.set(m.id, message);
    }
  }
  for (let i = 0; i < ids.length; i += 5) {
    const batch = await Promise.all(ids.slice(i, i + 5).map(async (matchId) => {
      const problem = problems.get(matchId) ?? null;
      const finished = await db.rpc("finish_v90_retry", { p_match_id: matchId, p_error: problem });
      if (finished.error) return { matchId, complete: false, error: finished.error.message };
      return { matchId, complete: finished.data === true, ...(problem ? { error: problem } : {}) };
    }));
    results.push(...batch);
  }
  return results;
}
