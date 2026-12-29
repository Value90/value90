"use client";

import { useEffect, useState } from "react";
import type { FootballLeague, FootballTeamDetails } from "@/lib/api-football-teams.server";

export type ImportedHighlightlyTeam = { id: number; name: string; type: "club" | "national" | null; logo: string | null; linkedTeamId?: number | null };
export type FootballEnrichment = { team: FootballTeamDetails; leagues: FootballLeague[] };

export default function HighlightlyTeamImport({ teamId, initialName, onApply, onClose }: {
  teamId?: number; initialName: string; onApply: (team: ImportedHighlightlyTeam, replace: boolean, extra: FootballEnrichment | null) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState(initialName);
  const [externalId, setExternalId] = useState("");
  const [results, setResults] = useState<ImportedHighlightlyTeam[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [replace, setReplace] = useState(!teamId);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [extraCandidates, setExtraCandidates] = useState<FootballTeamDetails[]>([]);
  const [extra, setExtra] = useState<FootballEnrichment | null>(null);
  const [extraLoading, setExtraLoading] = useState(false);
  const [extraError, setExtraError] = useState("");

  async function search(linked = false) {
    const params = new URLSearchParams();
    if (linked && teamId) { params.set("teamId", String(teamId)); params.set("linked", "1"); }
    if (!linked && externalId.trim()) params.set("externalId", externalId.trim());
    else if (query.trim()) params.set("name", query.trim());
    if (!params.has("name") && !params.has("externalId") && !linked) { setError("Introduce el nombre o el identificador de Highlightly."); return; }
    setLoading(true); setError(""); setSelected(null); setResults([]);
    try {
      const response = await fetch(`/api/admin/sports/team-import?${params}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "No se pudo consultar Highlightly.");
      const teams: ImportedHighlightlyTeam[] = data.teams ?? [];
      setResults(teams);
      if (teams.length === 1 && (!teams[0].linkedTeamId || teams[0].linkedTeamId === teamId)) setSelected(teams[0].id);
      if (!teams.length) setError("No se encontraron equipos. Prueba otro nombre o identificador.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "No se pudo consultar Highlightly."); }
    finally { setLoading(false); }
  }

  useEffect(() => {
    if (teamId || initialName.trim().length >= 2) void search(Boolean(teamId));
    // Search once when the importer opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chosen = results.find((team) => team.id === selected);
  useEffect(() => { setExtra(null); setExtraCandidates([]); setExtraError(""); }, [selected]);

  async function loadExtra(id?: number) {
    if (!chosen) return;
    setExtraLoading(true); setExtraError(""); setExtra(null);
    try {
      const params = new URLSearchParams(id ? { enrichId: String(id) } : { enrichName: chosen.name });
      const response = await fetch(`/api/admin/sports/team-import?${params}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "No se pudo consultar API-Football.");
      if (id) {
        if (!data.team) throw new Error("No se encontró el equipo seleccionado.");
        setExtra({ team: data.team, leagues: data.leagues ?? [] });
        if (data.warning) setExtraError(data.warning);
      } else {
        setExtra(null); setExtraCandidates(data.teams ?? []);
        if (!data.teams?.length) setExtraError("No hay resultados adicionales para ese nombre.");
      }
    } catch (reason) { setExtraError(reason instanceof Error ? reason.message : "No se pudo consultar API-Football."); }
    finally { setExtraLoading(false); }
  }
  return <section className="mb-5 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4" aria-label="Importar equipo desde Highlightly">
    <p className="text-sm text-slate-700">Busca el equipo y confirma cuál corresponde. Puedes usar su identificador de Highlightly si hay varios nombres iguales.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm font-semibold">Nombre del equipo
        <input value={query} onChange={(event) => { setQuery(event.target.value); setExternalId(""); }} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal" placeholder="Ej. Real Betis" />
      </label>
      <label className="text-sm font-semibold">Identificador de Highlightly, opcional
        <input value={externalId} onChange={(event) => setExternalId(event.target.value.replace(/\D/g, ""))} inputMode="numeric" className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal" />
      </label>
    </div>
    <button type="button" disabled={loading || extraLoading} onClick={() => void search()} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{loading ? "Consultando…" : "Buscar en Highlightly"}</button>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="grid gap-2 sm:grid-cols-2">
      {results.map((team) => <button key={team.id} type="button" disabled={extraLoading || Boolean(team.linkedTeamId && team.linkedTeamId !== teamId)} onClick={() => setSelected(team.id)} aria-pressed={selected === team.id}
        className={`flex items-center gap-3 rounded-lg border p-3 text-left ${selected === team.id ? "border-emerald-700 bg-white ring-1 ring-emerald-700" : "border-slate-200 bg-white"}`}>
        {team.logo && <img src={team.logo} alt="" className="h-10 w-10 object-contain" />}
        <span><span className="block font-semibold">{team.name}</span><span className="text-xs text-slate-600">#{team.id} · {team.type === "national" ? "Selección" : team.type === "club" ? "Club" : "Tipo desconocido"}{team.linkedTeamId && team.linkedTeamId !== teamId ? ` · Vinculado al equipo #${team.linkedTeamId}` : ""}</span></span>
      </button>)}
    </div>
    {teamId && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={replace} onChange={(event) => setReplace(event.target.checked)} /> Reemplazar también el nombre y el tipo actuales</label>}
    {chosen && <div className="space-y-2 rounded-lg border border-emerald-200 bg-white p-3">
      <button type="button" disabled={extraLoading} onClick={() => void loadExtra()} className="rounded-lg border border-emerald-300 px-3 py-2 text-sm font-bold text-emerald-800 disabled:opacity-50">{extraLoading ? "Consultando…" : "Buscar datos adicionales en API-Football"}</button>
      <p className="text-xs text-slate-600">Busca país, fundación, ciudad, estadio, aforo y ligas disponibles. Confirma la ficha correcta.</p>
      {extraCandidates.map((candidate) => <button key={candidate.id} type="button" disabled={extraLoading} onClick={() => void loadExtra(candidate.id)}
        className={`block w-full rounded-lg border p-2 text-left text-sm ${extra?.team.id === candidate.id ? "border-emerald-600 bg-emerald-50" : "border-slate-200"}`}>
        {candidate.name} · {candidate.country ?? "País desconocido"} · {candidate.national ? "Selección" : "Club"} · #{candidate.id}
        {candidate.stadium && <span className="block text-xs text-slate-500">{candidate.stadium}</span>}
      </button>)}
      {extra && <div role="status" className="text-sm text-emerald-800">
        <p>Ficha adicional seleccionada · {extra.team.name}</p>
        <p>{[extra.team.country, extra.team.founded, extra.team.city, extra.team.stadium, extra.team.capacity == null ? null : `${extra.team.capacity.toLocaleString("es-ES")} plazas`].filter(Boolean).join(" · ")}</p>
        <p className="text-xs">Se completarán los campos vacíos. La liga se seleccionará si coincide con una competición local.</p>
      </div>}
      {extraError && <p role="alert" className="text-sm text-red-700">{extraError}</p>}
    </div>}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={!chosen || loading || extraLoading} onClick={() => chosen && onApply(chosen, replace, extra)} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">Rellenar formulario</button>
      <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm">Cerrar</button>
    </div>
    <p className="text-xs text-slate-600">Highlightly proporciona nombre, tipo y escudo cuando están disponibles. Completa los demás datos en el formulario.</p>
  </section>;
}
