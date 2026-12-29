import "server-only";

export type FootballTeamDetails = {
  id: number; name: string; code: string | null; country: string | null; founded: number | null;
  national: boolean; city: string | null; stadium: string | null; capacity: number | null;
};
export type FootballLeague = { id: number; name: string; country: string; type: string };

type TeamResponse = {
  team: { id: number; name: string; code: string | null; country: string | null; founded: number | null; national: boolean };
  venue: { name: string | null; city: string | null; capacity: number | null } | null;
};

async function footballRequest<T>(path: string, params: Record<string, string>) {
  const key = process.env.API_FOOTBALL_KEY?.trim();
  if (!key) throw new Error("Falta configurar la clave de API-Football.");
  const url = new URL(path, "https://v3.football.api-sports.io");
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  const response = await fetch(url, { headers: { "x-apisports-key": key }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`API-Football respondió con el código ${response.status}.`);
  const data = await response.json() as { response: T[]; errors?: unknown };
  if (data.errors && Object.keys(data.errors).length) throw new Error("API-Football no pudo completar la consulta. Comprueba la cuota disponible.");
  return data.response ?? [];
}

export async function searchFootballTeams(params: { name?: string; id?: number }) {
  const rows = await footballRequest<TeamResponse>("/teams", params.id ? { id: String(params.id) } : { search: params.name ?? "" });
  return rows.map(({ team, venue }): FootballTeamDetails => ({
    id: team.id, name: team.name, code: team.code, country: team.country, founded: team.founded,
    national: team.national, city: venue?.city ?? null, stadium: venue?.name ?? null, capacity: venue?.capacity ?? null,
  }));
}

export async function getFootballTeamLeagues(id: number) {
  const rows = await footballRequest<{ league: { id: number; name: string; type: string }; country: { name: string } }>(
    "/leagues", { team: String(id), current: "true" },
  );
  return rows.map(({ league, country }): FootballLeague => ({ ...league, country: country.name }));
}

export type FootballSquadPlayer = {
  id: number; name: string; age: number | null; number: number | null;
  position: string | null;
};

export type FootballPlayerProfile = {
  id: number; name: string; firstname: string | null; lastname: string | null;
  birth: { date: string | null } | null; nationality: string | null;
};

export async function getFootballSquad(teamId: number) {
  const rows = await footballRequest<{ team: { id: number; name: string }; players: FootballSquadPlayer[] }>(
    "/players/squads", { team: String(teamId) },
  );
  return rows.find((row) => row.team.id === teamId)?.players ?? [];
}

export async function getFootballPlayerProfile(playerId: number) {
  const rows = await footballRequest<{ player: FootballPlayerProfile }>("/players/profiles", { player: String(playerId) });
  return rows.find((row) => row.player.id === playerId)?.player ?? null;
}

