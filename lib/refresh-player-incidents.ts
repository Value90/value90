type AutoMatch = { player_id: number; position_id: number };
type PendingMatch = { provider: string; external_player_key: string; auto_match: AutoMatch | null };

// Collect the page keys before linking, since resolving rows changes pagination.
export async function refreshPlayerIncidents(
  scope?: { teamId: number; seasonId: number },
  progress?: (checked: number, linked: number) => void,
) {
  const candidates = new Map<string, PendingMatch>();
  const params = new URLSearchParams({ refresh: "1" });
  if (scope) {
    params.set("teamId", String(scope.teamId));
    params.set("seasonId", String(scope.seasonId));
  }
  let checked = 0;
  for (let page = 1; ; page++) {
    params.set("page", String(page));
    if (page === 1) params.set("fresh", "1"); else params.delete("fresh");
    const response = await fetch(`/api/admin/sports/pending-players?${params}`, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? "No se pudieron consultar las incidencias.");
    const rows: PendingMatch[] = data.pending ?? [];
    checked += rows.length;
    for (const row of rows) if (row.auto_match) candidates.set(`${row.provider}:${row.external_player_key}`, row);
    progress?.(checked, 0);
    if (!rows.length || page * Number(data.pageSize ?? 100) >= Number(data.total ?? 0)) break;
  }
  let linked = 0, failed = 0;
  const rows = [...candidates.values()];
  for (let i = 0; i < rows.length; i += 3) {
    await Promise.all(rows.slice(i, i + 3).map(async (row) => {
      try {
        const response = await fetch("/api/admin/sports/pending-players", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: row.provider, external_player_key: row.external_player_key,
            player_id: row.auto_match!.player_id, position_id: row.auto_match!.position_id, decision: "matched_existing" }),
        });
        const data = await response.json();
        if (response.ok && data.linked) linked++; else failed++;
      } catch { failed++; }
    }));
    progress?.(checked, linked);
  }
  return { checked, linked, failed };
}
