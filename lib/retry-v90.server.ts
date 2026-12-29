import "server-only";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { recalculateMatchOwnRating } from "@/lib/recalculate-match-own-rating.server";
import { calculateV90Stage } from "@/services/v90-engine.service";

type Admin = ReturnType<typeof createAdminSupabaseClient>;
type Retry = { match_id: number; season_id: number; competition_id: number; home_team_id: number };

/** Called by the existing authenticated scheduled sync. Leases prevent overlapping runs. */
export async function retryIncompleteV90(db: Admin) {
  const { data, error } = await db.rpc("claim_v90_retries", { p_limit: 2 });
  if (error) throw new Error(`No se pudo consultar la cola V90: ${error.message}`);
  const results: Array<{ matchId: number; complete: boolean; error?: string }> = [];
  for (const match of (data ?? []) as Retry[]) {
    let problem: string | null = null;
    try {
      // Rebuild statistical ratings if they were not saved during the import.
      const { data: rows, error: readError } = await db.from("participations")
        .select("id,minutes_played,match_ratings(final_match_rating,external_average)")
        .eq("match_id", match.match_id).gt("minutes_played", 0);
      if (readError) throw new Error(readError.message);
      const missingRating = (rows ?? []).some((row) => {
        const related = Array.isArray(row.match_ratings) ? row.match_ratings[0] : row.match_ratings;
        return related?.final_match_rating == null && related?.external_average == null;
      });
      if (missingRating) {
        const own = await recalculateMatchOwnRating(db, Number(match.match_id), match, { calculateV90: false });
        if (own.reason) problem = own.reason;
      }
      const result = await calculateV90Stage([Number(match.match_id)], db);
      if (result.status !== "CALCULATED") {
        const reasons = result.matches.flatMap((m) => [
          ...m.errorMessages,
          ...m.participationResults.filter((p) => p.status !== "CALCULATED").map((p) => p.message),
        ]).filter(Boolean);
        problem = reasons[0] ?? result.message;
      }
    } catch (e) {
      problem = e instanceof Error ? e.message : "Error al recalcular V90.";
    }
    const finished = await db.rpc("finish_v90_retry", { p_match_id: match.match_id, p_error: problem });
    if (finished.error) throw new Error(finished.error.message);
    results.push({ matchId: Number(match.match_id), complete: finished.data === true, ...(problem ? { error: problem } : {}) });
  }
  return results;
}
