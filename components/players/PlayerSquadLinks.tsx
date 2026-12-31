"use client";

import { useEffect, useMemo, useState } from "react";
import { getHistPlayerTeams, type HistPlayerTeam } from "@/services/hist-player-team.service";
import { getTeams } from "@/services/team.service";
import { getSeasons } from "@/services/season.service";
import type { Player } from "@/types/player";

interface Props {
  players: Player[];
  loading: boolean;
  error: string;
  onEdit: (player: Player) => void;
}

const PAGE_SIZE = 25;

function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es").trim();
}

export default function PlayerSquadLinks({ players, loading, error, onEdit }: Props) {
  const [links, setLinks] = useState<HistPlayerTeam[]>([]);
  const [teams, setTeams] = useState<Awaited<ReturnType<typeof getTeams>>>([]);
  const [seasons, setSeasons] = useState<Awaited<ReturnType<typeof getSeasons>>>([]);
  const [linksLoading, setLinksLoading] = useState(true);
  const [linksError, setLinksError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const [seasonId, setSeasonId] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLinksLoading(true);
      setLinksError("");
      try {
        const [history, teamData, seasonData] = await Promise.all([
          getHistPlayerTeams(), getTeams(), getSeasons(),
        ]);
        if (cancelled) return;
        setLinks(history);
        setTeams(teamData);
        setSeasons(seasonData);
      } catch {
        if (!cancelled) setLinksError("No se pudieron cargar las plantillas y temporadas.");
      } finally {
        if (!cancelled) setLinksLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [attempt]);

  const teamNames = useMemo(() => new Map(teams.map((team) => [team.id, team.name])), [teams]);
  const seasonMap = useMemo(() => new Map(seasons.map((season) => [season.id, season])), [seasons]);
  const linksByPlayer = useMemo(() => {
    const grouped = new Map<number, HistPlayerTeam[]>();
    for (const link of links) {
      const entries = grouped.get(link.playerId) ?? [];
      entries.push(link);
      grouped.set(link.playerId, entries);
    }
    for (const entries of grouped.values()) {
      entries.sort((a, b) =>
        (seasonMap.get(b.seasonId)?.startDate ?? "").localeCompare(seasonMap.get(a.seasonId)?.startDate ?? "") ||
        (b.startDate ?? "").localeCompare(a.startDate ?? "") ||
        (teamNames.get(a.teamId) ?? "").localeCompare(teamNames.get(b.teamId) ?? "", "es")
      );
    }
    return grouped;
  }, [links, seasonMap, teamNames]);

  const filtered = useMemo(() => {
    const query = normalize(search);
    return players.filter((player) => {
      const entries = linksByPlayer.get(player.id) ?? [];
      const visible = seasonId ? entries.filter((entry) => String(entry.seasonId) === seasonId) : entries;
      if (seasonId && visible.length === 0) return false;
      return !query || normalize(player.name).includes(query) ||
        normalize(player.shortName ?? "").includes(query) ||
        visible.some((entry) => normalize(teamNames.get(entry.teamId) ?? "").includes(query));
    });
  }, [players, linksByPlayer, search, seasonId, teamNames]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const displayed = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  if (loading || linksLoading) return <p role="status" className="text-sm text-slate-600">Cargando plantillas...</p>;
  if (error || linksError) return (
    <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-700">
      {error || linksError}
      {!error && <button type="button" className="ml-3 font-semibold underline" onClick={() => setAttempt((n) => n + 1)}>Reintentar</button>}
    </div>
  );

  return (
    <section className="space-y-4" aria-label="Plantillas y temporadas">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Vínculos de plantilla</h2>
        <p className="mt-1 text-sm text-slate-600">Consulta los equipos y temporadas registrados para cada jugador.</p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <label className="flex flex-1 flex-col gap-1 text-sm font-medium text-slate-700">
          Buscar jugador o equipo
          <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }}
            placeholder="Nombre del jugador o equipo" className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-normal" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          Temporada
          <select value={seasonId} onChange={(event) => { setSeasonId(event.target.value); setPage(1); }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-normal">
            <option value="">Todas las temporadas</option>
            {seasons.map((season) => <option key={season.id} value={season.id}>{season.name}</option>)}
          </select>
        </label>
      </div>
      <p className="text-sm text-slate-600">{filtered.length} jugadores</p>
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-100 text-slate-700">
            <tr><th className="px-4 py-3">Jugador</th><th className="px-4 py-3">Equipo y temporada</th><th className="px-4 py-3">Acciones</th></tr>
          </thead>
          <tbody>
            {displayed.map((player) => {
              const entries = (linksByPlayer.get(player.id) ?? []).filter((entry) => !seasonId || String(entry.seasonId) === seasonId);
              return (
                <tr key={player.id} className="border-t border-slate-200 align-top">
                  <td className="px-4 py-3 font-semibold text-slate-900">{player.name}</td>
                  <td className="px-4 py-3">
                    {entries.length ? (
                      <ul className="space-y-2">
                        {entries.map((entry) => (
                          <li key={entry.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="font-medium text-slate-800">{teamNames.get(entry.teamId) ?? `Equipo #${entry.teamId}`}</span>
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{seasonMap.get(entry.seasonId)?.name ?? `Temporada #${entry.seasonId}`}</span>
                          </li>
                        ))}
                      </ul>
                    ) : <span className="text-slate-500">Sin plantilla vinculada</span>}
                  </td>
                  <td className="px-4 py-3">
                    <button type="button" onClick={() => onEdit(player)} className="font-medium text-slate-700 underline hover:text-slate-900">Editar</button>
                  </td>
                </tr>
              );
            })}
            {!displayed.length && <tr><td colSpan={3} className="px-4 py-6 text-slate-500">No hay jugadores que coincidan.</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-between gap-3 text-sm">
          <button type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}
            className="rounded-lg border border-slate-300 px-3 py-2 disabled:opacity-40">Anterior</button>
          <span>Página {currentPage} de {pages}</span>
          <button type="button" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}
            className="rounded-lg border border-slate-300 px-3 py-2 disabled:opacity-40">Siguiente</button>
        </div>
      )}
    </section>
  );
}
