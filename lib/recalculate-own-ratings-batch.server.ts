import "server-only";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { calculateOwnRatingFromStats, OWN_RATING_MODEL_VERSION } from "@/lib/own-ratings.server";

type Admin = ReturnType<typeof createAdminSupabaseClient>;
type Match = { id: number; season_id: number; competition_id: number };
const fields = ["goals", "assists", "shots", "shots_on_target", "dribbles_completed", "duels_won",
  "tackles", "recoveries", "saves", "passes_completed", "yellow_cards", "red_cards"];
function chunks<T>(items: T[], size: number) {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

/** Rebuild the same statistical ratings as the individual path, in bounded batches. */
export async function recalculateOwnRatingsBatch(db: Admin, matches: Match[]) {
  const groups = new Map<string, Match[]>();
  for (const match of matches) {
    const key = `${match.season_id}:${match.competition_id}`;
    groups.set(key, [...(groups.get(key) ?? []), match]);
  }
  const positions = await db.from("positions").select("id,name");
  if (positions.error) throw new Error(positions.error.message);
  const names = new Map((positions.data ?? []).map((p) => [Number(p.id), String(p.name)]));
  let calculated = 0;
  for (const group of groups.values()) {
    const first = group[0];
    const existing = await db.from("own_rating_runs").select("id").eq("season_id", first.season_id)
      .eq("competition_id", first.competition_id).eq("model_version", OWN_RATING_MODEL_VERSION)
      .is("evaluation_source_run_id", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (existing.error) throw new Error(existing.error.message);
    let runId = existing.data?.id;
    for (const matchBatch of chunks(group, 20)) {
      const participation = await db.from("participations").select("id,match_id,player_id,position_id,minutes_played")
        .in("match_id", matchBatch.map((m) => m.id)).gt("minutes_played", 0).limit(1000);
      if (participation.error) throw new Error(participation.error.message);
      const rows = participation.data ?? [];
      for (const batch of chunks(rows, 400)) {
        const stats = await db.from("player_match_stats").select("*").in("participation_id", batch.map((p) => p.id));
        if (stats.error) throw new Error(stats.error.message);
        const byId = new Map((stats.data ?? []).map((s) => [Number(s.participation_id), s]));
        const ratings = batch.flatMap((p) => {
          const stat = byId.get(Number(p.id)), name = names.get(Number(p.position_id));
          if (!stat || !name) return [];
          const score = calculateOwnRatingFromStats({ positionName: name, minutesPlayed: Number(p.minutes_played),
            stats: Object.fromEntries(fields.map((key) => [key, Number(stat[key]) || 0])) });
          return score == null ? [] : [{ p, score }];
        });
        if (!ratings.length) continue;
        if (!runId) {
          const run = await db.from("own_rating_runs").insert({ season_id: first.season_id,
            competition_id: first.competition_id, model_version: OWN_RATING_MODEL_VERSION,
            stage_ids: [], training_samples: 0, rated_samples: 0,
            position_models: { method: "position-weighted-highlightly-statistics", baseline: 6, externalRatingsUsed: false } })
            .select("id").single();
          if (run.error) throw new Error(run.error.message);
          runId = run.data.id;
        }
        const own = ratings.map(({ p, score }) => ({ run_id: runId, participation_id: p.id, match_id: p.match_id,
          player_id: p.player_id, position_id: p.position_id, own_rating: score, external_average: null,
          absolute_error: null, calculation_version: OWN_RATING_MODEL_VERSION }));
        const final = ratings.map(({ p, score }) => ({ match_id: p.match_id, player_id: p.player_id,
          participation_id: p.id, final_match_rating: score, calculation_version: OWN_RATING_MODEL_VERSION,
          calculated_at: new Date().toISOString() }));
        const saved = await db.from("own_match_ratings").upsert(own, { onConflict: "run_id,participation_id" });
        if (saved.error) throw new Error(saved.error.message);
        const finalSaved = await db.from("match_ratings").upsert(final, { onConflict: "participation_id" });
        if (finalSaved.error) throw new Error(finalSaved.error.message);
        calculated += ratings.length;
      }
    }
    if (runId) {
      const count = await db.from("own_match_ratings").select("id", { count: "exact", head: true }).eq("run_id", runId);
      if (count.error) throw new Error(count.error.message);
      const update = await db.from("own_rating_runs").update({ rated_samples: count.count ?? 0 }).eq("id", runId);
      if (update.error) throw new Error(update.error.message);
    }
  }
  return calculated;
}
