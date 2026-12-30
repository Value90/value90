import "server-only";
import { unstable_cache } from "next/cache";
import {
  getHighlightlyBoxScore, getHighlightlyPlayer, getHighlightlyTeam, searchHighlightlyTeams,
} from "@/lib/highlightly.server";
import {
  getFootballSquad, getFootballPlayerProfile, searchFootballTeams, type FootballSquadPlayer,
} from "@/lib/api-football-teams.server";
import type { createClient } from "@/lib/supabase/server";

type Db = Awaited<ReturnType<typeof createClient>>;
export type SquadProvider = "highlightly" | "api-football";
export type SquadPlayer = FootballSquadPlayer;
export type SquadProfile = {
  name: string; shortName: string; birthDate: string | null; nationality: string | null;
};

const cachedBoxScore = unstable_cache(
  async (matchId: number) => (await getHighlightlyBoxScore(matchId)).body,
  ["value90-highlightly-box-score"], { revalidate: 86400 },
);
const cachedHighlightlyProfile = unstable_cache(
  async (playerId: number) => (await getHighlightlyPlayer(playerId)).body ?? null,
  ["value90-highlightly-player-profile"], { revalidate: 86400 },
);
const cachedFootballProfile = unstable_cache(
  getFootballPlayerProfile, ["value90-football-player-profile"], { revalidate: 86400 },
);

let footballBlockedUntil = 0;
async function footballCall<T>(call: () => Promise<T>): Promise<T> {
  const quotaMessage = "API-Football ha agotado su cuota diaria. Puedes usar Highlightly mientras se renueva.";
  if (Date.now() < footballBlockedUntil) throw new Error(quotaMessage);
  try { return await call(); }
  catch (error) {
    if (error instanceof Error && /agotado su cuota diaria/i.test(error.message)) {
      const tomorrow = new Date();
      tomorrow.setUTCHours(24, 0, 0, 0);
      footballBlockedUntil = Math.min(tomorrow.getTime(), Date.now() + 6 * 3600000);
      throw new Error(quotaMessage);
    }
    throw error;
  }
}

function isoDate(value: string | null | undefined) {
  if (!value) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  const local = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  const date = iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : local ? `${local[3]}-${local[2]}-${local[1]}` : null;
  return date && !Number.isNaN(Date.parse(date)) ? date : null;
}

export async function searchSquadTeams(provider: SquadProvider, name: string) {
  if (provider === "api-football")
    return (await footballCall(() => searchFootballTeams({ name }))).filter((t) => !t.national)
      .map((t) => ({ id: t.id, name: t.name, country: t.country }));
  let teams = (await searchHighlightlyTeams(name)).body?.data ?? [];
  if (!teams.length) {
    const simpler = name.replace(/^(?:AC|FC|CF|SC|AS|SS|SSC)[.\s]+/i, "")
      .replace(/\s+(?:FC|CF|SC|AFC|Calcio)$/i, "").trim();
    if (simpler.length >= 2 && simpler !== name)
      teams = (await searchHighlightlyTeams(simpler)).body?.data ?? [];
  }
  return teams.filter((t) => t.type === "club").map((t) => ({ id: t.id, name: t.name, country: null }));
}

export async function verifySquadTeam(provider: SquadProvider, teamId: number) {
  if (provider === "highlightly") {
    const { body } = await getHighlightlyTeam(teamId);
    return body?.id === teamId && body.type === "club";
  }
  return (await footballCall(() => searchFootballTeams({ id: teamId }))).some((t) => t.id === teamId && !t.national);
}

export async function getSquadProfile(provider: SquadProvider, playerId: number): Promise<SquadProfile | null> {
  if (provider === "api-football") {
    const p = await footballCall(() => cachedFootballProfile(playerId));
    return p ? { name: [p.firstname, p.lastname].filter(Boolean).join(" ").trim() || p.name,
      shortName: p.name, birthDate: isoDate(p.birth?.date), nationality: p.nationality } : null;
  }
  const p = await cachedHighlightlyProfile(playerId);
  if (!p || p.id !== playerId) return null;
  return { name: p.profile?.fullName || p.fullName || p.name, shortName: p.name,
    birthDate: isoDate(p.profile?.birthDate), nationality: p.profile?.citizenship ?? null };
}

// Highlightly has no documented current-squad endpoint. Use recent match
// participants, including substitutes, and retain the distinction in the UI.
export async function getProviderSquad(db: Db, provider: SquadProvider, localTeamId: number,
  externalTeamId: number, seasonId: number): Promise<SquadPlayer[]> {
  if (provider === "api-football") return footballCall(() => getFootballSquad(externalTeamId));
  const matches = await db.from("matches").select("id,date,home_team_id,away_team_id")
    .eq("season_id", seasonId).eq("status", "Jugado")
    .or(`home_team_id.eq.${localTeamId},away_team_id.eq.${localTeamId}`)
    .order("date", { ascending: false }).limit(20);
  if (matches.error) throw new Error(matches.error.message);
  const matchIds = (matches.data ?? []).map((m) => Number(m.id));
  if (!matchIds.length) return [];
  const mappings = await db.from("external_match_mappings").select("match_id,external_match_id")
    .eq("provider", "highlightly").in("match_id", matchIds);
  if (mappings.error) throw new Error(mappings.error.message);
  const byMatch = new Map((mappings.data ?? []).map((m) => [Number(m.match_id), Number(m.external_match_id)]));
  const players = new Map<number, SquadPlayer>();
  const recent = matchIds.filter((id) => byMatch.has(id)).slice(0, 6);
  const ids = recent.map((id) => byMatch.get(id)!);
  const teamMapping = await db.from("external_team_mappings").select("external_team_id")
    .eq("provider", "highlightly").eq("team_id", localTeamId).maybeSingle();
  if (teamMapping.error) throw new Error(teamMapping.error.message);
  const ownMapped = Number(teamMapping.data?.external_team_id) === externalTeamId;
  const opponents = [...new Set((matches.data ?? []).map((m) =>
    Number(m.home_team_id) === localTeamId ? Number(m.away_team_id) : Number(m.home_team_id)))];
  const opponentMappings = !ownMapped && opponents.length ? await db.from("external_team_mappings")
    .select("team_id,external_team_id").eq("provider", "highlightly").in("team_id", opponents) : { data: [], error: null };
  if (opponentMappings.error) throw new Error(opponentMappings.error.message);
  const opponentById = new Map((opponentMappings.data ?? []).map((m) => [Number(m.team_id), Number(m.external_team_id)]));
  const matchById = new Map((matches.data ?? []).map((m) => [Number(m.id), m]));
  const stored = recent.length && Number(teamMapping.data?.external_team_id) === externalTeamId ? await db.from("external_player_mappings")
    .select("match_id,external_player_id,source_name,shirt_number,position_id")
    .eq("provider", "highlightly").eq("team_id", localTeamId).eq("season_id", seasonId)
    .in("match_id", recent).limit(5000) : { data: [], error: null };
  if (stored.error) throw new Error(stored.error.message);
  const positions = (stored.data ?? []).some((p) => p.position_id)
    ? await db.from("positions").select("id,name") : { data: [], error: null };
  if (positions.error) throw new Error(positions.error.message);
  const positionById = new Map((positions.data ?? []).map((p) => [Number(p.id), String(p.name).toLowerCase()]));
  const storedPosition = (positionId: unknown) => {
    const name = positionById.get(Number(positionId)) ?? "";
    if (/portero|guardameta|goalkeeper/.test(name)) return "Goalkeeper";
    if (/defensa|lateral|defender/.test(name)) return "Defender";
    if (/centrocam|medioc|midfielder/.test(name)) return "Midfielder";
    if (/delanter|extremo|forward/.test(name)) return "Forward";
    return null;
  };
  for (let i = 0; i < ids.length; i += 2) {
    const scores = await Promise.allSettled(ids.slice(i, i + 2).map(cachedBoxScore));
    for (const [index, result] of scores.entries()) {
      const match = matchById.get(recent[i + index]);
      const opponent = match && (Number(match.home_team_id) === localTeamId ? Number(match.away_team_id) : Number(match.home_team_id));
      const opponentExternal = opponent ? opponentById.get(opponent) : null;
      const score = result.status === "fulfilled" && Array.isArray(result.value) ? result.value : [];
      const verified = ownMapped || (!!opponentExternal && score.some((t) => Number(t.team?.id) === opponentExternal) && opponentExternal !== externalTeamId);
      const team = verified ? score.find((t) => Number(t.team?.id) === externalTeamId) : null;
      for (const p of team?.players ?? []) {
        if (!Number.isSafeInteger(p.id) || p.id <= 0 || !p.name || players.has(p.id)) continue;
        players.set(p.id, { id: p.id, name: p.name, age: null,
          number: p.shirtNumber && p.shirtNumber > 0 ? p.shirtNumber : null, position: p.position ?? null });
      }
      for (const p of stored.data ?? []) {
        const id = Number(p.external_player_id);
        if (Number(p.match_id) !== recent[i + index] || !Number.isSafeInteger(id) || id <= 0 ||
          !p.source_name || players.has(id)) continue;
        players.set(id, { id, name: p.source_name, age: null,
          number: Number(p.shirt_number) > 0 ? Number(p.shirt_number) : null, position: storedPosition(p.position_id) });
      }
    }
  }
  return [...players.values()];
}
