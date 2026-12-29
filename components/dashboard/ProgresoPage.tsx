"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { getSeasons } from "@/services/season.service";
import { getCompetitions } from "@/services/competition.service";
import { getTeams } from "@/services/team.service";
import HighlightlyProgress from "@/components/dashboard/HighlightlyProgress";
import HighlightlyCompetitions from "@/components/dashboard/HighlightlyCompetitions";
import TeamSquadCheck from "@/components/dashboard/TeamSquadCheck";
import {
  getHistPlayerTeamsByTeamAndSeason,
} from "@/services/hist-player-team.service";

import type { Season } from "@/services/season.service";
import type { Competition } from "@/services/competition.service";
import type { Team } from "@/services/team.service";
import type { Stage } from "@/services/stage.service";
import type { Match } from "@/services/match.service";

type ProgressMatch = Pick<Match, "id" | "competitionId" | "seasonId" | "stageId" | "homeTeamId" | "awayTeamId" | "date">;
type MatchDetail = { count: number; statsCount: number; teams: number[]; statsTeams: number[] };

type Tab = "teams" | "stages" | "highlightly" | "competitions";

interface TeamProgress {
  team: Team;
  hasSquad: boolean;
  playerCount: number;
  hasCountry: boolean;
  hasStadium: boolean;
}

interface StageProgress {
  stage: Stage;
  matchCount: number;
  participationTeamCount: number;
  statsCount: number;
  participationCount: number;
}

interface MatchProgress {
  match: ProgressMatch;
  homeTeamName: string;
  awayTeamName: string;
  hasParticipationHome: boolean;
  hasParticipationAway: boolean;
  hasStatsHome: boolean;
  hasStatsAway: boolean;
}

export default function ProgresoPage() {
  /*
   * ============================================================
   * DATOS
   * ============================================================
   */

  const [seasons, setSeasons] =
    useState<Season[]>([]);

  const [competitions, setCompetitions] =
    useState<Competition[]>([]);

  const [teams, setTeams] =
    useState<Team[]>([]);

  const [stages, setStages] =
    useState<Stage[]>([]);

  const [matches, setMatches] = useState<ProgressMatch[]>([]);
  const [squadCounts, setSquadCounts] = useState<Record<number, number>>({});
  const [details, setDetails] = useState<Record<number, MatchDetail>>({});
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [detailsError, setDetailsError] = useState("");
  const overviewCache = useRef(new Map<number, { at: number; matches: ProgressMatch[]; stages: Stage[]; squadCounts: Record<number, number> }>());
  const detailsCache = useRef(new Map<string, { at: number; details: Record<number, MatchDetail> }>());

  const [selectedSeasonId, setSelectedSeasonId] =
    useState<number | "">("");

  const [selectedCompetitionId, setSelectedCompetitionId] =
    useState<number | "">("");

  const [selectedStageId, setSelectedStageId] =
    useState<number | "">("");

  const [activeTab, setActiveTab] =
    useState<Tab>("teams");

  useEffect(() => {
    const openIncident = (event: Event) => {
      const detail = (event as CustomEvent<{ competitionId?: number | null }>).detail;
      setActiveTab("highlightly");
      if (detail?.competitionId) setSelectedCompetitionId(Number(detail.competitionId));
    };
    window.addEventListener("navigate-progress-tab", openIncident);
    return () => window.removeEventListener("navigate-progress-tab", openIncident);
  }, []);

  const [loading, setLoading] =
    useState(true);

  const [recalculatingRound, setRecalculatingRound] = useState(false);
  const [roundCalculationMessage, setRoundCalculationMessage] = useState("");

  const [checkingTeam, setCheckingTeam] = useState<Team | null>(null);
  async function refreshCheckedSquad() {
    if (!checkingTeam || selectedSeasonId === "") return;
    const teamId = checkingTeam.id;
    try {
      const squad = await getHistPlayerTeamsByTeamAndSeason(teamId, selectedSeasonId);
      setSquadCounts((old) => ({ ...old, [teamId]: squad.length }));
      const cached = overviewCache.current.get(selectedSeasonId);
      if (cached) cached.squadCounts = { ...cached.squadCounts, [teamId]: squad.length };
    } catch (error) { console.error("No se pudo actualizar el contador de plantilla:", error); }
  }

  /*
   * ============================================================
   * CARGAR DATOS
   * ============================================================
   */

  useEffect(() => {
    const loadData = async () => {
      try {
        setLoading(true);

        const [seasonsData, competitionsData, teamsData] = await Promise.all([
          getSeasons(), getCompetitions(), getTeams(),
        ]);
        setSeasons(seasonsData); setCompetitions(competitionsData); setTeams(teamsData);
        const preferred = [...seasonsData].sort((a, b) => Number(b.active) - Number(a.active)
          || String(b.startDate ?? "").localeCompare(String(a.startDate ?? "")))[0];
        if (preferred) setSelectedSeasonId(preferred.id);
      } catch (error) {
        setLoadError("No se pudieron cargar los datos de Progreso.");
        console.error(
          "Error cargando datos de progreso:",
          error
        );
      } finally {
        setLoading(false);
      }
    };

    loadData();
  }, []);

  /*
   * ============================================================
   * COMPETICIONES DISPONIBLES
   *
   * Incluimos:
   * - Ligas
   * - Selecciones
   *
   * Una competición aparece si está relacionada con la
   * temporada mediante partidos o equipos.
   * ============================================================
   */

  const availableCompetitions =
    useMemo(() => {
      if (selectedSeasonId === "") {
        return [];
      }

      const competitionIds = new Set<number>();

      /*
       * Una competición pertenece a la temporada si tiene
       * partidos registrados en esa temporada.
       */
      matches
        .filter(
          (match) =>
            match.seasonId === selectedSeasonId
        )
        .forEach((match) => {
          competitionIds.add(match.competitionId);
        });

      /*
       * También añadimos competiciones asociadas directamente
       * a equipos que tienen plantilla en la temporada.
       *
       * La plantilla es la referencia para que una selección
       * pueda aparecer aunque todavía no tenga partidos cargados.
       */
      teams.forEach((team) => {
        if (
          team.competitionId !== null &&
          team.competitionId !== undefined
        ) {
          competitionIds.add(team.competitionId);
        }
      });

      return competitions
        .filter((competition) =>
          competitionIds.has(competition.id)
        )
        .sort((a, b) =>
          a.name.localeCompare(b.name)
        );
    }, [
      selectedSeasonId,
      competitions,
      matches,
      teams,
    ]);

  /*
   * ============================================================
   * CAMBIO DE TEMPORADA
   * ============================================================
   */

  const handleSeasonChange = (
    value: string
  ) => {
    const seasonId =
      value === ""
        ? ""
        : Number(value);

    setSelectedSeasonId(seasonId);
    setSelectedCompetitionId("");
    setSelectedStageId("");
    setSquadCounts({});
  };

  /*
   * ============================================================
   * JORNADAS DISPONIBLES
   * ============================================================
   */

  const availableStages = useMemo(() => {
    if (selectedSeasonId === "") return [];
    const competitionStages = selectedCompetitionId === "" ? null : new Set(matches
      .filter((match) => match.competitionId === selectedCompetitionId).map((match) => match.stageId));

    return stages
      .filter((stage) => stage.seasonId === selectedSeasonId)
      .filter((stage) => !competitionStages || competitionStages.has(stage.id))
      .sort((a, b) => {
        const numberA = Number(a.name.match(/\d+/)?.[0] ?? -1);
        const numberB = Number(b.name.match(/\d+/)?.[0] ?? -1);
        return numberA !== numberB
          ? numberB - numberA
          : b.displayOrder - a.displayOrder;
      });
  }, [stages, matches, selectedSeasonId, selectedCompetitionId]);

  const handleStageChange = (value: string) => {
    setSelectedStageId(value === "" ? "" : Number(value));
  };

  /*
   * ============================================================
   * EQUIPOS
   * ============================================================
   */

  const teamProgress = useMemo<
    TeamProgress[]
  >(() => {
    if (selectedSeasonId === "") {
      return [];
    }

    /*
     * Para una temporada, los equipos que tienen plantilla
     * registrada son equipos válidos aunque no tengan todavía
     * partidos cargados.
     */
    const teamsWithSeasonSquad = new Set<number>(Object.entries(squadCounts)
      .filter(([, count]) => count > 0).map(([teamId]) => Number(teamId)));

    /*
     * Equipos que aparecen en partidos de la competición
     * seleccionada. Esto permite incluir selecciones aunque
     * su competitionId no esté configurado de forma permanente.
     */
    const teamsFromSelectedCompetition =
      new Set<number>();

    if (selectedCompetitionId !== "") {
      matches
        .filter(
          (match) =>
            match.seasonId === selectedSeasonId &&
            match.competitionId === selectedCompetitionId
        )
        .forEach((match) => {
          teamsFromSelectedCompetition.add(
            match.homeTeamId
          );
          teamsFromSelectedCompetition.add(
            match.awayTeamId
          );
        });
    }

    const filteredTeams = teams.filter((team) => {
      if (selectedCompetitionId === "") {
        return (
          team.competitionId !== null &&
          team.competitionId !== undefined
        ) || teamsWithSeasonSquad.has(team.id);
      }

      return (
        team.competitionId === selectedCompetitionId ||
        teamsFromSelectedCompetition.has(team.id)
      );
    });

    return filteredTeams
      .map((team) => ({
        team,

        hasSquad:
          teamsWithSeasonSquad.has(team.id),

        playerCount:
          squadCounts[team.id] ?? 0,

        hasCountry:
          team.countryId !== null &&
          team.countryId !== undefined,

        hasStadium:
          Boolean(
            team.stadium &&
            team.stadium.trim() !== ""
          ),
      }))
      .sort((a, b) =>
        a.team.name.localeCompare(
          b.team.name
        )
      );
  }, [
    teams,
    matches,
    selectedCompetitionId,
    selectedSeasonId,
    squadCounts,
  ]);

  useEffect(() => {
    if (selectedSeasonId === "") { setOverviewLoading(false); return; }
    const cached = overviewCache.current.get(selectedSeasonId);
    if (cached && Date.now() - cached.at < 60_000) {
      setMatches(cached.matches); setStages(cached.stages); setSquadCounts(cached.squadCounts);
      setLoadError(""); setOverviewLoading(false); return;
    }
    const controller = new AbortController();
    setOverviewLoading(true); setLoadError("");
    fetch("/api/admin/sports/progress-overview?seasonId=" + selectedSeasonId, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "No se pudo cargar el progreso.");
        if (!controller.signal.aborted) {
          const entry = { at: Date.now(), matches: data.matches ?? [], squadCounts: data.squadCounts ?? {}, stages: data.stages ?? [] };
          overviewCache.current.set(selectedSeasonId, entry);
          setMatches(entry.matches); setSquadCounts(entry.squadCounts); setStages(entry.stages);
        }
      }).catch((error) => { if (!controller.signal.aborted) setLoadError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setOverviewLoading(false); });
    return () => controller.abort();
  }, [selectedSeasonId]);

  useEffect(() => {
    if (activeTab !== "stages" || selectedSeasonId === "") return;
    const controller = new AbortController();
    setDetailsLoading(true); setDetailsError(""); setDetails({});
    const params = new URLSearchParams({ seasonId: String(selectedSeasonId), details: "1" });
    if (selectedCompetitionId !== "") params.set("competitionId", String(selectedCompetitionId));
    if (selectedStageId !== "") params.set("stageId", String(selectedStageId));
    const key = params.toString();
    const cached = detailsCache.current.get(key);
    if (cached && Date.now() - cached.at < 60_000) {
      setDetails(cached.details); setDetailsLoading(false); return;
    }
    fetch("/api/admin/sports/progress-overview?" + params, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "No se pudieron cargar las jornadas.");
        if (!controller.signal.aborted) {
          const entry = { at: Date.now(), details: data.details ?? {} };
          detailsCache.current.set(key, entry); setDetails(entry.details);
        }
      }).catch((error) => { if (!controller.signal.aborted) setDetailsError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setDetailsLoading(false); });
    return () => controller.abort();
  }, [activeTab, selectedSeasonId, selectedCompetitionId, selectedStageId]);

  /*
   * ============================================================
   * COMPLETAR DATOS DE EQUIPOS
   * ============================================================
   */

  const teamProgressWithSquads =
    useMemo<TeamProgress[]>(() => {
      return teamProgress;
    }, [teamProgress]);

  /*
   * ============================================================
   * JORNADAS
   * ============================================================
   *
   * IMPORTANTE:
   *
   * Las jornadas se ordenan por el número de jornada
   * que aparece en el nombre, de mayor a menor.
   *
   * Ejemplo:
   *
   * Jornada 4
   * Jornada 3
   * Jornada 2
   * Jornada 1
   *
   * De esta forma no dependemos de displayOrder,
   * que puede contener valores históricos diferentes.
   * ============================================================
   */

  const stageProgress = useMemo<StageProgress[]>(() => {
    const byStage = new Map<number, ProgressMatch[]>();
    for (const match of matches) {
      if (selectedCompetitionId !== "" && match.competitionId !== selectedCompetitionId) continue;
      const list = byStage.get(match.stageId) ?? [];
      list.push(match); byStage.set(match.stageId, list);
    }
    return availableStages.map((stage) => {
      const list = byStage.get(stage.id) ?? []; const teamIds = new Set<number>();
      let participationCount = 0, statsCount = 0;
      for (const match of list) {
        const detail = details[match.id]; if (!detail) continue;
        detail.teams.forEach((id) => teamIds.add(id));
        participationCount += detail.count; statsCount += detail.statsCount;
      }
      return { stage, matchCount: list.length, participationTeamCount: teamIds.size, participationCount, statsCount };
    });
  }, [availableStages, matches, details, selectedCompetitionId]);

  const matchProgress = useMemo<MatchProgress[]>(() => {
    if (selectedStageId === "") return [];
    const teamNames = new Map(teams.map((team) => [team.id, team.name]));
    return matches.filter((m) => m.stageId === selectedStageId && (selectedCompetitionId === "" || m.competitionId === selectedCompetitionId))
      .sort((a, b) => a.date.localeCompare(b.date)).map((match) => {
        const detail = details[match.id];
        return { match, homeTeamName: teamNames.get(match.homeTeamId) ?? "Local",
          awayTeamName: teamNames.get(match.awayTeamId) ?? "Visitante",
          hasParticipationHome: detail?.teams.includes(match.homeTeamId) ?? false,
          hasParticipationAway: detail?.teams.includes(match.awayTeamId) ?? false,
          hasStatsHome: detail?.statsTeams.includes(match.homeTeamId) ?? false,
          hasStatsAway: detail?.statsTeams.includes(match.awayTeamId) ?? false };
      });
  }, [matches, teams, details, selectedStageId, selectedCompetitionId]);

  /*
   * ============================================================
   * EDITAR EQUIPO
   * ============================================================
   */

  const handleEditTeam = (
    teamId: number
  ) => {
    window.dispatchEvent(
      new CustomEvent("edit-team", {
        detail: {
          teamId,
        },
      })
    );
  };

  const handleCalculateRoundV90 = async () => {
    if (selectedSeasonId === "" || selectedCompetitionId === "" || selectedStageId === "") {
      setRoundCalculationMessage("Selecciona una temporada, una competición y una jornada concreta.");
      return;
    }
    setRecalculatingRound(true);
    setRoundCalculationMessage("");
    try {
      const response = await fetch("/api/admin/own-ratings/recalculate-round", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seasonId: selectedSeasonId, competitionId: selectedCompetitionId, stageId: selectedStageId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "No se pudo calcular el V90 de la jornada.");
      setRoundCalculationMessage(`${result.message} V90 calculados: ${result.v90.calculated}; pendientes: ${result.v90.pending}.`);
    } catch (error) {
      setRoundCalculationMessage(error instanceof Error ? error.message : "No se pudo calcular el V90 de la jornada.");
    } finally {
      setRecalculatingRound(false);
    }
  };

  /*
   * ============================================================
   * RENDER
   * ============================================================
   */

  return (
    <div className="w-full p-4 sm:p-5 md:p-6 lg:p-8">

      {/* ======================================================
          CABECERA
          ====================================================== */}

      <div className="mb-7 sm:mb-8">

        <h1 className="text-2xl font-bold text-slate-800 sm:text-3xl md:text-4xl">
          Progreso
        </h1>

        <p className="mt-2 text-slate-600">
          Control de los datos registrados y
          pendientes de cada temporada.
        </p>

      </div>

      {/* ======================================================
          FILTROS
          ====================================================== */}

      <div className="mb-6 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:mb-8 sm:p-5">

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">

          {/* TEMPORADA */}

          <div>

            <label className="mb-2 block text-sm font-semibold text-slate-700">
              Temporada
            </label>

            <select
              value={selectedSeasonId}
              onChange={(event) =>
                handleSeasonChange(
                  event.target.value
                )
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-slate-500"
            >

              <option value="">
                Seleccionar temporada
              </option>

              {seasons.map(
                (season) => (
                  <option
                    key={season.id}
                    value={season.id}
                  >
                    {season.name}
                  </option>
                )
              )}

            </select>

          </div>

          {/* COMPETICIÓN */}

          <div>

            <label className="mb-2 block text-sm font-semibold text-slate-700">
              Liga / Selección
            </label>

            <select
              value={
                selectedCompetitionId
              }
              onChange={(event) => {
                setSelectedStageId("");
                setSelectedCompetitionId(
                  event.target.value === ""
                    ? ""
                    : Number(
                        event.target.value
                      )
                );
              }}
              disabled={
                selectedSeasonId === ""
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none disabled:bg-slate-100"
            >

              <option value="">
                Todas
              </option>

              {availableCompetitions.map(
                (competition) => (
                  <option
                    key={competition.id}
                    value={competition.id}
                  >
                    {competition.name}
                  </option>
                )
              )}

            </select>

          </div>

          {/* JORNADA */}

          <div>
            <label className="mb-2 block text-sm font-semibold text-slate-700">
              Jornada
            </label>

            <select
              value={selectedStageId}
              onChange={(event) => handleStageChange(event.target.value)}
              disabled={selectedSeasonId === ""}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none disabled:bg-slate-100"
            >
              <option value="">Todas</option>
              {availableStages.map((stage) => (
                <option key={stage.id} value={stage.id}>
                  {stage.name}
                </option>
              ))}
            </select>
          </div>

        </div>

      </div>

      {/* ======================================================
          TABS
          ====================================================== */}

      <div className="mb-5 flex gap-1 overflow-x-auto border-b border-slate-200 sm:mb-6 sm:gap-2">

        <button type="button" onClick={() => setActiveTab("competitions")} className={`shrink-0 px-4 py-3 text-sm font-semibold transition sm:px-5 ${activeTab === "competitions" ? "border-b-2 border-slate-800 text-slate-800" : "text-slate-500 hover:text-slate-800"}`}>Competición</button>

        <button
          type="button"
          onClick={() =>
            setActiveTab("teams")
          }
          className={`shrink-0 px-4 py-3 text-sm font-semibold transition sm:px-5 ${
            activeTab === "teams"
              ? "border-b-2 border-slate-800 text-slate-800"
              : "text-slate-500 hover:text-slate-800"
          }`}
        >
          Equipos
        </button>

        <button
          type="button"
          onClick={() =>
            setActiveTab("stages")
          }
          className={`shrink-0 px-4 py-3 text-sm font-semibold transition sm:px-5 ${
            activeTab === "stages"
              ? "border-b-2 border-slate-800 text-slate-800"
              : "text-slate-500 hover:text-slate-800"
          }`}
        >
          Jornadas
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("highlightly")}
          className={`shrink-0 px-4 py-3 text-sm font-semibold transition sm:px-5 ${
            activeTab === "highlightly"
              ? "border-b-2 border-slate-800 text-slate-800"
              : "text-slate-500 hover:text-slate-800"
          }`}
        >
          Highlightly
        </button>

      </div>

      {/* ======================================================
          CARGANDO
          ====================================================== */}

      {loadError && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-red-800">{loadError}</p>}
      {activeTab === "competitions" ? (
        <HighlightlyCompetitions />
      ) : loading || overviewLoading ? (

        <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-slate-500 sm:p-8">
          Cargando progreso...
        </div>

      ) : selectedSeasonId === "" ? (

        <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-slate-500 sm:p-8">
          Selecciona una temporada para
          consultar el progreso.
        </div>

      ) : (

        <>

          {/* ==================================================
              EQUIPOS
              ================================================== */}

          {activeTab === "teams" && (

            <div className="w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">

              <div className="border-b border-slate-200 px-4 py-4 sm:px-5">

                <h2 className="text-lg font-bold text-slate-800">
                  Progreso de equipos
                </h2>

                <p className="mt-1 text-sm text-slate-500">
                  Estado de las plantillas y
                  datos básicos de cada equipo.
                </p>

              </div>

              <div className="overflow-x-auto">

                <table className="w-full text-left text-sm">

                  <thead className="bg-slate-100 text-xs uppercase text-slate-600">

                    <tr>

                      <th className="px-5 py-3">
                        Equipo
                      </th>

                      <th className="px-5 py-3 text-center">
                        Plantilla
                      </th>

                      <th className="px-5 py-3 text-center">
                        Jugadores
                      </th>

                      <th className="px-5 py-3 text-center">
                        País
                      </th>

                      <th className="px-5 py-3 text-center">
                        Estadio
                      </th>

                      <th className="px-5 py-3 text-center">
                        Ir
                      </th>

                    </tr>

                  </thead>

                  <tbody className="divide-y divide-slate-100">

                    {teamProgressWithSquads.map(
                      (item) => (

                        <tr
                          key={item.team.id}
                          className="hover:bg-slate-50"
                        >

                          <td className="px-5 py-3 font-medium text-slate-800">
                            {item.team.name}
                          </td>

                          <td className="px-5 py-3 text-center">

                            <span
                              className={
                                item.hasSquad
                                  ? "font-semibold text-green-600"
                                  : "font-semibold text-red-600"
                              }
                            >
                              {item.hasSquad
                                ? "Sí"
                                : "No"}
                            </span>

                          </td>

                          <td className="px-5 py-3 text-center text-slate-700">
                            {item.playerCount}
                          </td>

                          <td className="px-5 py-3 text-center">

                            <span
                              className={
                                item.hasCountry
                                  ? "font-semibold text-green-600"
                                  : "font-semibold text-red-600"
                              }
                            >
                              {item.hasCountry
                                ? "Sí"
                                : "No"}
                            </span>

                          </td>

                          <td className="px-5 py-3 text-center">

                            <span
                              className={
                                item.hasStadium
                                  ? "font-semibold text-green-600"
                                  : "font-semibold text-red-600"
                              }
                            >
                              {item.hasStadium
                                ? "Sí"
                                : "No"}
                            </span>

                          </td>

                          <td className="px-5 py-3 text-center">

                            {item.team.type === "Club" && <button type="button" onClick={() => setCheckingTeam(item.team)}
                              className="mr-2 rounded-lg border border-emerald-300 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50">
                              Comprobar plantilla
                            </button>}
                            <button
                              type="button"
                              onClick={() =>
                                handleEditTeam(
                                  item.team.id
                                )
                              }
                              title="Editar equipo"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
                            >
                              ↗
                            </button>

                          </td>

                        </tr>

                      )
                    )}

                    {teamProgressWithSquads.length ===
                      0 && (

                      <tr>

                        <td
                          colSpan={6}
                          className="px-5 py-8 text-center text-slate-500"
                        >
                          No hay equipos para
                          los filtros seleccionados.
                        </td>

                      </tr>

                    )}

                  </tbody>

                </table>

              </div>

            </div>

          )}

          {checkingTeam && <TeamSquadCheck key={checkingTeam.id}
            teamId={checkingTeam.id} teamName={checkingTeam.name} seasonId={selectedSeasonId}
            onClose={() => setCheckingTeam(null)} onSaved={() => { void refreshCheckedSquad(); }} />}

          {/* ==================================================
              JORNADAS
              ================================================== */}

          {activeTab === "stages" && (detailsLoading ? <p role="status" className="p-4 text-slate-600">Cargando datos de jornadas…</p> : detailsError ? <p role="alert" className="p-4 text-red-700">{detailsError}</p> : (
            <div className="w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-4 py-4 sm:px-5">
                <h2 className="text-lg font-bold text-slate-800">Progreso de jornadas</h2>
                <p className="mt-1 text-sm text-slate-500">Control de partidos y datos registrados en cada jornada.</p>
              </div>

              {selectedStageId === "" ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-100 text-xs uppercase text-slate-600">
                      <tr><th className="px-5 py-3">Jornada</th><th className="px-5 py-3 text-center">Partidos</th><th className="px-5 py-3 text-center">Equipos con participación</th><th className="px-5 py-3 text-center">Participaciones con estadísticas</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {stageProgress.map((item) => (
                        <tr key={item.stage.id} className="hover:bg-slate-50">
                          <td className="px-5 py-3 font-medium text-slate-800">{item.stage.name}</td>
                          <td className="px-5 py-3 text-center text-slate-700">{item.matchCount}</td>
                          <td className="px-5 py-3 text-center text-slate-700">{item.participationTeamCount}</td>
                          <td className="px-5 py-3 text-center text-slate-700">{item.statsCount}/{item.participationCount}</td>
                        </tr>
                      ))}
                      {stageProgress.length === 0 && <tr><td colSpan={4} className="px-5 py-8 text-center text-slate-500">No hay jornadas para los filtros seleccionados.</td></tr>}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div>
                  <div className="border-b border-slate-100 px-4 py-4 sm:px-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <h3 className="text-base font-bold text-slate-800">{availableStages.find((stage) => stage.id === selectedStageId)?.name ?? "Jornada seleccionada"}</h3>
                      <button type="button" onClick={handleCalculateRoundV90} disabled={recalculatingRound || selectedCompetitionId === ""} className="min-h-10 rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
                        {recalculatingRound ? "Calculando jornada…" : "Calcular V90 de la jornada"}
                      </button>
                    </div>
                    {selectedCompetitionId === "" && <p className="mt-2 text-sm text-amber-700">Selecciona una competición para calcular una jornada concreta.</p>}
                    {roundCalculationMessage && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{roundCalculationMessage}</p>}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-100 text-xs uppercase text-slate-600">
                        <tr>
                          <th rowSpan={2} className="px-5 py-3 align-middle">Partido</th>
                          <th colSpan={2} className="px-5 py-2 text-center">Participación</th>
                          <th colSpan={2} className="px-5 py-2 text-center">Estadísticas de Highlightly</th>
                        </tr>
                        <tr>
                          <th className="px-5 py-2 text-center">Local</th>
                          <th className="px-5 py-2 text-center">Visitante</th>
                          <th className="px-5 py-2 text-center">Local</th>
                          <th className="px-5 py-2 text-center">Visitante</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {matchProgress.map((item) => (
                          <tr key={item.match.id} className="hover:bg-slate-50">
                            <td className="px-5 py-3 font-medium text-slate-800">{item.homeTeamName} vs {item.awayTeamName}</td>
                            <td className="px-5 py-3 text-center"><span className={item.hasParticipationHome ? "font-bold text-green-600" : "font-bold text-red-600"}>{item.hasParticipationHome ? "V" : "X"}</span></td>
                            <td className="px-5 py-3 text-center"><span className={item.hasParticipationAway ? "font-bold text-green-600" : "font-bold text-red-600"}>{item.hasParticipationAway ? "V" : "X"}</span></td>
                            <td className="px-5 py-3 text-center"><span className={item.hasStatsHome ? "font-bold text-green-600" : "font-bold text-red-600"}>{item.hasStatsHome ? "V" : "X"}</span></td>
                            <td className="px-5 py-3 text-center"><span className={item.hasStatsAway ? "font-bold text-green-600" : "font-bold text-red-600"}>{item.hasStatsAway ? "V" : "X"}</span></td>
                          </tr>
                        ))}
                        {matchProgress.length === 0 && <tr><td colSpan={5} className="px-5 py-8 text-center text-slate-500">No hay partidos para la jornada y los filtros seleccionados.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ))}

          {activeTab === "highlightly" && (
            <HighlightlyProgress
              seasonId={selectedSeasonId}
              competitionId={selectedCompetitionId}
              stageId={selectedStageId}
            />
          )}

        </>

      )}

    </div>
  );
}
