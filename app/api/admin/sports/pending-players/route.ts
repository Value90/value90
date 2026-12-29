import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getHighlightlyPlayer } from "@/lib/highlightly.server";

export const dynamic = "force-dynamic";

type IdentityPlayer = { id: number; name: string; short_name: string | null; country_id: number | null; birth_date: string | null; active: boolean };
let identityPlayersCache: { at: number; rows: IdentityPlayer[] } | null = null;
let identityPlayersLoading: Promise<IdentityPlayer[]> | null = null;
type IncidentKey = { provider: string; external_player_key: string; source_name: string; created_at: string };
const incidentIndexCache = new Map<string, { expires: number; promise: Promise<IncidentKey[]> }>();
const suggestionCache = new WeakMap<IdentityPlayer[], Map<string, ReturnType<typeof playerSuggestions>>>();

async function loadIncidentIndex(supabase: Awaited<ReturnType<typeof createClient>>, userId: string) {
  const cached = incidentIndexCache.get(userId);
  if (cached && cached.expires > Date.now()) return cached.promise;
  const promise = (async () => {
    const keys = new Map<string, IncidentKey>();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from("external_player_mappings")
        .select("provider,external_player_key,source_name,created_at").eq("status", "pending")
        .order("created_at", { ascending: false }).order("provider").order("external_player_key").order("match_id").range(from, from + 999);
      if (error) throw new Error(error.message);
      for (const row of data ?? []) {
        const key = `${row.provider}:${row.external_player_key}`;
        if (!keys.has(key)) keys.set(key, row);
      }
      if ((data ?? []).length < 1000) break;
    }
    return [...keys.values()];
  })();
  incidentIndexCache.set(userId, { expires: Date.now() + 15_000, promise });
  if (incidentIndexCache.size > 50) incidentIndexCache.delete(incidentIndexCache.keys().next().value!);
  void promise.catch(() => { if (incidentIndexCache.get(userId)?.promise === promise) incidentIndexCache.delete(userId); });
  return promise;
}

async function loadIdentityPlayers(admin: ReturnType<typeof createAdminSupabaseClient>) {
  if (identityPlayersCache && Date.now() - identityPlayersCache.at < 60_000) return identityPlayersCache.rows;
  if (identityPlayersLoading) return identityPlayersLoading;
  const loading = readIdentityPlayers(admin);
  identityPlayersLoading = loading;
  try { return await loading; }
  finally { if (identityPlayersLoading === loading) identityPlayersLoading = null; }
}

async function readIdentityPlayers(admin: ReturnType<typeof createAdminSupabaseClient>) {
  const rows: IdentityPlayer[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from("players").select("id,name,short_name,country_id,birth_date,active").order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  identityPlayersCache = { at: Date.now(), rows };
  return rows;
}

function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es")
    .replace(/\b(fc|cf|club|de|del|the|afc|sc)\b/g, " ").replace(/[^a-z0-9]/g, "");
}

function namesMatch(sourceName: string, playerName: string, shortName = "") {
  const source = normalize(sourceName);
  if (source && (source === normalize(playerName) || (shortName && source === normalize(shortName)))) return true;
  const parts = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es")
    .replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
  const sourceParts = parts(sourceName);
  const playerParts = parts(playerName);
  // Providers often abbreviate only the first name (e.g. "B. Norton-Cuffy").
  // Compare the remaining name as a normalized string so hyphens and spaces
  // do not turn an otherwise exact surname match into a manual incident.
  if (sourceParts.length >= 2 && playerParts.length >= 2
    && sourceParts[0].length === 1 && playerParts[0].startsWith(sourceParts[0])
    && sourceParts.slice(1).join("") === playerParts.slice(1).join("")) return true;
  if (sourceParts.length === 1 && sourceParts[0].length >= 4
    && playerParts.some((part) => part.startsWith(sourceParts[0]))) return true;
  if (sourceParts.length < 2 || playerParts.length < 2) return false;
  return sourceParts[0].length === 1 && playerParts[0].startsWith(sourceParts[0])
    && sourceParts[sourceParts.length - 1] === playerParts[playerParts.length - 1];
}

function editSimilarity(a: string, b: string) {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  if (Math.abs(a.length - b.length) / Math.max(a.length, b.length) > 0.55) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let row = 1; row <= a.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= b.length; column += 1) {
      current[column] = Math.min(current[column - 1] + 1, previous[column] + 1, previous[column - 1] + (a[row - 1] === b[column - 1] ? 0 : 1));
    }
    previous = current;
  }
  return 1 - previous[b.length] / Math.max(a.length, b.length);
}

function similarity(source: string, candidate: string) {
  const left = normalize(source);
  const right = normalize(candidate);
  if (!left || !right) return 0;
  if (left === right) return 1;
  const leftTokens = new Set(source.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es").split(/[^a-z0-9]+/).filter(Boolean));
  const rightTokens = new Set(candidate.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es").split(/[^a-z0-9]+/).filter(Boolean));
  const shared = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  const tokenScore = shared ? (2 * shared) / (leftTokens.size + rightTokens.size) : 0;
  const sortedTokenScore = normalize([...leftTokens].sort().join(" ")) === normalize([...rightTokens].sort().join(" ")) ? 1 : 0;
  return Math.max(editSimilarity(left, right), tokenScore, sortedTokenScore);
}

function playerSuggestions(sourceName: string, players: Array<{ id: number; name: string; short_name: string | null; country_id: number | null; birth_date: string | null }>, excludedId: number | null) {
  return players.flatMap((player) => {
    if (Number(player.id) === excludedId) return [];
    const score = Math.max(similarity(sourceName, player.name), similarity(sourceName, player.short_name ?? ""));
    return score >= 0.4 ? [{ id: Number(player.id), name: String(player.name), score: Math.round(score * 100), countryId: player.country_id == null ? null : Number(player.country_id), birthDate: player.birth_date }] : [];
  }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "es")).slice(0, 5);
}

function cachedPlayerSuggestions(source: string, players: IdentityPlayer[], excludedId: number | null) {
  let entries = suggestionCache.get(players);
  if (!entries) { entries = new Map(); suggestionCache.set(players, entries); }
  const key = `${normalize(source)}:${excludedId ?? ""}`;
  const existing = entries.get(key);
  if (existing) return existing;
  const suggestions = playerSuggestions(source, players, excludedId);
  if (entries.size >= 300) entries.delete(entries.keys().next().value!);
  entries.set(key, suggestions);
  return suggestions;
}

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Inicia sesión para revisar jugadores." }, { status: 401 });

  const profileKey = request.nextUrl.searchParams.get("profileKey");
  if (profileKey) {
    const provider = request.nextUrl.searchParams.get("provider") ?? "highlightly";
    const { data: mapping, error } = await supabase.from("external_player_mappings")
      .select("source_name,external_player_id").eq("provider", provider).eq("external_player_key", profileKey)
      .eq("status", "pending").limit(1).maybeSingle();
    if (error || !mapping) return NextResponse.json({ error: error?.message ?? "Incidencia no encontrada." }, { status: 404 });
    const name = String(mapping.source_name ?? "").trim();
    const short = (value: string) => {
      const parts = value.trim().split(/\s+/).filter(Boolean);
      return parts.length > 1 ? `${parts[0][0].toLocaleUpperCase("es")}. ${parts[parts.length - 1]}` : value;
    };
    let values = { name, shortName: short(name), countryId: null as number | null, birthDate: null as string | null };
    if (provider === "highlightly" && Number(mapping.external_player_id) > 0) {
      try {
        const { body: profile } = await getHighlightlyPlayer(Number(mapping.external_player_id));
        const fullName = String(profile?.fullName ?? profile?.profile?.fullName ?? "").trim();
        if (Number(profile?.id) === Number(mapping.external_player_id) && fullName && namesMatch(name, fullName, profile?.name ?? "")) {
          values = { ...values, name: fullName, shortName: short(fullName) };
          const date = String(profile?.profile?.birthDate ?? "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
          const iso = date ? `${date[3]}-${date[2]}-${date[1]}` : null;
          if (iso && !Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) && new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso) values.birthDate = iso;
          const citizenship = String(profile?.profile?.citizenship ?? "").trim();
          if (citizenship && !citizenship.includes(",")) {
            const { data: countries } = await supabase.from("countries").select("id,name,code");
            const english = new Intl.DisplayNames(["en"], { type: "region" });
            const matches = (countries ?? []).filter((c) => normalize(String(c.name)) === normalize(citizenship)
              || (/^[A-Z]{2}$/.test(String(c.code ?? "")) && normalize(english.of(c.code) ?? "") === normalize(citizenship)));
            if (matches.length === 1) values.countryId = Number(matches[0].id);
          }
        }
      } catch { /* The imported name remains available if the provider is unavailable. */ }
    }
    return NextResponse.json(values);
  }

  const requestedPage = Number(request.nextUrl.searchParams.get("page") ?? 1);
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const refresh = request.nextUrl.searchParams.get("refresh") === "1";
  const pageSize = refresh ? 100 : 10;
  const scopeTeam = Number(request.nextUrl.searchParams.get("teamId"));
  const scopeSeason = Number(request.nextUrl.searchParams.get("seasonId"));
  const scoped = refresh && Number.isSafeInteger(scopeTeam) && scopeTeam > 0 && Number.isSafeInteger(scopeSeason) && scopeSeason > 0;
  const groupedPage = await supabase.rpc("value90_pending_player_keys", { p_offset: (page - 1) * pageSize, p_limit: pageSize });
  let incidentKeys: IncidentKey[];
  let total: number;
  if (scoped) {
    const keys = new Map<string, IncidentKey>();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from("external_player_mappings")
        .select("provider,external_player_key,source_name,created_at").eq("status", "pending")
        .eq("team_id", scopeTeam).eq("season_id", scopeSeason)
        .order("created_at", { ascending: false }).order("match_id").range(from, from + 999);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      for (const row of data ?? []) {
        const key = `${row.provider}:${row.external_player_key}`;
        if (!keys.has(key)) keys.set(key, row);
      }
      if ((data ?? []).length < 1000) break;
    }
    total = keys.size;
    incidentKeys = [...keys.values()].slice((page - 1) * pageSize, page * pageSize);
  } else if (!groupedPage.error) {
    const result = groupedPage.data as { keys: IncidentKey[]; total: number };
    incidentKeys = result.keys;
    total = Number(result.total);
  } else {
    // Older databases can continue serving requests until the migration is applied.
    if (groupedPage.error.code !== "PGRST202") return NextResponse.json({ error: groupedPage.error.message }, { status: 500 });
    try { incidentKeys = await loadIncidentIndex(supabase, user.id); }
    catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Error cargando incidencias." }, { status: 500 }); }
    total = incidentKeys.length;
    incidentKeys = incidentKeys.slice((page - 1) * pageSize, page * pageSize);
  }
  const selectedKeys = incidentKeys.map((row) => [`${row.provider}:${row.external_player_key}`, row] as const);
  if (!selectedKeys.length) return NextResponse.json({ pending: [], total, page, pageSize });

  const selectedIdentities = new Set(selectedKeys.map(([key]) => key));
  const rows: Array<{ provider: string; external_player_key: string; external_player_id: number | null; player_id: number | null; status: string; source_name: string; team_id: number; season_id: number; shirt_number: number | null; position_id: number | null; match_id: number; is_starting_xi: boolean; captain: boolean; minutes_played: number | null; substitute_in_minute: number | null; substitute_out_minute: number | null; review_decision: string | null }> = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("external_player_mappings")
      .select("provider,external_player_key,external_player_id,player_id,status,source_name,team_id,season_id,shirt_number,position_id,match_id,is_starting_xi,captain,minutes_played,substitute_in_minute,substitute_out_minute,review_decision")
      .eq("status", "pending").in("external_player_key", selectedKeys.map(([, row]) => row.external_player_key))
      .order("provider").order("external_player_key").order("match_id").range(from, from + 999);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    rows.push(...(data ?? []).filter((row) => selectedIdentities.has(`${row.provider}:${row.external_player_key}`)));
    if ((data ?? []).length < 1000) break;
  }
  if (!rows.length) return NextResponse.json({ pending: [], total, page, pageSize });

  const teamIds = [...new Set(rows.map((row) => Number(row.team_id)))];
  const matchIds = [...new Set(rows.map((row) => Number(row.match_id)))];
  const seasonIds = [...new Set(rows.map((row) => Number(row.season_id)))];
  const matchRows: Array<{ id: number; date: string; status: string; home_team_id: number; away_team_id: number }> = [];
  for (let i = 0; !refresh && i < matchIds.length; i += 150) {
    const result = await supabase.from("matches").select("id,date,status,home_team_id,away_team_id").in("id", matchIds.slice(i, i + 150));
    if (result.error) return NextResponse.json({ error: result.error.message }, { status: 500 });
    matchRows.push(...(result.data ?? []));
  }
  const matchesResult = { data: matchRows };
  // PostgREST returns at most 1,000 rows by default. A single season can have
  // more roster rows than that, which previously hid valid historical squads
  // and shirt numbers from the incident resolver.
  const rosterRows: Array<{ player_id: number; team_id: number; season_id: number; shirt_number: number | null; position_id: number | null; active: boolean }> = [];
  for (let from = 0; ; from += 1000) {
    const page = await supabase.from("hist_player_teams").select("player_id,team_id,season_id,shirt_number,position_id,active")
      .in("season_id", seasonIds).in("team_id", teamIds).order("id").range(from, from + 999);
    if (page.error) return NextResponse.json({ error: page.error.message }, { status: 500 });
    rosterRows.push(...(page.data ?? []));
    if ((page.data ?? []).length < 1000) break;
  }
  const allTeamIds = [...new Set([
    ...teamIds,
    ...(matchesResult.data ?? []).flatMap((match) => [Number(match.home_team_id), Number(match.away_team_id)]),
    ...rosterRows.map((row) => Number(row.team_id)),
  ])];
  const teamsResult = allTeamIds.length
    ? await supabase.from("teams").select("id,name").in("id", allTeamIds)
    : { data: [], error: null };
  if (teamsResult.error) return NextResponse.json({ error: teamsResult.error.message }, { status: 500 });
  const admin = createAdminSupabaseClient();
  const players = refresh && request.nextUrl.searchParams.get("fresh") === "1"
    ? await readIdentityPlayers(admin) : await loadIdentityPlayers(admin);
  const teams = new Map((teamsResult.data ?? []).map((team) => [Number(team.id), team]));
  const matches = new Map((matchesResult.data ?? []).map((match) => [Number(match.id), match]));
  const playerById = new Map(players.map((player) => [Number(player.id), player]));
  const externalIds = [...new Set(rows.filter((row) => row.provider === "highlightly" && row.external_player_id != null).map((row) => Number(row.external_player_id)))];
  const linkedByExternalId = new Map<number, Set<number>>();
  const conflictedExternalIds = new Set<number>();
  if (externalIds.length && !groupedPage.error) {
    const identities = await supabase.from("external_player_identities").select("external_player_id,player_id,conflicted")
      .eq("provider", "highlightly").in("external_player_id", externalIds);
    if (identities.error) return NextResponse.json({ error: identities.error.message }, { status: 500 });
    for (const identity of identities.data ?? []) {
      const id = Number(identity.external_player_id);
      if (identity.conflicted) conflictedExternalIds.add(id);
      else if (identity.player_id != null) linkedByExternalId.set(id, new Set([Number(identity.player_id)]));
    }
  } else if (externalIds.length) for (let from = 0; ; from += 1000) {
    const linked = await supabase.from("external_player_mappings").select("external_player_id,player_id")
      .eq("provider", "highlightly").eq("status", "linked").not("player_id", "is", null)
      .in("external_player_id", externalIds).order("external_player_id").order("match_id").range(from, from + 999);
    if (linked.error) return NextResponse.json({ error: linked.error.message }, { status: 500 });
    for (const row of linked.data ?? []) {
      const id = Number(row.external_player_id);
      const candidates = linkedByExternalId.get(id) ?? new Set<number>();
      candidates.add(Number(row.player_id));
      linkedByExternalId.set(id, candidates);
    }
    if ((linked.data ?? []).length < 1000) break;
  }
  const exactPlayersByName = new Map<string, typeof players>();
  for (const candidate of players) {
    for (const name of [candidate.name, candidate.short_name ?? ""]) {
      const key = normalize(String(name));
      if (key) {
        const matchingPlayers = exactPlayersByName.get(key) ?? [];
        if (!matchingPlayers.some((item) => Number(item.id) === Number(candidate.id))) exactPlayersByName.set(key, [...matchingPlayers, candidate]);
      }
    }
  }
  const rostersByIdentity = new Map<string, typeof rosterRows>();
  const rostersByPlayer = new Map<number, typeof rosterRows>();
  for (const roster of rosterRows) {
    const identityKey = `${roster.team_id}:${roster.season_id}:${roster.shirt_number}`;
    const identityRows = rostersByIdentity.get(identityKey) ?? [];
    identityRows.push(roster);
    rostersByIdentity.set(identityKey, identityRows);
    const playerRows = rostersByPlayer.get(Number(roster.player_id)) ?? [];
    playerRows.push(roster);
    rostersByPlayer.set(Number(roster.player_id), playerRows);
  }
  const grouped = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = `${row.provider}:${row.external_player_key}`;
    const group = grouped.get(key) ?? [];
    group.push(row);
    grouped.set(key, group);
  }

  const pending = [...grouped.entries()].map(([groupKey, occurrences]) => {
    const first = occurrences[0];
    const positionId = occurrences.find((item) => item.position_id != null)?.position_id ?? null;
    const provisionalIds = [...new Set(occurrences.filter((item) => item.player_id != null).map((item) => Number(item.player_id)).filter((id) => Number.isSafeInteger(id) && id > 0))];
    const provisionalId = provisionalIds.length === 1 ? provisionalIds[0] : null;
    const provisional = provisionalId == null ? null : playerById.get(provisionalId) ?? null;
    let safePlayerIds: Set<number> | null = null;
    for (const occurrence of occurrences) {
      if (occurrence.shirt_number == null) { safePlayerIds = new Set<number>(); break; }
      const occurrenceIds = new Set<number>();
      const numberRows = rostersByIdentity.get(`${occurrence.team_id}:${occurrence.season_id}:${occurrence.shirt_number}`) ?? [];
      const activeNumberRows = numberRows.filter((roster) => roster.active);
      for (const roster of (activeNumberRows.length ? activeNumberRows : numberRows)) {
        const localPlayerId = Number(roster.player_id);
        const localPlayer = playerById.get(localPlayerId);
        const isProvisional = provisionalIds.includes(localPlayerId);
        const identityMatches = localPlayer && (namesMatch(String(occurrence.source_name), String(localPlayer.name), String(localPlayer.short_name ?? ""))
          || Math.max(similarity(String(occurrence.source_name), String(localPlayer.name)), similarity(String(occurrence.source_name), String(localPlayer.short_name ?? ""))) >= 0.82);
        if (!isProvisional && identityMatches && Number(roster.shirt_number) === Number(occurrence.shirt_number)) {
          occurrenceIds.add(localPlayerId);
        }
      }
      if (safePlayerIds == null) safePlayerIds = occurrenceIds;
      else {
        const intersection = new Set<number>();
        for (const candidateId of safePlayerIds) if (occurrenceIds.has(candidateId)) intersection.add(candidateId);
        safePlayerIds = intersection;
      }
      if (!safePlayerIds.size) break;
    }
    const sourceIdentity = normalize(String(first.source_name));
    const exactNameCandidates = (exactPlayersByName.get(sourceIdentity) ?? []).filter((candidate) => !provisionalIds.includes(Number(candidate.id)));
    const activeExactNameCandidates = exactNameCandidates.filter((candidate) => candidate.active);
    const exactNamePool = activeExactNameCandidates.length ? activeExactNameCandidates : exactNameCandidates;
    const exactNamePlayerId = exactNamePool.length === 1 ? Number(exactNamePool[0].id) : null;
    // A name alone can belong to more than one footballer. Require a matching
    // team, season and shirt number across all occurrences for automatic links.
    const rosterPlayerId = safePlayerIds?.size === 1 ? [...safePlayerIds][0] : null;
    const externalId = first.external_player_id == null ? null : Number(first.external_player_id);
    const linkedIds = first.provider === "highlightly" && externalId != null ? linkedByExternalId.get(externalId) : undefined;
    const linkedId = linkedIds?.size === 1 ? [...linkedIds][0] : null;
    const linkedPlayer = linkedId == null ? null : playerById.get(linkedId);
    const verifiedLinkedId = linkedPlayer && !provisionalIds.includes(Number(linkedPlayer.id))
      && namesMatch(String(first.source_name), linkedPlayer.name, linkedPlayer.short_name ?? "")
      && occurrences.every((item) => item.external_player_id != null && Number(item.external_player_id) === externalId
        && namesMatch(String(item.source_name), linkedPlayer.name, linkedPlayer.short_name ?? ""))
      ? Number(linkedPlayer.id) : null;
    const conflictingIdentity = (externalId != null && conflictedExternalIds.has(externalId)) || (linkedIds && linkedIds.size > 1)
      || (linkedId != null && verifiedLinkedId == null)
      || (verifiedLinkedId != null && rosterPlayerId != null && verifiedLinkedId !== rosterPlayerId);
    const safePlayerId = conflictingIdentity ? null : verifiedLinkedId
      ?? (rosterPlayerId != null && (exactNamePlayerId == null || exactNamePlayerId === rosterPlayerId) ? rosterPlayerId : null);
    const safeRosterRow = safePlayerId == null ? null : (rostersByIdentity.get(`${first.team_id}:${first.season_id}:${first.shirt_number}`) ?? []).find((roster) => Number(roster.player_id) === safePlayerId
      && Number(roster.team_id) === Number(first.team_id) && Number(roster.season_id) === Number(first.season_id)
      && Number(roster.shirt_number) === Number(first.shirt_number));
    const safePlayer = safePlayerId == null ? null : playerById.get(safePlayerId) ?? null;
    const safePositionId = positionId ?? safeRosterRow?.position_id ?? (safePlayerId == null ? null : rostersByPlayer.get(safePlayerId)?.find((roster) => roster.position_id != null)?.position_id) ?? null;
    const relevantRosterFor = (playerId: number) => {
      const rowsForPlayer = rostersByPlayer.get(playerId) ?? [];
      const exactTeamAndSeason = rowsForPlayer.filter((roster) => Number(roster.team_id) === Number(first.team_id)
        && Number(roster.season_id) === Number(first.season_id));
      return [...(exactTeamAndSeason.length ? exactTeamAndSeason : rowsForPlayer)]
        .sort((a, b) => Number(b.active) - Number(a.active) || Number(b.season_id) - Number(a.season_id))[0] ?? null;
    };
    return {
      provider: first.provider,
      external_player_key: first.external_player_key,
      source_name: first.source_name,
      team_id: Number(first.team_id),
      team_name: teams.get(Number(first.team_id))?.name ?? "Equipo por identificar",
      season_id: Number(first.season_id),
      shirt_number: first.shirt_number == null ? null : Number(first.shirt_number),
      position_id: positionId == null ? (safeRosterRow?.position_id == null ? null : Number(safeRosterRow.position_id)) : Number(positionId),
      is_starting_xi: Boolean(first.is_starting_xi),
      provisional_player: provisional ? { id: Number(provisional.id), name: String(provisional.name), shortName: String(provisional.short_name ?? ""), countryId: provisional.country_id == null ? null : Number(provisional.country_id), birthDate: provisional.birth_date ?? null, active: Boolean(provisional.active) } : null,
      suggestions: (refresh ? [] : cachedPlayerSuggestions(String(first.source_name), players, provisionalId)).map((candidate) => {
        const roster = relevantRosterFor(candidate.id);
        return {
          ...candidate,
          teamName: roster ? teams.get(Number(roster.team_id))?.name ?? null : null,
          shirtNumber: roster?.shirt_number == null ? null : Number(roster.shirt_number),
        };
      }),
      auto_match: safePlayer && safePositionId != null
        ? { player_id: safePlayerId, player_name: String(safePlayer.name), position_id: Number(safePositionId) }
        : null,
      occurrences: refresh ? [] : occurrences.map((item) => {
        const match = matches.get(Number(item.match_id));
        return {
          match_id: Number(item.match_id),
          date: match?.date ?? null,
          fixture: match ? `${teams.get(Number(match.home_team_id))?.name ?? "Local"} vs. ${teams.get(Number(match.away_team_id))?.name ?? "Visitante"}` : `Partido ${item.match_id}`,
          status: match?.status ?? null,
          is_starting_xi: Boolean(item.is_starting_xi),
          minutes_played: item.minutes_played == null ? null : Number(item.minutes_played),
        };
      }).sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? ""))),
      _key: groupKey,
    };
  });
  return NextResponse.json({ pending, total, page, pageSize });
}

export async function POST(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const cronAuthorized = Boolean(cronSecret && request.headers.get("authorization") === `Bearer ${cronSecret}`);
  const supabase = cronAuthorized ? createAdminSupabaseClient() : await createClient();
  if (!cronAuthorized) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Inicia sesión para asociar jugadores." }, { status: 401 });
  }
  let autoCreatedPlayer: { id: number; name: string; shortName: string; countryId: number | null; birthDate: string | null; active: boolean } | null = null;
  const body = await request.json().catch(() => null) as { action?: string; provider?: string; external_player_key?: string; player_id?: number; position_id?: number; decision?: "matched_existing" | "confirmed_new" | "updated_existing"; target_team_id?: number; target_season_id?: number } | null;
  if (cronAuthorized && body?.action !== "create_if_unmatched") {
    return NextResponse.json({ error: "La autorización de sincronización solo permite investigar incidencias sin coincidencia." }, { status: 403 });
  }
  if (body?.action === "create_if_unmatched") {
    if (!body.external_player_key) return NextResponse.json({ error: "Falta la identidad externa del jugador." }, { status: 400 });
    body.player_id = undefined;
    body.position_id = undefined;
    body.decision = undefined;
    const provider = body.provider ?? "highlightly";
    const { data: pendingRows, error: pendingError } = await supabase.from("external_player_mappings")
      .select("source_name,player_id,position_id,match_id,status,external_player_id").eq("provider", provider).eq("external_player_key", body.external_player_key).eq("status", "pending");
    if (pendingError || !pendingRows?.length) return NextResponse.json({ error: pendingError?.message ?? "La incidencia ya no está pendiente." }, { status: 404 });
    const { data: relatedMatches, error: relatedError } = await supabase.from("matches").select("id,competition_id,season_id")
      .in("id", pendingRows.map((row) => Number(row.match_id)));
    if (relatedError) throw new Error(relatedError.message);
    const competitionIds = [...new Set((relatedMatches ?? []).map((match) => Number(match.competition_id)))];
    const seasonIds = [...new Set((relatedMatches ?? []).map((match) => Number(match.season_id)))];
    const [activeCompetitions, eligibleSeasons] = await Promise.all([
      competitionIds.length ? supabase.from("competitions").select("id").in("id", competitionIds).eq("active", true).eq("highlightly_active", true) : Promise.resolve({ data: [], error: null }),
      seasonIds.length ? supabase.from("seasons").select("id").in("id", seasonIds).or("active.eq.true,start_date.gte.2025-07-01") : Promise.resolve({ data: [], error: null }),
    ]);
    if (activeCompetitions.error || eligibleSeasons.error) throw new Error(activeCompetitions.error?.message ?? eligibleSeasons.error?.message);
    const eligibleCompetitionIds = new Set((activeCompetitions.data ?? []).map((item) => Number(item.id)));
    const eligibleSeasonIds = new Set((eligibleSeasons.data ?? []).map((item) => Number(item.id)));
    if (!(relatedMatches ?? []).some((match) => eligibleCompetitionIds.has(Number(match.competition_id)) && eligibleSeasonIds.has(Number(match.season_id)))) {
      return NextResponse.json({ created: false, reason: "outside_requested_competitions" });
    }
    const sourceName = String(pendingRows[0].source_name ?? "").trim();
    if (pendingRows.some((row) => row.player_id != null) || !sourceName) return NextResponse.json({ created: false, reason: "existing_candidate" });

    const admin = createAdminSupabaseClient();
    const existingPlayers = await loadIdentityPlayers(admin);
    if (pendingRows.some((row) => row.position_id == null)) return NextResponse.json({ created: false, reason: "missing_position" });
    const externalIds = [...new Set(pendingRows.map((row) => Number(row.external_player_id)).filter((id) => Number.isSafeInteger(id) && id > 0))];
    if (provider === "highlightly" && externalIds.length === 1) {
      const { body: profile } = await getHighlightlyPlayer(externalIds[0]);
      const fullName = String(profile?.fullName ?? profile?.profile?.fullName ?? "").trim();
      const validIdentity = Number(profile?.id) === externalIds[0] && fullName
        && (normalize(sourceName) === normalize(profile.name ?? "") || namesMatch(sourceName, fullName));
      const dateParts = String(profile?.profile?.birthDate ?? "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      const birthDate = dateParts ? `${dateParts[3]}-${dateParts[2]}-${dateParts[1]}` : null;
      const validDate = birthDate && !Number.isNaN(Date.parse(`${birthDate}T00:00:00Z`))
        && new Date(`${birthDate}T00:00:00Z`).toISOString().slice(0, 10) === birthDate;
      if (!validIdentity || !validDate) return NextResponse.json({ created: false, reason: "identity_not_verified" });
      const { data: linked, error: linkedError } = await admin.from("external_player_mappings").select("player_id")
        .eq("provider", provider).eq("external_player_id", externalIds[0]).eq("status", "linked").not("player_id", "is", null);
      if (linkedError) throw new Error(linkedError.message);
      const linkedIds = [...new Set((linked ?? []).map((row) => Number(row.player_id)))];
      const exact = existingPlayers.filter((player) => normalize(player.name) === normalize(fullName) && player.birth_date === birthDate);
      if (linkedIds.length === 1 && !existingPlayers.some((player) => Number(player.id) === linkedIds[0]
        && namesMatch(fullName, player.name, player.short_name ?? "") && (!player.birth_date || player.birth_date === birthDate))) {
        return NextResponse.json({ created: false, reason: "possible_match" });
      }
      const existingId = linkedIds.length === 1 ? linkedIds[0] : linkedIds.length === 0 && exact.length === 1 ? exact[0].id : null;
      if (linkedIds.length > 1 || exact.length > 1) return NextResponse.json({ created: false, reason: "possible_match" });
      if (existingId != null) {
        body.action = undefined; body.player_id = Number(existingId); body.decision = "matched_existing";
      } else {
        const partial = existingPlayers.some((player) => [sourceName, fullName].some((name) =>
          namesMatch(name, player.name, player.short_name ?? "") || Math.max(similarity(name, player.name), similarity(name, player.short_name ?? "")) >= 0.58));
        if (partial) return NextResponse.json({ created: false, reason: "possible_match" });
        let countryId: number | null = null;
        const citizenship = String(profile.profile?.citizenship ?? "").trim();
        if (citizenship && !citizenship.includes(",")) {
          const { data: countries, error: countryError } = await admin.from("countries").select("id,name,code");
          if (countryError) throw new Error(countryError.message);
          const english = new Intl.DisplayNames(["en"], { type: "region" });
          const matches = (countries ?? []).filter((c) => normalize(String(c.name)) === normalize(citizenship)
            || (/^[A-Z]{2}$/.test(String(c.code ?? "")) && normalize(english.of(c.code) ?? "") === normalize(citizenship)));
          if (matches.length === 1) countryId = Number(matches[0].id);
        }
        const parts = fullName.split(/\s+/).filter(Boolean);
        const shortName = parts.length > 1 ? `${parts[0][0].toLocaleUpperCase("es")}. ${parts[parts.length - 1]}` : fullName;
        const duplicate = await admin.from("players").select("id").eq("name", fullName).eq("birth_date", birthDate).limit(1);
        if (duplicate.error) throw new Error(duplicate.error.message);
        if (duplicate.data?.length) { identityPlayersCache = null; return NextResponse.json({ created: false, reason: "possible_match" }); }
        const created = await admin.from("players").insert({ name: fullName, short_name: shortName, country_id: countryId, birth_date: birthDate, active: true })
          .select("id,name,short_name,country_id,birth_date,active").single();
        if (created.error) throw new Error(created.error.message);
        existingPlayers.push({ id: Number(created.data.id), name: fullName, short_name: shortName, country_id: countryId, birth_date: birthDate, active: true });
        identityPlayersCache = null;
        const staged = await admin.from("external_player_mappings").update({ player_id: created.data.id, updated_at: new Date().toISOString() })
          .eq("provider", provider).eq("external_player_key", body.external_player_key).eq("status", "pending");
        if (staged.error) throw new Error(staged.error.message);
        autoCreatedPlayer = { id: Number(created.data.id), name: fullName, shortName, countryId, birthDate, active: true };
        body.action = undefined; body.player_id = autoCreatedPlayer.id; body.decision = "confirmed_new";
      }
    }
    if (body.player_id == null) {
    const candidates = playerSuggestions(sourceName, existingPlayers.map((player) => ({
      id: Number(player.id), name: String(player.name), short_name: player.short_name == null ? null : String(player.short_name),
      country_id: player.country_id == null ? null : Number(player.country_id), birth_date: player.birth_date == null ? null : String(player.birth_date),
    })), null);
    const meaningfulPartial = existingPlayers.some((player) => namesMatch(sourceName, String(player.name), String(player.short_name ?? ""))
      || Math.max(similarity(sourceName, String(player.name)), similarity(sourceName, String(player.short_name ?? ""))) >= 0.58);
    if (meaningfulPartial) return NextResponse.json({ created: false, reason: "possible_match", candidates: candidates.slice(0, 3) });

    const searchUrl = new URL("https://www.wikidata.org/w/api.php");
    for (const [key, value] of Object.entries({ action: "wbsearchentities", search: sourceName, language: "en", format: "json", limit: "10" })) searchUrl.searchParams.set(key, value);
    const searchResponse = await fetch(searchUrl, { headers: { Accept: "application/json", "User-Agent": "Value90 player identity review" }, next: { revalidate: 86_400 } });
    if (!searchResponse.ok) return NextResponse.json({ created: false, reason: "web_search_unavailable" });
    const searchData = await searchResponse.json() as { search?: Array<{ id: string; label?: string; description?: string }> };
    const exactPlayer = (searchData.search ?? []).find((item) => normalize(item.label ?? "") === normalize(sourceName)
      && /footballer|association football player|football player/i.test(item.description ?? ""));
    if (!exactPlayer) return NextResponse.json({ created: false, reason: "identity_not_verified" });

    const entityUrl = new URL("https://www.wikidata.org/w/api.php");
    for (const [key, value] of Object.entries({ action: "wbgetentities", ids: exactPlayer.id, props: "claims", format: "json" })) entityUrl.searchParams.set(key, value);
    const entityResponse = await fetch(entityUrl, { headers: { Accept: "application/json", "User-Agent": "Value90 player identity review" }, next: { revalidate: 86_400 } });
    if (!entityResponse.ok) return NextResponse.json({ created: false, reason: "web_profile_unavailable" });
    const entityData = await entityResponse.json() as { entities?: Record<string, { claims?: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>> }> };
    const claims = entityData.entities?.[exactPlayer.id]?.claims;
    const birthClaim = claims?.P569?.[0]?.mainsnak?.datavalue?.value as { time?: string; precision?: number } | undefined;
    const countryClaim = claims?.P27?.[0]?.mainsnak?.datavalue?.value as { id?: string } | undefined;
    const birthMatch = birthClaim?.precision === 11 ? birthClaim.time?.match(/^[+]?(\d{4}-\d{2}-\d{2})/) : null;
    let countryId: number | null = null;
    if (countryClaim?.id) {
      const countryUrl = new URL("https://www.wikidata.org/w/api.php");
      for (const [key, value] of Object.entries({ action: "wbgetentities", ids: countryClaim.id, props: "labels", languages: "es|en", format: "json" })) countryUrl.searchParams.set(key, value);
      const countryResponse = await fetch(countryUrl, { headers: { Accept: "application/json", "User-Agent": "Value90 player identity review" }, next: { revalidate: 604_800 } });
      if (countryResponse.ok) {
        const countryData = await countryResponse.json() as { entities?: Record<string, { labels?: Record<string, { value?: string }> }> };
        const countryEntity = countryData.entities?.[countryClaim.id];
        const countryName = countryEntity?.labels?.es?.value ?? countryEntity?.labels?.en?.value ?? "";
        if (countryName) {
          const { data: countries } = await admin.from("countries").select("id,name");
          const localCountry = (countries ?? []).find((country) => normalize(String(country.name)) === normalize(countryName));
          countryId = localCountry ? Number(localCountry.id) : null;
        }
      }
    }
    const displayName = exactPlayer.label ?? sourceName;
    const nameParts = displayName.split(/\s+/).filter(Boolean);
    const shortName = nameParts.length > 1 ? `${nameParts[0][0].toLocaleUpperCase("es")}. ${nameParts[nameParts.length - 1]}` : displayName;
    const created = await admin.from("players").insert({ name: displayName, short_name: shortName, country_id: countryId, birth_date: birthMatch?.[1] ?? null, active: true }).select("id,name,short_name,country_id,birth_date,active").single();
    if (created.error) throw new Error(created.error.message);
    existingPlayers.push({ id: Number(created.data.id), name: displayName, short_name: shortName, country_id: countryId, birth_date: birthMatch?.[1] ?? null, active: true });
    identityPlayersCache = null;
    const staged = await admin.from("external_player_mappings").update({ player_id: created.data.id, updated_at: new Date().toISOString() })
      .eq("provider", provider).eq("external_player_key", body.external_player_key).eq("status", "pending");
    if (staged.error) throw new Error(staged.error.message);
    autoCreatedPlayer = { id: Number(created.data.id), name: String(created.data.name), shortName: String(created.data.short_name ?? ""), countryId: created.data.country_id == null ? null : Number(created.data.country_id), birthDate: created.data.birth_date ?? null, active: Boolean(created.data.active) };
    body.action = undefined;
    body.player_id = autoCreatedPlayer.id;
    body.decision = "confirmed_new";
    }
  }
  if (!body?.external_player_key || !Number.isInteger(body.player_id) || !["matched_existing", "confirmed_new", "updated_existing"].includes(body.decision ?? "")) {
    return NextResponse.json({ error: "Selecciona una ficha y confirma si es existente o una nueva ficha revisada." }, { status: 400 });
  }

  const provider = body.provider ?? "highlightly";
  const atomicLink = await supabase.rpc("value90_link_player_incident", {
    p_provider: provider, p_key: body.external_player_key, p_player: body.player_id,
    p_position: body.position_id ?? null, p_decision: body.decision,
    p_target_team: body.target_team_id ?? null, p_target_season: body.target_season_id ?? null,
  });
  if (!atomicLink.error) {
    incidentIndexCache.clear();
    const result = atomicLink.data as { linkedParticipations: number; rosterTeams: number };
    return NextResponse.json({ ok: true, created: autoCreatedPlayer != null, linked: true,
      player: autoCreatedPlayer, ...result, deactivatedProvisionalPlayers: 0, decision: body.decision });
  }
  if (atomicLink.error.code !== "PGRST202") {
    return NextResponse.json({ error: atomicLink.error.message }, { status: 409 });
  }
  // Compatibility with databases that have not yet applied the link migration.
  const { data: mappings, error: mappingError } = await supabase.from("external_player_mappings").select("*")
    .eq("provider", provider).eq("external_player_key", body.external_player_key).eq("status", "pending").order("match_id").range(0, 999);
  if (mappingError || !mappings?.length) return NextResponse.json({ error: mappingError?.message ?? "La incidencia ya no está pendiente." }, { status: 404 });
  if (mappings.length === 1000) for (let from = 1000; ; from += 1000) {
    const page = await supabase.from("external_player_mappings").select("*")
      .eq("provider", provider).eq("external_player_key", body.external_player_key).eq("status", "pending")
      .order("match_id").range(from, from + 999);
    if (page.error) return NextResponse.json({ error: page.error.message }, { status: 500 });
    mappings.push(...(page.data ?? []));
    if ((page.data ?? []).length < 1000) break;
  }
  const { data: player, error: playerError } = await supabase.from("players").select("id").eq("id", body.player_id).maybeSingle();
  if (playerError || !player) return NextResponse.json({ error: playerError?.message ?? "El jugador seleccionado no existe." }, { status: 404 });
  if (mappings.some((mapping) => !mapping.position_id && !body.position_id)) {
    return NextResponse.json({ error: "Selecciona una posición para completar la ficha de participación." }, { status: 400 });
  }
  if (body.decision === "updated_existing" && (!Number.isInteger(body.target_team_id) || !Number.isInteger(body.target_season_id)
    || !mappings.some((mapping) => Number(mapping.team_id) === body.target_team_id && Number(mapping.season_id) === body.target_season_id))) {
    return NextResponse.json({ error: "El equipo y la temporada por actualizar no coinciden con la incidencia." }, { status: 400 });
  }

  const matchIds = [...new Set(mappings.map((item) => Number(item.match_id)))];
  const oldPlayerIds = [...new Set(mappings.map((item) => Number(item.player_id)).filter((id) => Number.isSafeInteger(id) && id > 0 && id !== Number(player.id)))];
  const [oldParticipationResult, existingRosterResult, playerSeasonRosterResult] = await Promise.all([
    oldPlayerIds.length ? supabase.from("participations").select("*").in("match_id", matchIds).in("player_id", oldPlayerIds) : Promise.resolve({ data: [], error: null }),
    supabase.from("hist_player_teams").select("id,player_id,team_id,season_id,position_id,shirt_number,active")
      .eq("player_id", player.id).in("team_id", [...new Set(mappings.map((item) => Number(item.team_id)))])
      .in("season_id", [...new Set(mappings.map((item) => Number(item.season_id)))]),
    body.decision === "updated_existing"
      ? supabase.from("hist_player_teams").select("id,player_id,team_id,season_id,position_id,shirt_number,active")
        .eq("player_id", player.id).eq("season_id", body.target_season_id)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (oldParticipationResult.error) return NextResponse.json({ error: oldParticipationResult.error.message }, { status: 500 });
  if (existingRosterResult.error) return NextResponse.json({ error: existingRosterResult.error.message }, { status: 500 });
  if (playerSeasonRosterResult.error) return NextResponse.json({ error: playerSeasonRosterResult.error.message }, { status: 500 });
  const oldParticipationByMatch = new Map((oldParticipationResult.data ?? []).map((row) => [Number(row.match_id), row]));

  const participationRows = mappings.flatMap((mapping) => {
    const oldRow = oldParticipationByMatch.get(Number(mapping.match_id));
    const minutes = oldRow ? Number(oldRow.minutes_played) : Number(mapping.minutes_played ?? 0);
    const enteredAt = oldRow?.substitute_in_minute ?? mapping.substitute_in_minute ?? null;
    if (!mapping.is_starting_xi && minutes <= 0 && enteredAt == null) return [];
    const oldParticipation = oldRow ? { ...oldRow } : {};
    delete oldParticipation.id;
    delete oldParticipation.created_at;
    return [{
      ...oldParticipation,
      match_id: Number(mapping.match_id), player_id: Number(player.id), team_id: Number(mapping.team_id),
      position_id: oldRow?.position_id ?? mapping.position_id ?? body.position_id,
      shirt_number: mapping.shirt_number ?? oldRow?.shirt_number ?? 0,
      is_starting_xi: Boolean(mapping.is_starting_xi), minutes_played: minutes,
      captain: Boolean(mapping.captain ?? oldRow?.captain),
      substitute_in_minute: enteredAt,
      substitute_out_minute: oldRow?.substitute_out_minute ?? mapping.substitute_out_minute ?? null,
    }];
  });
  if (participationRows.some((row) => row.position_id == null)) {
    return NextResponse.json({ error: "Falta una posición en una de las participaciones. Completa la posición antes de vincular." }, { status: 400 });
  }
  if (participationRows.length) {
    const saved = await supabase.from("participations").upsert(participationRows, { onConflict: "match_id,player_id", defaultToNull: false });
    if (saved.error) return NextResponse.json({ error: saved.error.message }, { status: 500 });

    // Box-score stats are staged on the pending mapping so they survive manual
    // identity review. Apply them only after the player has been resolved.
    const participationIds = await supabase.from("participations")
      .select("id,match_id,player_id").in("match_id", [...new Set(participationRows.map((row) => row.match_id))])
      .eq("player_id", player.id);
    if (participationIds.error) return NextResponse.json({ error: participationIds.error.message }, { status: 500 });
    const participationIdByMatch = new Map((participationIds.data ?? []).map((row) => [Number(row.match_id), Number(row.id)]));
    const count = (value: unknown) => Number.isFinite(Number(value)) ? Math.max(0, Math.trunc(Number(value))) : 0;
    const stagedStats = mappings.flatMap((mapping) => {
      const participationId = participationIdByMatch.get(Number(mapping.match_id));
      const stats = mapping.source_statistics as Record<string, unknown> | null | undefined;
      if (!participationId || !stats) return [];
      return [{
        participation_id: participationId,
        goals: count(stats.goalsScored),
        shots: count(stats.shotsTotal),
        shots_on_target: count(stats.shotsOnTarget),
        dribbles: count(stats.dribblesTotal),
        dribbles_completed: count(stats.dribblesSuccessful),
        assists: count(stats.assists),
        duels: count(stats.duelsTotal),
        duels_won: count(stats.duelsWon),
        recoveries: count(stats.interceptionsTotal),
        saves: count(stats.goalsSaved),
        tackles: count(stats.tacklesTotal),
        passes: count(stats.passesTotal),
        passes_completed: count(stats.passesSuccessful),
        yellow_cards: count(stats.cardsYellow),
        red_cards: count(stats.cardsRed),
      }];
    });
    if (stagedStats.length) {
      const savedStats = await supabase.from("player_match_stats").upsert(stagedStats, { onConflict: "participation_id" });
      if (savedStats.error) return NextResponse.json({ error: savedStats.error.message }, { status: 500 });
    }
  }

  const rosterKeys = new Set<string>();
  const rosterRows = participationRows.flatMap((row) => {
    const mapping = mappings.find((item) => Number(item.match_id) === row.match_id);
    if (!mapping) return [];
    const key = `${mapping.team_id}:${mapping.season_id}`;
    if (rosterKeys.has(key)) return [];
    rosterKeys.add(key);
    const isTargetRoster = body.decision !== "updated_existing"
      || (Number(mapping.team_id) === body.target_team_id && Number(mapping.season_id) === body.target_season_id);
    return [{ player_id: Number(player.id), team_id: Number(mapping.team_id), season_id: Number(mapping.season_id), position_id: Number(row.position_id), shirt_number: Number(row.shirt_number ?? 0), active: isTargetRoster }];
  });
  if (body.decision === "updated_existing" && !rosterRows.some((row) => row.team_id === body.target_team_id && row.season_id === body.target_season_id)) {
    const targetMapping = mappings.find((mapping) => Number(mapping.team_id) === body.target_team_id && Number(mapping.season_id) === body.target_season_id);
    rosterRows.push({
      player_id: Number(player.id),
      team_id: Number(body.target_team_id),
      season_id: Number(body.target_season_id),
      position_id: Number(body.position_id ?? targetMapping?.position_id ?? 0),
      shirt_number: Number(targetMapping?.shirt_number ?? 0),
      active: true,
    });
  }
  const existingRoster = new Map((existingRosterResult.data ?? []).map((row) => [`${row.team_id}:${row.season_id}`, row]));
  const reactivatedRosterIds = body.decision === "updated_existing" ? [] : rosterRows.flatMap((row) => {
    const existing = existingRoster.get(`${row.team_id}:${row.season_id}`);
    return existing && !existing.active ? [Number(existing.id)] : [];
  });
  if (reactivatedRosterIds.length) {
    const reactivated = await supabase.from("hist_player_teams").update({ active: true }).in("id", reactivatedRosterIds);
    if (reactivated.error) return NextResponse.json({ error: reactivated.error.message }, { status: 500 });
  }
  if (body.decision === "updated_existing") {
    const targetTeam = Number(body.target_team_id);
    const targetSeason = Number(body.target_season_id);
    const targetNumber = Number(mappings.find((mapping) => Number(mapping.team_id) === targetTeam && Number(mapping.season_id) === targetSeason)?.shirt_number ?? 0);
    const targetPosition = body.position_id ?? mappings.find((mapping) => Number(mapping.team_id) === targetTeam && Number(mapping.season_id) === targetSeason)?.position_id;
    for (const roster of playerSeasonRosterResult.data ?? []) {
      const isTarget = Number(roster.team_id) === targetTeam;
      const update = await supabase.from("hist_player_teams").update(isTarget
        ? { active: true, shirt_number: targetNumber, position_id: targetPosition }
        : { active: false }).eq("id", roster.id);
      if (update.error) return NextResponse.json({ error: update.error.message }, { status: 500 });
    }
  }
  const missingRosterRows = rosterRows.filter((row) => !existingRoster.has(`${row.team_id}:${row.season_id}`));
  if (missingRosterRows.length) {
    const saved = await supabase.from("hist_player_teams").insert(missingRosterRows);
    if (saved.error) return NextResponse.json({ error: saved.error.message }, { status: 500 });
  }

  const updatedMappings = await supabase.from("external_player_mappings").update({
    player_id: player.id, status: "linked", review_decision: body.decision === "updated_existing" ? "matched_existing" : body.decision,
    reviewed_at: new Date().toISOString(), position_id: body.position_id ?? undefined, updated_at: new Date().toISOString(),
  }).eq("provider", provider).eq("external_player_key", body.external_player_key).eq("status", "pending").select("external_player_key");
  if (updatedMappings.error) return NextResponse.json({ error: updatedMappings.error.message }, { status: 500 });
  if (!updatedMappings.data?.length) return NextResponse.json({ error: "No se pudo cerrar la incidencia. Recarga la página y vuelve a intentarlo." }, { status: 409 });

  const oldRows = oldParticipationResult.data ?? [];
  if (oldRows.length) {
    const removed = await supabase.from("participations").delete().in("id", oldRows.map((row) => Number(row.id)));
    if (removed.error) return NextResponse.json({ error: removed.error.message }, { status: 500 });
  }

  const affectedRosterRows = oldPlayerIds.length
    ? await supabase.from("hist_player_teams").select("id,player_id,team_id,season_id").in("player_id", oldPlayerIds)
    : { data: [], error: null };
  if (affectedRosterRows.error) return NextResponse.json({ error: affectedRosterRows.error.message }, { status: 500 });
  const mappingPairs = new Set(mappings.map((item) => `${item.team_id}:${item.season_id}`));
  const obsoleteRosterIds = (affectedRosterRows.data ?? []).filter((row) => mappingPairs.has(`${row.team_id}:${row.season_id}`)).map((row) => Number(row.id));
  if (obsoleteRosterIds.length) {
    const archived = await supabase.from("hist_player_teams").update({ active: false }).in("id", obsoleteRosterIds);
    if (archived.error) return NextResponse.json({ error: archived.error.message }, { status: 500 });
  }

  let deactivatedProvisionalPlayers = 0;
  for (const oldPlayerId of oldPlayerIds) {
    const [otherMappings, otherParticipations, activeRoster, ratings, stats, marketValue, marketHistory] = await Promise.all([
      supabase.from("external_player_mappings").select("external_player_key", { count: "exact", head: true }).eq("player_id", oldPlayerId),
      supabase.from("participations").select("id", { count: "exact", head: true }).eq("player_id", oldPlayerId),
      supabase.from("hist_player_teams").select("id", { count: "exact", head: true }).eq("player_id", oldPlayerId).eq("active", true),
      supabase.from("fact_player_v90_match").select("id", { count: "exact", head: true }).eq("player_id", oldPlayerId),
      supabase.from("player_match_stats").select("id", { count: "exact", head: true }).eq("player_id", oldPlayerId),
      supabase.from("player_market_values").select("player_id", { count: "exact", head: true }).eq("player_id", oldPlayerId),
      supabase.from("player_market_value_history").select("id", { count: "exact", head: true }).eq("player_id", oldPlayerId),
    ]);
    if ([otherMappings, otherParticipations, activeRoster, ratings, stats, marketValue, marketHistory].some((result) => result.error)) continue;
    if (![otherMappings, otherParticipations, activeRoster, ratings, stats, marketValue, marketHistory].some((result) => result.count)) {
      const archived = await supabase.from("players").update({ active: false }).eq("id", oldPlayerId);
      if (!archived.error) deactivatedProvisionalPlayers += 1;
    }
  }

  incidentIndexCache.clear();
  return NextResponse.json({ ok: true, created: autoCreatedPlayer != null, linked: true, player: autoCreatedPlayer, linkedParticipations: participationRows.length, rosterTeams: rosterRows.length, deactivatedProvisionalPlayers, decision: body.decision });
}
