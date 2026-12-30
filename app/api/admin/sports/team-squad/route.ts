import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  getProviderSquad, getSquadProfile, searchSquadTeams, verifySquadTeam,
  type SquadPlayer, type SquadProvider,
} from "@/lib/team-squad-providers.server";

export const dynamic = "force-dynamic";
type Db = Awaited<ReturnType<typeof createClient>>;
type Player = { id: number; name: string; short_name: string | null; birth_date: string | null; country_id: number | null; active: boolean };
const id = (v: unknown) => Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null;
const parts = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const normalized = (s: string) => parts(s).join(" ");
async function countryMatcher(db: Db) {
  const { data, error } = await db.from("countries").select("id,name,code,fifa_code");
  if (error) throw new Error(error.message);
  const english = new Intl.DisplayNames(["en"], { type: "region" });
  const spanish = new Intl.DisplayNames(["es"], { type: "region" });
  // Value90 stores three-letter FIFA codes. Match localized country names
  // through the two-letter region names supplied by Intl.
  const translations = new Map<string, string>();
  for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
    const code = String.fromCharCode(a, b);
    const en = english.of(code), es = spanish.of(code);
    if (en && es && en !== code && es !== code) translations.set(normalized(es), normalized(en));
  }
  const fifaNames: Record<string, string> = {
    ENG: "England", SCO: "Scotland", WAL: "Wales", NIR: "Northern Ireland",
  };
  return (nationality: string | null) => {
    if (!nationality) return null;
    const matches = (data ?? []).filter((c) => {
      const code = String(c.code ?? "").toUpperCase();
      const names = [c.name, c.code, c.fifa_code, translations.get(normalized(String(c.name))), fifaNames[code]];
      if (/^[A-Z]{2}$/.test(code)) names.push(english.of(code), spanish.of(code));
      return names.some((name) => name && normalized(String(name)) === normalized(nationality));
    });
    return matches.length === 1 ? Number(matches[0].id) : null;
  };
}
async function findCountry(db: Db, nationality: string | null) {
  return nationality ? (await countryMatcher(db))(nationality) : null;
}
const squadCache = new Map<string, { expires: number; players: SquadPlayer[] }>();
const clubCache = new Map<string, number>();
function providerFrom(value: unknown): SquadProvider {
  if (value == null || value === "api-football") return "api-football";
  if (value === "highlightly") return value;
  throw new Error("Proveedor no válido.");
}
async function currentSquad(db: Db, provider: SquadProvider, teamId: number, externalId: number, seasonId: number) {
  const key = `${provider}:${teamId}:${externalId}:${seasonId}`;
  const cached = squadCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.players;
  const players = await getProviderSquad(db, provider, teamId, externalId, seasonId);
  if (squadCache.size > 100) squadCache.clear();
  if (players.length) squadCache.set(key, { expires: Date.now() + 300_000, players });
  return players;
}
function score(source: string, player: Player) {
  const a = parts(source);
  if (!a.length) return 0;
  return Math.max(...[player.name, player.short_name ?? ""].map((name) => {
    const b = parts(name);
    if (!b.length) return 0;
    if (a.join(" ") === b.join(" ")) return 100;
    const last = a[a.length - 1];
    if (last.length < 3 || !b.includes(last)) return 0;
    const other = a.slice(0, -1).some((x) => b.some((y) => x === y || (x.length === 1 && y.startsWith(x))));
    return other ? 80 : 45;
  }));
}
async function allPlayers(db: Db) {
  const rows: Player[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("players").select("id,name,short_name,birth_date,country_id,active").order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if ((data ?? []).length < 1000) return rows;
  }
}
async function context(db: Db, teamId: number, seasonId: number, provider: SquadProvider) {
  const [team, season, mapping] = await Promise.all([
    db.from("teams").select("id,name,type").eq("id", teamId).maybeSingle(),
    db.from("seasons").select("id,start_date").eq("id", seasonId).maybeSingle(),
    db.from("external_team_mappings").select("external_team_id").eq("provider", provider).eq("team_id", teamId).maybeSingle(),
  ]);
  if (team.error || season.error || mapping.error) throw new Error(team.error?.message ?? season.error?.message ?? mapping.error?.message);
  if (!team.data || !season.data?.start_date) throw new Error("Equipo o temporada inexistente.");
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "numeric" }).formatToParts(new Date());
  const year = Number(date.find((p) => p.type === "year")?.value);
  const month = Number(date.find((p) => p.type === "month")?.value);
  if (Number(String(season.data.start_date).slice(0, 4)) !== (month >= 7 ? year : year - 1))
    throw new Error("La plantilla del proveedor es la actual. Selecciona la temporada actual.");
  if (team.data.type !== "Club") throw new Error("Esta función está disponible para clubes.");
  return { team: team.data, mapped: id(mapping.data?.external_team_id), year: Number(String(season.data.start_date).slice(0, 4)) };
}
async function validateTeam(db: Db, provider: SquadProvider, teamId: number, externalId: number, mapped: number | null) {
  if (mapped && mapped !== externalId) throw new Error("El club ya está vinculado a otro equipo del proveedor.");
  const key = `${provider}:${externalId}`;
  const [other, valid] = await Promise.all([
    db.from("external_team_mappings").select("team_id").eq("provider", provider).eq("external_team_id", externalId).maybeSingle(),
    (clubCache.get(key) ?? 0) > Date.now() ? Promise.resolve(true) : verifySquadTeam(provider, externalId),
  ]);
  if (other.error) throw new Error(other.error.message);
  if (other.data && Number(other.data.team_id) !== teamId) throw new Error("Este equipo del proveedor ya está vinculado a otro club.");
  if (!valid) throw new Error("El proveedor no reconoce este club.");
  if (valid) {
    if (clubCache.size > 100) clubCache.clear();
    clubCache.set(key, Date.now() + 300_000);
  }
}
async function auth() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  return { db, allowed: user?.email?.toLowerCase() === "pastues@icloud.com" };
}
function failure(error: unknown) {
  return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo completar la consulta." }, { status: 400 });
}
export async function GET(request: NextRequest) {
  const { db, allowed } = await auth();
  if (!allowed) return NextResponse.json({ error: "Se requiere acceso de administración." }, { status: 403 });
  let provider: SquadProvider = "highlightly";
  try {
    const q = request.nextUrl.searchParams;
    provider = providerFrom(q.get("provider"));
    const teamId = id(q.get("teamId")), seasonId = id(q.get("seasonId"));
    if (!teamId || !seasonId) throw new Error("Selecciona equipo y temporada.");
    const { team, mapped } = await context(db, teamId, seasonId, provider);
    const localPlayerId = id(q.get("localPlayerId"));
    if (localPlayerId) {
      const roster = await db.from("hist_player_teams").select("player_id").eq("team_id", teamId)
        .eq("season_id", seasonId).eq("player_id", localPlayerId).eq("active", true).maybeSingle();
      if (roster.error || !roster.data) throw new Error("El jugador no figura en esta plantilla.");
      const player = await db.from("players").select("id,name,short_name,birth_date,country_id,active").eq("id", localPlayerId).single();
      if (player.error) throw new Error(player.error.message);
      return NextResponse.json({ player: player.data });
    }
    if (q.get("nationalities") === "1") {
      const externalId = id(q.get("externalId")) ?? mapped;
      if (!externalId) throw new Error("Selecciona el club del proveedor.");
      await validateTeam(db, provider, teamId, externalId, mapped);
      const squad = await currentSquad(db, provider, teamId, externalId, seasonId);
      const requested = new Set((q.get("ids") ?? "").split(",").map(Number).filter((n) => Number.isSafeInteger(n) && n > 0));
      if (!requested.size || requested.size > 5) throw new Error("Selecciona hasta cinco jugadores por consulta.");
      const match = await countryMatcher(db);
      const nationalities: Array<{ playerId: number; nationality: string | null; countryId: number | null }> = [];
      let failed = 0;
      const needed = squad.filter((p) => requested.has(p.id));
      for (let i = 0; i < needed.length; i += 4) {
        await Promise.all(needed.slice(i, i + 4).map(async (p) => {
          try {
            const profile = await getSquadProfile(provider, p.id);
            if (!profile) { failed++; return; }
            nationalities.push({ playerId: p.id, nationality: profile.nationality, countryId: match(profile.nationality) });
          } catch { failed++; }
        }));
      }
      return NextResponse.json({ nationalities, failed });
    }
    const profileId = id(q.get("profileId"));
    if (profileId) {
      const externalId = id(q.get("externalId")) ?? mapped;
      if (!externalId) throw new Error("Selecciona el club del proveedor.");
      await validateTeam(db, provider, teamId, externalId, mapped);
      if (!(await currentSquad(db, provider, teamId, externalId, seasonId)).some((p) => p.id === profileId)) throw new Error("El jugador no figura en esta plantilla.");
      const profile = await getSquadProfile(provider, profileId);
      if (!profile) throw new Error("El proveedor no dispone de esta ficha.");
      return NextResponse.json({ nationality: profile.nationality, countryId: await findCountry(db, profile.nationality),
        birthDate: profile.birthDate, name: profile.name });
    }
    const search = q.get("search")?.trim();
    if (search != null) {
      if (search.length < 3) return NextResponse.json({ players: [] });
      const players = await allPlayers(db);
      return NextResponse.json({ players: players.filter((p) => normalized(p.name + " " + (p.short_name ?? "")).includes(normalized(search))).slice(0, 20) });
    }
    const externalId = id(q.get("externalId")) ?? mapped;
    if (!externalId) {
      const name = q.get("name")?.trim() || team.name;
      if (name.length < 2 || name.length > 100) throw new Error("Escribe un nombre de club válido.");
      const teams = await searchSquadTeams(provider, name);
      return NextResponse.json({ teams, needsTeam: true });
    }
    await validateTeam(db, provider, teamId, externalId, mapped);
    let squad: SquadPlayer[];
    try { squad = await currentSquad(db, provider, teamId, externalId, seasonId); }
    catch (error) {
      if (provider !== "highlightly") throw error;
      return NextResponse.json({ error: "No se pudieron consultar los partidos de Highlightly. Puedes usar API-Football.", code: "PROVIDER_UNAVAILABLE" }, { status: 503 });
    }
    if (!squad.length)
      return NextResponse.json({ error: provider === "highlightly"
        ? "Highlightly no ofrece participantes recientes para este club y temporada."
        : "API-Football no ofrece una plantilla para este club.", code: "NO_SQUAD" }, { status: 422 });
    const [players, identities, roster] = await Promise.all([
      allPlayers(db),
      squad.length ? db.from("external_player_identities").select("external_player_id,player_id,conflicted")
        .eq("provider", provider).in("external_player_id", squad.map((p) => p.id)) : Promise.resolve({ data: [], error: null }),
      db.from("hist_player_teams").select("player_id,shirt_number").eq("team_id", teamId).eq("season_id", seasonId).eq("active", true),
    ]);
    if (identities.error || roster.error) throw new Error(identities.error?.message ?? roster.error?.message);
    const links = new Map((identities.data ?? []).map((r) => [Number(r.external_player_id), r]));
    if (provider === "highlightly" && squad.length) {
      const existing = await db.from("external_player_mappings").select("external_player_id,player_id")
        .eq("provider", provider).eq("team_id", teamId).eq("season_id", seasonId).eq("status", "linked")
        .in("external_player_id", squad.map((p) => p.id)).limit(5000);
      if (existing.error) throw new Error(existing.error.message);
      for (const row of existing.data ?? []) {
        const key = Number(row.external_player_id), playerId = Number(row.player_id);
        if (!playerId) continue;
        const prior = links.get(key);
        links.set(key, { external_player_id: key, player_id: prior?.player_id ?? playerId,
          conflicted: !!prior?.conflicted || (!!prior?.player_id && Number(prior.player_id) !== playerId) });
      }
    }
    const present = new Set((roster.data ?? []).map((r) => Number(r.player_id)));
    const playerById = new Map(players.map((p) => [Number(p.id), p]));
    const assigned = [...present].map((playerId) => playerById.get(playerId)).filter((p): p is Player => !!p);
    const rows = squad.map((p: SquadPlayer) => {
      const link = links.get(p.id);
      const rosterMatches = p.number == null || p.number <= 0 ? [] : (roster.data ?? []).filter((r) =>
        Number(r.shirt_number) === p.number && !!playerById.get(Number(r.player_id)) &&
        score(p.name, playerById.get(Number(r.player_id))!) >= 80);
      const rosterMatch = rosterMatches.length === 1 ? playerById.get(Number(rosterMatches[0].player_id)) ?? null : null;
      const linked = link?.conflicted ? null : link?.player_id ? playerById.get(Number(link.player_id)) ?? null : rosterMatch;
      const candidates = players.map((x) => ({ player: x, score: score(p.name, x) })).filter((x) => x.score >= 45)
        .sort((a, b) => b.score - a.score).slice(0, 8).map((x) => x.player);
      return { ...p, linked, conflicted: !!link?.conflicted, already: !!linked && present.has(Number(linked.id)), candidates };
    });
    const candidateIds = [...new Set(rows.flatMap((p) => [...p.candidates, ...(p.linked ? [p.linked] : [])]).map((p) => Number(p.id)))];
    const clubsByPlayer: Record<number, string[]> = {};
    for (let i = 0; i < candidateIds.length; i += 100) {
      const roster = await db.from("hist_player_teams").select("player_id,team_id")
        .eq("season_id", seasonId).eq("active", true).in("player_id", candidateIds.slice(i, i + 100));
      if (roster.error) throw new Error(roster.error.message);
      const teamIds = [...new Set((roster.data ?? []).map((r) => Number(r.team_id)))];
      const clubs = teamIds.length ? await db.from("teams").select("id,name,type").in("id", teamIds) : { data: [], error: null };
      if (clubs.error) throw new Error(clubs.error.message);
      const names = new Map((clubs.data ?? []).filter((t) => t.type === "Club" && Number(t.id) !== teamId).map((t) => [Number(t.id), t.name as string]));
      for (const r of roster.data ?? []) {
        const name = names.get(Number(r.team_id));
        if (name) (clubsByPlayer[Number(r.player_id)] ??= []).push(name);
      }
    }
    return NextResponse.json({ externalId, provider, players: rows, clubsByPlayer, assigned });
  } catch (error) {
    if (provider === "api-football" && (error instanceof TypeError ||
      (error instanceof Error && /^(API-Football|Falta configurar la clave de API-Football)/.test(error.message)))) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "API-Football no está disponible.",
        code: "PROVIDER_UNAVAILABLE" }, { status: 503 });
    }
    return failure(error);
  }
}
export async function POST(request: NextRequest) {
  const { db, allowed } = await auth();
  if (!allowed) return NextResponse.json({ error: "Se requiere acceso de administración." }, { status: 403 });
  try {
    const body = await request.json();
    const provider = providerFrom(body.provider);
    const teamId = id(body.teamId), seasonId = id(body.seasonId), externalId = id(body.externalId);
    const externalPlayerId = id(body.playerExternalId), selectedId = id(body.playerId), positionId = id(body.positionId);
    const countryId = id(body.countryId);
    if (body.countryId && !countryId) throw new Error("Nacionalidad no válida.");
    if (countryId) {
      const country = await db.from("countries").select("id").eq("id", countryId).maybeSingle();
      if (country.error || !country.data) throw new Error("La nacionalidad seleccionada no existe.");
    }
    if (!teamId || !seasonId || !externalId || !externalPlayerId || (!positionId && body.action !== "nationality")) throw new Error("Faltan datos de la plantilla.");
    const { mapped } = await context(db, teamId, seasonId, provider);
    await validateTeam(db, provider, teamId, externalId, mapped);
    const squad = await currentSquad(db, provider, teamId, externalId, seasonId);
    const member = squad.find((p) => p.id === externalPlayerId);
    if (!member) throw new Error("El jugador ya no figura en la plantilla del proveedor.");
    if (body.action === "nationality") {
      if (!countryId) throw new Error("Selecciona una nacionalidad.");
      const identity = await db.from("external_player_identities").select("player_id,conflicted")
        .eq("provider", provider).eq("external_player_id", externalPlayerId).maybeSingle();
      if (identity.error || identity.data?.conflicted) throw new Error("La identidad requiere revisión.");
      const target = identity.data?.player_id ? Number(identity.data.player_id) : selectedId;
      if (!target || (selectedId && target !== selectedId)) throw new Error("Selecciona la ficha correcta.");
      const roster = await db.from("hist_player_teams").select("player_id").eq("player_id", target)
        .eq("team_id", teamId).eq("season_id", seasonId).eq("active", true).maybeSingle();
      if (roster.error || !roster.data) throw new Error("El jugador no figura en esta plantilla.");
      const updated = await db.from("players").update({ country_id: countryId }).eq("id", target);
      if (updated.error) throw new Error(updated.error.message);
      return NextResponse.json({ ok: true, playerId: target });
    }
    const [identity, position] = await Promise.all([
      db.from("external_player_identities").select("player_id,conflicted").eq("provider", provider).eq("external_player_id", externalPlayerId).maybeSingle(),
      db.from("positions").select("id").eq("id", positionId).maybeSingle(),
    ]);
    if (identity.error || position.error) throw new Error(identity.error?.message ?? position.error?.message);
    if (!position.data || identity.data?.conflicted) throw new Error("La posición o identidad requiere revisión.");
    let playerId = identity.data?.player_id ? Number(identity.data.player_id) : selectedId;
    if (identity.data?.player_id && selectedId && playerId !== selectedId) throw new Error("El proveedor ya está vinculado a otra ficha.");
    if (playerId) {
      const inverse = await db.from("external_player_identities").select("external_player_id")
        .eq("provider", provider).eq("player_id", playerId).neq("external_player_id", externalPlayerId).limit(1);
      if (inverse.error) throw new Error(inverse.error.message);
      if (inverse.data?.length) throw new Error("Esta ficha ya tiene otro identificador de este proveedor. Revisa el vínculo.");
    }
    if (!playerId) {
      if (body.create !== true) throw new Error("Selecciona una ficha existente o confirma la creación.");
      const profile = await getSquadProfile(provider, externalPlayerId);
      if (!profile) throw new Error("No se pudo obtener la ficha completa del jugador.");
      const name = profile.name;
      const existing = (await allPlayers(db)).filter((p) => normalized(p.name) === normalized(name) ||
        (!!profile.birthDate && p.birth_date === profile.birthDate && score(member.name, p) >= 80));
      if (existing.length) throw new Error("Ya existe una posible ficha con el nombre o la fecha. Búscala y vincúlala.");
      const resolvedCountryId = countryId ?? await findCountry(db, profile.nationality);
      const created = await db.from("players").insert({
        name, short_name: profile.shortName, birth_date: profile.birthDate, country_id: resolvedCountryId, active: true,
      }).select("id").single();
      if (created.error) throw new Error(created.error.message);
      playerId = Number(created.data.id);
    } else {
      const existing = await db.from("players").select("id").eq("id", playerId).maybeSingle();
      if (existing.error || !existing.data) throw new Error("La ficha seleccionada no existe.");
      if (countryId) {
        const updated = await db.from("players").update({ country_id: countryId }).eq("id", playerId);
        if (updated.error) throw new Error(updated.error.message);
      }
    }
    if (!mapped) {
      const saved = await db.from("external_team_mappings").insert({ provider, external_team_id: externalId, team_id: teamId });
      if (saved.error && saved.error.code !== "23505") throw new Error(saved.error.message);
      const check = await db.from("external_team_mappings").select("team_id").eq("provider", provider).eq("external_team_id", externalId).single();
      if (check.error || Number(check.data?.team_id) !== teamId) throw new Error("Conflicto al guardar el vínculo del club.");
    }
    if (!identity.data?.player_id) {
      const saved = await db.from("external_player_identities").insert({ provider, external_player_id: externalPlayerId, player_id: playerId });
      if (saved.error) throw new Error("No se pudo guardar la identidad del proveedor. Revisa la ficha antes de reintentar.");
    }
    const roster = await db.from("hist_player_teams").upsert({
      player_id: playerId, team_id: teamId, season_id: seasonId, position_id: positionId,
      shirt_number: member.number ?? 0, active: true,
    }, { onConflict: "player_id,team_id,season_id" });
    if (roster.error) throw new Error(roster.error.message);
    if (body.moveFromOtherClubs === true) {
      const clubs = await db.from("teams").select("id").eq("type", "Club");
      if (clubs.error) throw new Error(clubs.error.message);
      const others = (clubs.data ?? []).map((t) => Number(t.id)).filter((t) => t !== teamId);
      if (others.length) {
        const ended = await db.from("hist_player_teams").update({ active: false }).eq("player_id", playerId)
          .eq("season_id", seasonId).in("team_id", others);
        if (ended.error) throw new Error("La ficha se guardó, pero no se pudieron cerrar los vínculos anteriores.");
      }
    }
    return NextResponse.json({ ok: true, playerId });
  } catch (error) { return failure(error); }
}
