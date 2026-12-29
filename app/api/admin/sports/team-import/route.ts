import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getHighlightlyTeam, searchHighlightlyTeams, type HighlightlyTeam } from "@/lib/highlightly.server";
import { getFootballTeamLeagues, searchFootballTeams } from "@/lib/api-football-teams.server";

export const dynamic = "force-dynamic";

function positiveId(value: unknown) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function publicTeam(team: HighlightlyTeam) {
  let logo: string | null = null;
  try {
    const url = new URL(team.logo ?? "");
    if (url.protocol === "https:") logo = url.toString();
  } catch { /* No usable logo supplied. */ }
  return { id: Number(team.id), name: String(team.name), type: team.type ?? null, logo };
}

export async function GET(request: NextRequest) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "Inicia sesión para importar equipos." }, { status: 401 });
  try {
    const enrichName = request.nextUrl.searchParams.get("enrichName")?.trim();
    const enrichId = positiveId(request.nextUrl.searchParams.get("enrichId"));
    if (enrichName != null) {
      if (enrichName.length < 3 || enrichName.length > 100) return NextResponse.json({ error: "Escribe al menos tres caracteres." }, { status: 400 });
      return NextResponse.json({ teams: await searchFootballTeams({ name: enrichName }) });
    }
    if (enrichId) {
      const [teams, leagueResult] = await Promise.all([
        searchFootballTeams({ id: enrichId }),
        getFootballTeamLeagues(enrichId).then((leagues) => ({ leagues, warning: null as string | null }))
          .catch(() => ({ leagues: [], warning: "No se pudieron consultar las ligas. Puedes seleccionarlas manualmente." })),
      ]);
      return NextResponse.json({ team: teams.find((team) => team.id === enrichId) ?? null, ...leagueResult });
    }
    const teamId = positiveId(request.nextUrl.searchParams.get("teamId"));
    let externalId = positiveId(request.nextUrl.searchParams.get("externalId"));
    if (teamId && request.nextUrl.searchParams.get("linked") === "1") {
      const { data, error } = await db.from("external_team_mappings").select("external_team_id")
        .eq("provider", "highlightly").eq("team_id", teamId).maybeSingle();
      if (error) throw new Error(error.message);
      externalId = positiveId(data?.external_team_id);
    }
    async function withLinks(teams: HighlightlyTeam[], remaining: string | null) {
      const ids = teams.map((team) => Number(team.id)).filter((id) => positiveId(id));
      const links = ids.length ? await db.from("external_team_mappings").select("external_team_id,team_id")
        .eq("provider", "highlightly").in("external_team_id", ids) : { data: [], error: null };
      if (links.error) throw new Error(links.error.message);
      const linked = new Map((links.data ?? []).map((row) => [Number(row.external_team_id), Number(row.team_id)]));
      return NextResponse.json({ teams: teams.map((team) => ({ ...publicTeam(team), linkedTeamId: linked.get(Number(team.id)) ?? null })), remaining });
    }
    if (externalId) {
      const { body, remaining } = await getHighlightlyTeam(externalId);
      return await withLinks(body && Number(body.id) === externalId ? [body] : [], remaining);
    }
    const name = request.nextUrl.searchParams.get("name")?.trim() ?? "";
    if (name.length < 2 || name.length > 100) return NextResponse.json({ error: "Escribe un nombre de entre 2 y 100 caracteres." }, { status: 400 });
    const { body, remaining } = await searchHighlightlyTeams(name);
    return await withLinks((body?.data ?? []).filter((t) => positiveId(t.id) && t.name), remaining);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo consultar Highlightly." }, { status: 502 });
  }
}

export async function POST(request: NextRequest) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "Inicia sesión para importar equipos." }, { status: 401 });
  const payload = await request.json().catch(() => null);
  const teamId = positiveId(payload?.teamId);
  const externalId = positiveId(payload?.externalId);
  if (!teamId || !externalId) return NextResponse.json({ error: "Faltan los identificadores del equipo." }, { status: 400 });
  try {
    const { body } = await getHighlightlyTeam(externalId);
    if (!body || Number(body.id) !== externalId) return NextResponse.json({ error: "Highlightly no reconoce el equipo." }, { status: 404 });
    const team = publicTeam(body);
    const [byExternal, byLocal] = await Promise.all([
      db.from("external_team_mappings").select("team_id").eq("provider", "highlightly").eq("external_team_id", externalId).maybeSingle(),
      db.from("external_team_mappings").select("external_team_id").eq("provider", "highlightly").eq("team_id", teamId).maybeSingle(),
    ]);
    if (byExternal.error || byLocal.error) throw new Error(byExternal.error?.message ?? byLocal.error?.message);
    if ((byExternal.data && Number(byExternal.data.team_id) !== teamId) ||
      (byLocal.data && Number(byLocal.data.external_team_id) !== externalId)) {
      return NextResponse.json({ error: "Este equipo ya tiene una vinculación distinta en Highlightly. Revisa la asociación existente." }, { status: 409 });
    }
    if (!byExternal.data) {
      const saved = await db.from("external_team_mappings").insert(
        { provider: "highlightly", external_team_id: externalId, team_id: teamId },
      );
      if (saved.error) throw new Error(saved.error.message);
    }
    if (team.logo) {
      const logo = await db.from("teams").update({ highlightly_logo_url: team.logo }).eq("id", teamId);
      if (logo.error) throw new Error(logo.error.message);
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo guardar la vinculación." }, { status: 502 });
  }
}
