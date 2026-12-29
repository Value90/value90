import type { HighlightlyBoxScorePlayerStatistics } from "./highlightly.server";

/** Source fields are counts, not percentages. Keep this map in sync with docs. */
export const highlightlyStatColumns = {
  goalsScored: "goals",
  shotsTotal: "shots",
  shotsOnTarget: "shots_on_target",
  dribblesTotal: "dribbles",
  dribblesSuccessful: "dribbles_completed",
  assists: "assists",
  duelsTotal: "duels",
  duelsWon: "duels_won",
  interceptionsTotal: "recoveries",
  goalsSaved: "saves",
  tacklesTotal: "tackles",
  passesTotal: "passes",
  passesSuccessful: "passes_completed",
  cardsYellow: "yellow_cards",
  cardsRed: "red_cards",
} as const satisfies Record<keyof HighlightlyBoxScorePlayerStatistics, string>;

/** Missing provider values must not erase manually entered statistics. */
export function mapHighlightlyPlayerStats(stats: HighlightlyBoxScorePlayerStatistics) {
  const result: Partial<Record<(typeof highlightlyStatColumns)[keyof typeof highlightlyStatColumns], number>> = {};
  for (const [source, column] of Object.entries(highlightlyStatColumns)) {
    const value = stats[source as keyof HighlightlyBoxScorePlayerStatistics];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0)
      result[column] = Math.trunc(value);
  }
  return result;
}
