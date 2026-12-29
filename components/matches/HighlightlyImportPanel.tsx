"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { refreshPlayerIncidents } from "@/lib/refresh-player-incidents";
import { getPlayers, type Player } from "@/services/player.service";
import PlayerForm from "@/components/players/PlayerForm";
import { getPositions, type Position } from "@/services/position.service";
import { getSeasons, type Season } from "@/services/season.service";
import { getCompetitions, type Competition } from "@/services/competition.service";

type PendingOccurrence = { match_id: number; date: string | null; fixture: string; status: string | null; is_starting_xi: boolean; minutes_played: number | null };
type Candidate = { id: number; name: string; score: number; countryId: number | null; birthDate: string | null; teamName?: string | null; shirtNumber?: number | null };
type PendingPlayer = {
  provider: string; external_player_key: string; source_name: string; team_id: number; team_name: string; season_id: number;
  shirt_number: number | null; position_id: number | null; is_starting_xi: boolean; provisional_player: Player | null;
  suggestions: Candidate[]; occurrences: PendingOccurrence[]; auto_match: { player_id: number; player_name: string; position_id: number } | null;
};
type PendingCompetition = {
  id: number;
  provider: string;
  external_competition_id: number;
  external_competition_name: string;
  competition_id: number | null;
  status: "pending" | "linked";
  created_at: string;
};
type ImportMode = "round" | "dates" | "season";
type QuotaState = { remaining: number | null; limit: number | null; checkedAt: string };
type ImportedMatch = { matchId: number; date: string; seasonYear?: number | null; status: string; homeScore: number | null; awayScore: number | null; home: string; away: string; competitionId: number; competition: string; stageId: number; stage: string; finalSynced: boolean; syncError: string | null; resultAttempts: number; nextAttemptAt: string | null };

const QUOTA_STORAGE_KEY = "value90-highlightly-quota";
const INCIDENTS_PER_PAGE = 10;

function madridToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function currentFootballSeasonYear() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  return month >= 7 ? year : year - 1;
}

function footballSeasonYear(value: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit" }).formatToParts(new Date(value));
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  return month >= 7 ? year : year - 1;
}

function matchDateInMadrid(value: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function incidentKey(item: PendingPlayer) { return `${item.provider}:${item.external_player_key}`; }
function IncidentPlayerForm({ item, onCancel, onSaved }: { item: PendingPlayer; onCancel: () => void; onSaved: (player?: Player) => void }) {
  const [values, setValues] = useState<Partial<Omit<Player, "id">>>(() => {
    const parts = item.source_name.trim().split(/\s+/).filter(Boolean);
    return { name: item.source_name, shortName: parts.length > 1 ? `${parts[0][0].toLocaleUpperCase("es")}. ${parts[parts.length - 1]}` : item.source_name };
  });
  useEffect(() => {
    if (item.provisional_player) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ profileKey: item.external_player_key, provider: item.provider });
    fetch(`/api/admin/sports/pending-players?${params}`, { signal: controller.signal })
      .then(async (response) => response.ok ? response.json() : null)
      .then((profile) => { if (profile && !controller.signal.aborted) setValues(profile); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [item.external_player_key, item.provider, item.provisional_player]);
  return <PlayerForm player={item.provisional_player ?? undefined} initialValues={values} onCancel={onCancel} onSaved={onSaved} />;
}
function normalize(value: string) { return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es").replace(/[^a-z0-9]/g, ""); }
function formatDate(value: string | null) {
  if (!value) return "Fecha pendiente";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function formatBirthDate(value: string | null) {
  if (!value) return "Nacimiento no registrado";
  const parts = value.slice(0, 10).split("-");
  return parts.length === 3 ? `Nacimiento: ${parts[2]}/${parts[1]}/${parts[0]}` : `Nacimiento: ${value}`;
}

export default function HighlightlyImportPanel({ onImported, mode = "import" }: { onImported?: () => void; mode?: "import" | "incidents" }) {
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<PendingPlayer[]>([]);
  const [pendingTotal, setPendingTotal] = useState(0);
  const [refreshingLinks, setRefreshingLinks] = useState(false);
  const [linkProgress, setLinkProgress] = useState("");
  const attemptedAutomatic = useRef(new Set<string>());
  const pendingRequest = useRef(0);
  const [incidentPage, setIncidentPage] = useState(1);
  const [players, setPlayers] = useState<Player[]>([]);
  const [positions, setPositions] = useState<Position[]>([]);
  const [selectedPosition, setSelectedPosition] = useState<Record<string, string>>({});
  const [search, setSearch] = useState<Record<string, string>>({});
  const [selectedCandidates, setSelectedCandidates] = useState<Record<string, Candidate>>({});
  const [savingKey, setSavingKey] = useState("");
  const [creatingFor, setCreatingFor] = useState<PendingPlayer | null>(null);
  const [competitionId, setCompetitionId] = useState("");
  const [competitions, setCompetitions] = useState<Competition[]>([]);
  const [seasonYear, setSeasonYear] = useState(currentFootballSeasonYear);
  const [seasonOptions, setSeasonOptions] = useState<Array<{ year: number; name: string }>>([]);
  const [importMode, setImportMode] = useState<ImportMode>("round");
  const [round, setRound] = useState("1");
  const [startDate, setStartDate] = useState(madridToday);
  const [endDate, setEndDate] = useState(madridToday);
  const [quota, setQuota] = useState<QuotaState | null>(null);
  const [checkingQuota, setCheckingQuota] = useState(false);
  const [quotaFeedback, setQuotaFeedback] = useState("");
  const [pastMatches, setPastMatches] = useState<ImportedMatch[]>([]);
  const [selectedPastMatch, setSelectedPastMatch] = useState("");
  const [syncingPastMatch, setSyncingPastMatch] = useState(false);
  const [syncingFilteredMatches, setSyncingFilteredMatches] = useState(false);

  const [pendingCompetitions, setPendingCompetitions] = useState<PendingCompetition[]>([]);
  const [selectedCompetitionMatches, setSelectedCompetitionMatches] = useState<Record<number, string>>({});
  const [savingCompetitionId, setSavingCompetitionId] = useState<number | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(QUOTA_STORAGE_KEY);
      if (saved) setQuota(JSON.parse(saved) as QuotaState);
    } catch {
      localStorage.removeItem(QUOTA_STORAGE_KEY);
    }
  }, []);

  const loadPending = useCallback(async (page: number, automatic = true) => {
    const requestId = ++pendingRequest.current;
    const response = await fetch(`/api/admin/sports/pending-players?page=${page}`, { cache: "no-store" });
    const payload = await response.json();
    if (requestId !== pendingRequest.current) return 0;
    if (!response.ok) throw new Error(payload.error ?? "No se pudieron cargar las incidencias.");
    let rows: PendingPlayer[] = payload.pending ?? [];
    setPending(rows);
    setPendingTotal(Number(payload.total ?? rows.length));
    if (!automatic) return 0;
    const autoLinkResults: boolean[] = [];
    // Keep requests bounded so reviewing a page does not overload the API.
    const autoMatches = rows.filter((item) => item.auto_match && !attemptedAutomatic.current.has(incidentKey(item)));
    for (let i = 0; i < autoMatches.length; i += 3) {
      if (requestId !== pendingRequest.current) return 0;
      autoLinkResults.push(...await Promise.all(autoMatches.slice(i, i + 3).map(async (item) => {
        attemptedAutomatic.current.add(incidentKey(item));
        try {
          const linked = await fetch("/api/admin/sports/pending-players", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ provider: item.provider, external_player_key: item.external_player_key, player_id: item.auto_match!.player_id, position_id: item.auto_match!.position_id, decision: "matched_existing" }),
          });
          const result = await linked.json();
          return linked.ok && result.linked === true;
        } catch { return false; }
      })));
    }
    if (requestId !== pendingRequest.current) return 0;
    let autoLinked = autoLinkResults.filter(Boolean).length;
    let autoCreated = 0;
    let autoCreatedLinked = 0;
    for (const item of rows.filter((entry) => !entry.auto_match && !entry.provisional_player && entry.suggestions.length === 0 && !attemptedAutomatic.current.has(incidentKey(entry)))) {
      if (requestId !== pendingRequest.current) return 0;
      attemptedAutomatic.current.add(incidentKey(item));
      try {
        const researched = await fetch("/api/admin/sports/pending-players", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: item.provider, external_player_key: item.external_player_key, action: "create_if_unmatched" }),
        });
        const researchedPayload = await researched.json();
        if (researched.ok && researchedPayload.linked && !researchedPayload.created) {
          autoLinked += 1;
          continue;
        }
        if (!researched.ok || !researchedPayload.created || !researchedPayload.player) continue;
        autoCreated += 1;
        if (researchedPayload.linked) {
          autoCreatedLinked += 1;
        } else if (item.position_id) {
          const linked = await fetch("/api/admin/sports/pending-players", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ provider: item.provider, external_player_key: item.external_player_key, player_id: researchedPayload.player.id, position_id: item.position_id, decision: "confirmed_new" }),
          });
          if (linked.ok) autoCreatedLinked += 1;
        }
      } catch {
        // Keep unresolved cases visible for a later retry or manual review.
      }
    }
    if (autoLinked || autoCreated) {
      const refreshed = await fetch(`/api/admin/sports/pending-players?page=${page}`, { cache: "no-store" });
      const refreshedPayload = await refreshed.json();
      if (requestId !== pendingRequest.current) return 0;
      if (!refreshed.ok) throw new Error(refreshedPayload.error ?? "No se pudieron actualizar las incidencias.");
      rows = refreshedPayload.pending ?? [];
      setPendingTotal(Number(refreshedPayload.total ?? rows.length));
      const updates = [
        autoLinked ? `${autoLinked} jugador(es) se vincularon por coincidencia segura de nombre, equipo y dorsal` : "",
        autoCreated ? `${autoCreated} jugador(es) nuevos se investigaron en Wikidata${autoCreatedLinked ? ` y ${autoCreatedLinked} quedaron vinculados` : "; revisa posición y ficha para terminar"}` : "",
      ].filter(Boolean);
      setMessage(`${updates.join(". ")}.`);
    } else {
      setPendingTotal(Number(payload.total ?? rows.length));
    }
    if (requestId === pendingRequest.current) setPending(rows);
    return autoLinked;
  }, []);

  async function refreshLinks() {
    setRefreshingLinks(true);
    setLinkProgress("Revisando coincidencias…");
    try {
      const result = await refreshPlayerIncidents(undefined, (checked, linked) =>
        setLinkProgress(`Revisadas ${checked} incidencias · ${linked} vinculadas`));
      setLinkProgress(`Revisadas ${result.checked} incidencias · ${result.linked} vinculadas${result.failed ? ` · ${result.failed} requieren revisión` : ""}.`);
      await loadPending(incidentPage, false);
    } catch (error) {
      setLinkProgress(error instanceof Error ? error.message : "No se pudieron actualizar los vínculos.");
    } finally { setRefreshingLinks(false); }
  }
  
  const loadPendingCompetitions = useCallback(async () => {
      const response = await fetch(
      "/api/admin/sports/pending-competitions",
      { cache: "no-store" }
      );

    const payload = await response.json();

    if (!response.ok) {
      throw new Error(
        payload.error ?? "No se pudieron cargar las incidencias de competiciones."
      );
    }

    setPendingCompetitions(payload.pending ?? []);
  }, []);
  

  const loadPlayers = useCallback(async () => {
    const refreshed = await getPlayers();
    setPlayers(refreshed);
  }, []);

  const loadPastMatches = useCallback(async () => {
    const response = await fetch("/api/admin/sports/sync", { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error ?? "No se pudieron cargar los partidos importados.");
    const rows: ImportedMatch[] = payload.matches ?? [];
    setPastMatches(rows);
    setSelectedPastMatch((current) => current && rows.some((match) => String(match.matchId) === current)
      ? current
      : rows[0] ? String(rows[0].matchId) : "");
  }, []);

  useEffect(() => {
    if (mode === "incidents") {
      loadPlayers().catch(() => undefined);
      getPositions().then(setPositions).catch(() => undefined);
      return;
    }
    loadPlayers().catch(() => undefined);
    loadPastMatches().catch(() => undefined);
    getPositions().then(setPositions).catch(() => undefined);
    getCompetitions().then((rows) => {
      setCompetitions(rows);
      const defaultCompetition = rows.find((row) => /laliga|primera division/.test(normalize(`${row.name} ${row.shortName}`)))
        ?? rows.find((row) => row.competitionType === "League");
      if (defaultCompetition) setCompetitionId(String(defaultCompetition.id));
    }).catch((error) => console.error("No se pudieron cargar las competiciones para importar:", error));
    getSeasons().then((seasons: Season[]) => {
      const years = new Map<number, string>();
      for (const season of seasons) {
        const year = Number(season.startDate?.slice(0, 4)) || Number(season.name.match(/20\d{2}/)?.[0]);
        if (year) years.set(year, season.name);
      }
      const currentYear = currentFootballSeasonYear();
      for (const year of [currentYear, currentYear - 1]) {
        if (!years.has(year)) years.set(year, `Temporada ${year}/${String(year + 1).slice(-2)}`);
      }
      setSeasonOptions([...years.entries()].map(([year, name]) => ({ year, name })).sort((a, b) => b.year - a.year));
    }).catch((error) => console.error("No se pudieron cargar las temporadas para importar:", error));
  }, [loadPlayers, loadPastMatches, mode]);

  useEffect(() => {
    if (mode !== "import") return;
    loadPendingCompetitions().catch((error) => {
      console.error("Error cargando incidencias de competiciones:", error);
    });
  }, [loadPendingCompetitions, mode]);

  useEffect(() => {
    if (mode !== "incidents") return;
    loadPending(incidentPage).catch((error) => setMessage(error instanceof Error ? error.message : "Error cargando incidencias."));
  }, [loadPending, incidentPage, mode]);

  async function refreshQuota() {
    setCheckingQuota(true);
    setQuotaFeedback("");
    try {
      const response = await fetch(`/api/admin/sports/quota?${quotaQuery}&seasonYear=${seasonYear}`, { cache: "no-store", headers: { "cache-control": "no-cache" } });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "No se pudo consultar el saldo.");
      if (payload.remaining == null) throw new Error("Highlightly no informó el saldo en esta respuesta.");
      const next: QuotaState = { remaining: Number(payload.remaining), limit: payload.limit == null ? null : Number(payload.limit), checkedAt: payload.checkedAt };
      setQuota(next);
      localStorage.setItem(QUOTA_STORAGE_KEY, JSON.stringify(next));
      setQuotaFeedback(`Saldo actualizado: ${next.remaining}${next.limit != null ? ` / ${next.limit}` : ""}. Esta consulta consume ${legacyCompetitionKey ? 1 : 2} llamada(s).`);
    } catch (error) {
      setQuotaFeedback(error instanceof Error ? `No se pudo actualizar el saldo: ${error.message}` : "No se pudo consultar el saldo de Highlightly.");
    } finally {
      setCheckingQuota(false);
    }
  }

  const selectedCompetition = competitions.find((item) => String(item.id) === competitionId) ?? null;
  const normalizedCompetition = normalize(selectedCompetition?.name ?? "");
  const isChampions = normalizedCompetition.includes("championsleague");
  const isPremier = normalizedCompetition.includes("premierleague");
  const isWorldCup = normalizedCompetition.includes("mundial") || normalizedCompetition.includes("worldcup");
  const isLaLiga = normalizedCompetition.includes("laliga") || normalizedCompetition.includes("primeradivision");
  const isSerieA = normalizedCompetition.includes("seriea");
  const legacyCompetitionKey = isLaLiga ? "laliga" : isSerieA ? "seriea" : isChampions ? "champions" : isPremier ? "premier" : isWorldCup ? "worldcup" : null;
  
  const importCompetitionPayload = {
  competitionId: Number(competitionId),
  competitionName: selectedCompetition?.name ?? "",};
  
    const quotaQuery = selectedCompetition && legacyCompetitionKey
    ? `competition=${legacyCompetitionKey}`
    : `competitionId=${competitionId}&competitionName=${encodeURIComponent(selectedCompetition?.name ?? "")}`;
  const totalMatches = isLaLiga || isSerieA || isPremier ? 380 : isChampions ? 144 : isWorldCup ? 104 : selectedCompetition?.competitionType === "League" ? 380 : 160;
  const matchesPerRound = isLaLiga || isSerieA || isPremier ? 10 : isChampions ? 18 : isWorldCup ? 16 : selectedCompetition?.competitionType === "League" ? 10 : 16;
  const estimatedCalls = importMode === "season"
    ? Math.ceil(totalMatches / 100) + (legacyCompetitionKey ? 0 : 1)
    : importMode === "round"
      ? legacyCompetitionKey
        ? 1 + (Math.floor(Math.max(0, totalMatches - Number(round) * matchesPerRound) / 100) > 0 ? 1 : 0)
        : Math.ceil(totalMatches / 100) + 1
      : Math.max(0, Math.floor((new Date(`${endDate}T00:00:00Z`).getTime() - new Date(`${startDate}T00:00:00Z`).getTime()) / 86_400_000) + 1) + (legacyCompetitionKey ? 0 : 1);
  const dateRangeDays = startDate && endDate && endDate >= startDate
    ? Math.floor((new Date(`${endDate}T00:00:00Z`).getTime() - new Date(`${startDate}T00:00:00Z`).getTime()) / 86_400_000) + 1
    : 0;
  const invalidDateRange = importMode === "dates" && (!dateRangeDays || dateRangeDays > 31);
  const filteredPastMatches = useMemo(() => pastMatches.filter((match) => {
    if (match.competitionId !== Number(competitionId)) return false;
    if ((match.seasonYear ?? footballSeasonYear(match.date)) !== seasonYear) return false;
    if (importMode === "round") return Number(match.stage.match(/\d+/)?.[0]) === Number(round);
    if (importMode === "season") return true;
    const matchDate = matchDateInMadrid(match.date);
    return Boolean(startDate && endDate && matchDate >= startDate && matchDate <= endDate);
  }), [pastMatches, competitionId, seasonYear, importMode, round, startDate, endDate]);
  const pendingSyncMatches = useMemo(() => filteredPastMatches.filter((match) => !match.finalSynced), [filteredPastMatches]);
  const incidentPageCount = Math.max(1, Math.ceil(pendingTotal / INCIDENTS_PER_PAGE));
  const visibleIncidents = pending;

  useEffect(() => {
    setIncidentPage((current) => Math.min(current, incidentPageCount));
  }, [incidentPageCount]);

  useEffect(() => {
    if (filteredPastMatches.some((match) => String(match.matchId) === selectedPastMatch)) return;
    setSelectedPastMatch(filteredPastMatches[0] ? String(filteredPastMatches[0].matchId) : "");
  }, [filteredPastMatches, selectedPastMatch]);

  async function importFixtures() {
    setImporting(true);
    setMessage("Consultando el calendario de Highlightly…");
    try {
      const response = await fetch("/api/admin/sports/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(importMode === "round"
          ? { ...importCompetitionPayload, mode: importMode, round: Number(round), seasonYear }
          : importMode === "dates"
            ? { ...importCompetitionPayload, mode: importMode, startDate, endDate, seasonYear }
            : { ...importCompetitionPayload, mode: importMode, seasonYear }),
      });
      
      const payload = await response.json();

        if (response.status === 409 && payload.pendingCompetition) {
          await loadPendingCompetitions();

          setMessage(
          `Competición pendiente de revisión: ${payload.externalCompetitionName}. No se han importado partidos. Resuelve la incidencia en el apartado de competiciones y vuelve a importar.`
        );

        return;
        }

        if (!response.ok) {
          throw new Error(
            payload.error ?? "No se pudo importar el calendario."
          );
        }

      if (payload.callsRemaining != null) {
        const next: QuotaState = { remaining: Number(payload.callsRemaining), limit: payload.callsLimit == null ? quota?.limit ?? null : Number(payload.callsLimit), checkedAt: new Date().toISOString() };
        setQuota(next);
        localStorage.setItem(QUOTA_STORAGE_KEY, JSON.stringify(next));
      }
      await loadPastMatches();
      onImported?.();
      
      const autoLinked = await loadPending(incidentPage);
      await loadPendingCompetitions();

      setMessage(`${payload.message} Partidos guardados o vinculados: ${payload.imported}. Pendientes por equipos no asociados: ${payload.skipped}. Jugadores asignados automáticamente: ${autoLinked}.${payload.missingTeams?.length ? ` Equipos por crear/asociar: ${payload.missingTeams.join(", ")}.` : ""}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo importar el calendario.");
    } finally {
      setImporting(false);
    }
  }

  async function syncPastMatchNow() {
    const matchId = Number(selectedPastMatch);
    if (!matchId) return;
    setSyncingPastMatch(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/sports/sync", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ matchId }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "No se pudo sincronizar el partido.");
      const result = payload.results?.[0];
      if (result?.error) throw new Error(result.error);
      if (result?.callsRemaining != null) {
        const next: QuotaState = { remaining: Number(result.callsRemaining), limit: result.callsLimit == null ? quota?.limit ?? null : Number(result.callsLimit), checkedAt: new Date().toISOString() };
        setQuota(next);
        localStorage.setItem(QUOTA_STORAGE_KEY, JSON.stringify(next));
      }
      await Promise.all([loadPastMatches(), loadPending(incidentPage)]);
      onImported?.();
      setMessage(result?.waiting
        ? "Highlightly todavía no marca el partido como finalizado. Se volverá a consultar automáticamente."
        : result
          ? `Partido sincronizado: ${result.score}. Resultado y datos disponibles de alineaciones/minutos actualizados.${result.pendingPlayers ? ` ${result.pendingPlayers} jugador(es) quedan pendientes de revisión.` : ""}`
          : "No había ningún dato nuevo que sincronizar.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo sincronizar el partido.");
    } finally {
      setSyncingPastMatch(false);
    }
  }

  async function syncFilteredMatches() {
    const candidates = filteredPastMatches.filter((match) => !match.finalSynced);
    if (!candidates.length) {
      setMessage("No hay partidos pendientes de sincronización con los filtros seleccionados.");
      return;
    }
    setSyncingFilteredMatches(true);
    setMessage("Consultando el saldo y preparando la sincronización por lotes…");
    let remaining: number | null = null;
    let processed = 0;
    let errors = 0;
    try {
      const quotaResponse = await fetch(`/api/admin/sports/quota?${quotaQuery}&seasonYear=${seasonYear}`, { cache: "no-store" });
      const quotaPayload = await quotaResponse.json();
      if (!quotaResponse.ok) throw new Error(quotaPayload.error ?? "No se pudo comprobar el saldo de Highlightly.");
      remaining = quotaPayload.remaining == null ? null : Number(quotaPayload.remaining);
      if (remaining == null) throw new Error("Highlightly no informó el saldo; por seguridad, no inicio el lote.");
      setQuota({ remaining, limit: quotaPayload.limit == null ? null : Number(quotaPayload.limit), checkedAt: quotaPayload.checkedAt });
      localStorage.setItem(QUOTA_STORAGE_KEY, JSON.stringify({ remaining, limit: quotaPayload.limit == null ? null : Number(quotaPayload.limit), checkedAt: quotaPayload.checkedAt }));
      for (const match of candidates) {
        // A match sync uses at most four endpoints (match, lineups, box score, events).
        // Keep that amount in reserve so the batch does not hit the provider's daily cap mid-match.
        if (remaining < 4) break;
        const response = await fetch("/api/admin/sports/sync", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ matchId: match.matchId }),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error ?? `No se pudo sincronizar ${match.home} - ${match.away}.`);
        const result = payload.results?.[0];
        if (result?.error) { errors += 1; break; }
        if (!result || result.waiting) { errors += result?.waiting ? 0 : 1; break; }
        processed += 1;
        if (result.callsRemaining != null) {
          remaining = Number(result.callsRemaining);
          const next = { remaining, limit: result.callsLimit == null ? quotaPayload.limit ?? null : Number(result.callsLimit), checkedAt: new Date().toISOString() };
          setQuota(next);
          localStorage.setItem(QUOTA_STORAGE_KEY, JSON.stringify(next));
        } else break;
        setMessage(`Sincronizando partidos visibles: ${processed}/${candidates.length}. Saldo restante: ${remaining}.`);
      }
      await Promise.all([loadPastMatches(), loadPending(incidentPage)]);
      onImported?.();
      const left = Math.max(0, candidates.length - processed);
      setMessage(`Lote terminado: ${processed} partido(s) sincronizado(s), ${errors} con incidencia y ${left} pendiente(s) dentro de estos filtros. Saldo estimado: ${remaining ?? "no informado"}.${left ? " Continúa cuando se restablezca o actualice la cuota." : ""}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo sincronizar el lote.");
    } finally {
      setSyncingFilteredMatches(false);
    }
  }

  async function linkPlayer(item: PendingPlayer, playerId: number, decision: "matched_existing" | "confirmed_new" | "updated_existing") {
    const key = incidentKey(item);
    const positionId = item.position_id ?? Number(selectedPosition[key]);
    if (!positionId) {
      setMessage(`Selecciona la posición de ${item.source_name} antes de confirmar.`);
      return;
    }
    setSavingKey(key);
    setMessage("");
    try {
      const response = await fetch("/api/admin/sports/pending-players", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: item.provider, external_player_key: item.external_player_key, player_id: playerId, position_id: positionId, decision, target_team_id: decision === "updated_existing" ? item.team_id : undefined, target_season_id: decision === "updated_existing" ? item.season_id : undefined }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "No se pudo resolver la incidencia.");
      await Promise.all([loadPending(incidentPage), loadPlayers()]);
      onImported?.();
      setMessage(decision === "updated_existing"
        ? `${item.source_name} vinculado y ficha actualizada: ${item.team_name} · dorsal ${item.shirt_number ?? "sin dorsal"}. Se actualizaron sus participaciones y esta coincidencia se reutilizará en futuras importaciones.`
        : `${item.source_name} vinculado: ${payload.linkedParticipations ?? 0} participación(es), ${payload.rosterTeams ?? 0} plantilla(s). Esta coincidencia se reutilizará en futuras importaciones.${payload.deactivatedProvisionalPlayers ? ` Se archivó ${payload.deactivatedProvisionalPlayers} ficha provisional sin otras referencias.` : ""}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo resolver la incidencia.");
    } finally {
      setSavingKey("");
    }
  }

  async function confirmNewPlayer(item: PendingPlayer, player?: Player) {
    if (!player) {
      setMessage("No se pudo recuperar la ficha guardada; vuelve a intentarlo.");
      return;
    }
    setPlayers((current) => [...current.filter((entry) => entry.id !== player.id), player]);
    setCreatingFor(null);
    await linkPlayer(item, player.id, "confirmed_new");
  }

async function resolveCompetition(item: PendingCompetition) {
  const selectedId = selectedCompetitionMatches[item.external_competition_id];

  if (!selectedId) {
    setMessage("Selecciona primero la competición correspondiente de Value90.");
    return;
  }

  setSavingCompetitionId(item.external_competition_id);
  setMessage("");

  try {
    const response = await fetch(
      "/api/admin/sports/pending-competitions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          externalCompetitionId: item.external_competition_id,
          competitionId: Number(selectedId),
        }),
      }
    );

    const payload = await response.json();

    if (!response.ok) {
      throw new Error(
        payload.error ?? "No se pudo vincular la competición."
      );
    }

    await loadPendingCompetitions();

    setSelectedCompetitionMatches((current) => {
      const next = { ...current };
      delete next[item.external_competition_id];
      return next;
    });

    setMessage(
      `Competición vinculada correctamente: ${item.external_competition_name} → ${payload.competitionName}. Ya puedes volver a importar sus partidos.`
    );
  } catch (error) {
    setMessage(
      error instanceof Error
        ? error.message
        : "Error al vincular la competición."
    );
  } finally {
    setSavingCompetitionId(null);
  }
}

  return <section className="mb-6 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    {mode === "incidents" && <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-slate-900">Incidencias de jugadores</h1>
        <button type="button" onClick={() => void refreshLinks()} disabled={refreshingLinks}
          className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {refreshingLinks ? "Actualizando vínculos…" : "Actualizar vínculos"}
        </button>
      </div>
      <p className="mt-2 text-sm text-slate-600">Revisa las incidencias pendientes y vincula las coincidencias seguras con las fichas existentes.</p>
      {linkProgress && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{linkProgress}</p>}
      {message && <p role="status" className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{message}</p>}
    </>}
    {mode === "import" && <>
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h2 className="font-semibold text-slate-900">Importar calendario</h2>
        <p className="mt-1 text-sm text-slate-600">Elige la competición y carga una jornada o un periodo de fechas.</p>
      </div>
      <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
        <button type="button" onClick={refreshQuota} disabled={checkingQuota || importing} className="min-h-11 w-full rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-60 sm:w-auto">{checkingQuota ? "Consultando saldo…" : "Actualizar saldo"}</button>
        <button type="button" onClick={importFixtures} disabled={importing || invalidDateRange || !selectedCompetition} className="min-h-11 w-full rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 sm:w-auto">{importing ? "Importando…" : "Importar partidos"}</button>
      </div>
    </div>
    {importing && <p role="status" aria-live="polite" className="mt-3 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">Consultando la jornada en Highlightly y preparando los partidos…</p>}

    <div className="mt-4 grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-2 sm:p-4">
      <label className="block min-w-0">
        <span className="mb-1 block text-sm font-medium text-slate-700">Temporada</span>
        <select value={seasonYear} onChange={(event) => setSeasonYear(Number(event.target.value))} className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm">
          {seasonOptions.map((season) => <option key={season.year} value={season.year}>{season.name}</option>)}
        </select>
      </label>
      <label className="block min-w-0">
        <span className="mb-1 block text-sm font-medium text-slate-700">Competición</span>
        <select value={competitionId} onChange={(event) => { const nextId = event.target.value; setCompetitionId(nextId); setRound("1"); const nextCompetition = competitions.find((item) => String(item.id) === nextId); if (normalize(nextCompetition?.name ?? "").includes("mundial")) setImportMode("season"); }} disabled={!competitions.length} className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm">
          {!competitions.length && <option value="">Cargando competiciones…</option>}
          {competitions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <label className="block min-w-0">
        <span className="mb-1 block text-sm font-medium text-slate-700">Qué quieres importar</span>
        <select value={importMode} onChange={(event) => setImportMode(event.target.value as ImportMode)} className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm">
          <option value="round">Una jornada / fase</option>
          <option value="dates">Periodo de fechas</option>
          <option value="season">Temporada completa</option>
        </select>
      </label>
      {importMode === "round" ? <label className="block min-w-0 sm:col-span-2">
        <span className="mb-1 block text-sm font-medium text-slate-700">Jornada</span>
        <select value={round} onChange={(event) => setRound(event.target.value)} className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm sm:max-w-sm">
          {Array.from({ length: isLaLiga || isSerieA || isPremier ? 38 : isChampions ? 8 : isWorldCup ? 3 : selectedCompetition?.competitionType === "League" ? 38 : 50 }, (_, index) => index + 1).map((value) => <option key={value} value={value}>{isChampions ? `League stage · Jornada ${value}` : `Jornada ${value}`}</option>)}
        </select>
      </label> : importMode === "dates" ? <>
        <label className="block min-w-0">
          <span className="mb-1 block text-sm font-medium text-slate-700">Desde</span>
          <input type="date" value={startDate} max={endDate || undefined} onChange={(event) => setStartDate(event.target.value)} className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm" />
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block text-sm font-medium text-slate-700">Hasta</span>
          <input type="date" value={endDate} min={startDate || undefined} onChange={(event) => setEndDate(event.target.value)} className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm" />
        </label>
        {invalidDateRange && <p className="text-sm text-red-700 sm:col-span-2">El intervalo debe ser válido y no superar 31 días.</p>}
      </> : <p className="rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-600 sm:col-span-2">Se consultará todo el calendario de la competición para esa temporada y se asociarán los partidos existentes; los que falten se crearán.</p>}
      <div className="flex flex-col justify-center gap-1 text-sm text-slate-600 sm:col-span-2 sm:flex-row sm:items-center sm:justify-between">
        <p>{importMode === "round" ? "Estimación aproximada" : "Estimación"}: <strong className="text-slate-900">{estimatedCalls} llamada(s)</strong> a Highlightly para consultar estos partidos.</p>
        <p>Saldo de la cuenta: <strong className="text-slate-900">{quota?.remaining ?? "Sin consultar"}{quota?.limit != null ? ` / ${quota.limit}` : ""}</strong>{quota?.checkedAt ? ` · última lectura ${new Date(quota.checkedAt).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })}` : ""}</p>
      </div>
      <p className="text-xs text-slate-500 sm:col-span-2">Para una jornada se consultan las páginas necesarias del calendario; por fechas se realiza una llamada por día y una temporada completa usa las páginas del calendario. La Copa Mundial usa la temporada del proveedor 2026 asociada a Value90 2025/26. Actualizar el saldo también consume 1 llamada.</p>
    </div>
    {quotaFeedback && <p role="status" className={`mt-2 rounded-lg p-3 text-sm ${quotaFeedback.startsWith("No se pudo") ? "border border-amber-300 bg-amber-50 text-amber-950" : "border border-emerald-200 bg-emerald-50 text-emerald-900"}`}>{quotaFeedback}</p>}
    <div className="mt-4 grid gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end sm:p-4">
      <label className="block min-w-0">
        <span className="mb-1 block text-sm font-semibold text-amber-950">Sincronizar ahora un partido ya importado</span>
        <select value={selectedPastMatch} onChange={(event) => setSelectedPastMatch(event.target.value)} disabled={!filteredPastMatches.length || syncingPastMatch || syncingFilteredMatches} className="min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 text-sm">
          {!filteredPastMatches.length && <option value="">No hay partidos importados para los filtros seleccionados</option>}
          {filteredPastMatches.map((match) => <option key={match.matchId} value={match.matchId}>{new Date(match.date).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {match.home} {match.homeScore ?? 0}-{match.awayScore ?? 0} {match.away}{match.syncError ? " · requiere revisión" : match.finalSynced ? " · volver a consultar" : " · pendiente"}</option>)}
        </select>
        {filteredPastMatches.find((match) => String(match.matchId) === selectedPastMatch)?.syncError && <p role="status" className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          La última sincronización automática de este partido tuvo un problema ({filteredPastMatches.find((match) => String(match.matchId) === selectedPastMatch)?.resultAttempts ?? 0} intentos). Puedes volver a solicitarla con el botón. Detalle: {filteredPastMatches.find((match) => String(match.matchId) === selectedPastMatch)?.syncError}
        </p>}
        <span className="mt-1 block text-xs text-amber-900">Este control vuelve a consultar un partido ya importado y actualiza resultado, alineaciones y minutos. Cada llamada utilizada se descuenta del saldo diario.</span>
      </label>
      <div className="flex flex-col gap-2 sm:w-auto">
        <button type="button" onClick={syncPastMatchNow} disabled={!selectedPastMatch || syncingPastMatch || syncingFilteredMatches} className="min-h-11 w-full rounded-lg bg-amber-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 sm:w-auto">{syncingPastMatch ? "Consultando Highlightly…" : "Sincronizar ahora"}</button>
        <button type="button" onClick={syncFilteredMatches} disabled={syncingPastMatch || syncingFilteredMatches || pendingSyncMatches.length === 0} className="min-h-11 w-full rounded-lg border border-amber-700 px-4 py-2 text-sm font-semibold text-amber-950 disabled:opacity-60 sm:w-auto">{syncingFilteredMatches ? "Sincronizando lote…" : `Sincronizar pendientes visibles (${pendingSyncMatches.length})`}</button>
      </div>
      <p className="text-xs text-amber-950 sm:col-span-2">
        {pendingSyncMatches.length > 0
          ? `Hay ${pendingSyncMatches.length} partido(s) ya importado(s) y disputado(s) pendiente(s). Esta acción los sincroniza, pero no importa el calendario.`
          : filteredPastMatches.length > 0
            ? `No hay sincronizaciones pendientes: los ${filteredPastMatches.length} partido(s) disputado(s) importado(s) para estos filtros ya tienen sincronización final. Usa «Sincronizar ahora» para volver a consultar uno.`
            : "No hay partidos disputados importados para estos filtros. Primero usa «Importar partidos» arriba para cargar el calendario; los partidos futuros podrán sincronizarse cuando se hayan disputado."}
      </p>
    </div>
    {message && <p role="status" className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{message}</p>}

    
{pendingCompetitions.length > 0 && (
  <div className="mt-5 border-t border-slate-200 pt-4">
    <h3 className="font-semibold text-orange-900">
      Incidencias de competiciones ({pendingCompetitions.length})
    </h3>

    <p className="mt-1 text-sm text-slate-600">
      Estas competiciones de Highlightly necesitan asociarse
      manualmente con una competición de Value90.
    </p>

    <ul className="mt-3 space-y-3">
      {pendingCompetitions.map((item) => (
        <li
          key={item.id}
          className="rounded-xl border border-orange-200 bg-orange-50 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-slate-900">
                {item.external_competition_name}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Highlightly · ID {item.external_competition_id}
              </p>
            </div>

            <span className="rounded-full bg-orange-100 px-3 py-1 text-xs font-semibold text-orange-900">
              Pendiente de vincular
            </span>
          </div>

          <label className="mt-3 block">
            <span className="mb-1 block text-sm font-medium text-slate-700">
              Selecciona la competición de Value90
            </span>

            <select
              value={
                selectedCompetitionMatches[item.external_competition_id] ?? ""
              }
              onChange={(event) =>
                setSelectedCompetitionMatches((current) => ({
                  ...current,
                  [item.external_competition_id]: event.target.value,
                }))
              }
              className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
            >
              <option value="">
                Selecciona una competición
              </option>

              {competitions.map((competition) => (
                <option
                  key={competition.id}
                  value={competition.id}
                >
                  {competition.name}
                  {!competition.active ? " (Inactiva)" : ""}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={() => resolveCompetition(item)}
            disabled={
              !selectedCompetitionMatches[item.external_competition_id] ||
              savingCompetitionId === item.external_competition_id
            }
            className="mt-3 min-h-11 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {savingCompetitionId === item.external_competition_id
              ? "Guardando vínculo…"
              : "Confirmar competición"}
          </button>
        </li>
      ))}
    </ul>
  </div>
)}


    </>}
    {mode === "incidents" && <>{pendingTotal > 0 && <div className="mt-5 border-t border-slate-200 pt-4">
      <h3 className="font-semibold text-amber-900">Incidencias de jugadores ({pendingTotal})</h3>
      <p className="mt-1 text-sm text-slate-600">No se crean jugadores automáticamente. Revisa las coincidencias propuestas; al resolver una incidencia, esa referencia se recordará para próximas importaciones.</p>
      <p className="mt-2 text-xs text-slate-500">Mostrando {Math.min((incidentPage - 1) * INCIDENTS_PER_PAGE + 1, pendingTotal)}–{Math.min((incidentPage - 1) * INCIDENTS_PER_PAGE + pending.length, pendingTotal)} de {pendingTotal} incidencias.</p>
      <ul className="mt-3 space-y-4">{visibleIncidents.map((item) => {
        const key = incidentKey(item);
        const isSaving = savingKey === key;
        const isEditing = creatingFor != null && incidentKey(creatingFor) === key;
        const query = normalize(search[key] ?? "");
        const searchedPlayers = query ? players.filter((player) => player.id !== item.provisional_player?.id && normalize(player.name).includes(query)).slice(0, 8) : [];
        return <li key={key} className="rounded-xl border border-amber-200 bg-amber-50 p-3 sm:p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0"><p className="font-semibold text-slate-900">{item.source_name}{item.shirt_number ? ` · #${item.shirt_number}` : ""}</p><p className="mt-1 text-sm text-slate-600">{item.team_name} · {item.occurrences.length} partido(s)</p></div>
            {item.provisional_player && <span className="rounded-full bg-orange-100 px-3 py-1 text-xs font-semibold text-orange-900">Ficha provisional por revisar</span>}
          </div>
          <ul className="mt-3 space-y-1 text-xs text-slate-600">{item.occurrences.map((occurrence) => <li key={occurrence.match_id}>{formatDate(occurrence.date)} · {occurrence.fixture} · {occurrence.is_starting_xi ? "Titular" : occurrence.minutes_played != null && occurrence.minutes_played > 0 ? `${occurrence.minutes_played} min` : "Suplente"}</li>)}</ul>
          {!item.position_id && <label className="mt-3 block max-w-sm"><span className="mb-1 block text-xs font-semibold text-slate-700">Posición necesaria</span><select aria-label={`Posición de ${item.source_name}`} className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" value={selectedPosition[key] ?? ""} onChange={(event) => setSelectedPosition((current) => ({ ...current, [key]: event.target.value }))}><option value="">Selecciona posición</option>{positions.map((position) => <option key={position.id} value={position.id}>{position.name}</option>)}</select></label>}

          <div className="mt-4 rounded-lg border border-white/80 bg-white p-3">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Posibles coincidencias de nombre · orientativas</p>
            {item.suggestions.length ? <div className="mt-2 flex flex-wrap gap-2">{item.suggestions.map((candidate) => <button key={candidate.id} type="button" onClick={() => setSelectedCandidates((current) => ({ ...current, [key]: candidate }))} disabled={isSaving} aria-pressed={selectedCandidates[key]?.id === candidate.id} className={`min-h-14 rounded-lg border px-3 py-2 text-left text-sm font-medium disabled:opacity-50 ${selectedCandidates[key]?.id === candidate.id ? "border-emerald-600 bg-emerald-100 text-emerald-950 ring-2 ring-emerald-200" : "border-emerald-200 bg-emerald-50 text-emerald-950"}`}><span className="flex items-center justify-between gap-3"><span>{candidate.name}</span><span className="shrink-0 text-xs text-emerald-800">{candidate.score}%</span></span><span className="mt-1 block text-xs font-normal text-slate-600">{formatBirthDate(candidate.birthDate)}</span></button>)}</div> : <p className="mt-2 text-sm text-slate-500">No hay coincidencias claras; busca manualmente o confirma una ficha nueva.</p>}
            <label className="mt-3 block"><span className="mb-1 block text-xs font-semibold text-slate-600">Buscar en las fichas existentes</span><input value={search[key] ?? ""} onChange={(event) => setSearch((current) => ({ ...current, [key]: event.target.value }))} placeholder="Escribe el nombre del jugador" className="min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100" /></label>
            {searchedPlayers.length > 0 && <div className="mt-2 grid gap-2 sm:grid-cols-2">{searchedPlayers.map((player) => <button key={player.id} type="button" onClick={() => setSelectedCandidates((current) => ({ ...current, [key]: item.suggestions.find((candidate) => candidate.id === player.id) ?? { id: player.id, name: player.name, score: 0, countryId: player.countryId, birthDate: player.birthDate } }))} disabled={isSaving} aria-pressed={selectedCandidates[key]?.id === player.id} className={`min-h-14 rounded-lg border px-3 py-2 text-left text-sm font-medium disabled:opacity-50 ${selectedCandidates[key]?.id === player.id ? "border-emerald-600 bg-emerald-100" : "border-slate-200 hover:border-emerald-400"}`}><span className="block">{player.name}</span><span className="mt-1 block text-xs font-normal text-slate-600">{formatBirthDate(player.birthDate)}</span></button>)}</div>}
            {selectedCandidates[key] && <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950"><p className="font-semibold">Ficha seleccionada: {selectedCandidates[key].name}</p><p className="mt-1">En Value90: {selectedCandidates[key].teamName ?? "sin plantilla asociada para esta temporada"}{selectedCandidates[key].shirtNumber != null ? ` · dorsal ${selectedCandidates[key].shirtNumber}` : " · sin dorsal registrado"}</p><p>En la incidencia: {item.team_name}{item.shirt_number != null ? ` · dorsal ${item.shirt_number}` : " · dorsal no identificado"}</p><p className="mt-1 text-xs">La ficha del jugador ya existe en Value90. Al vincularla, se conservará su nombre y se guardarán el equipo, dorsal, participación y futuras asociaciones reconocidas.</p></div>}
          </div>

          <div className="mt-3 flex flex-wrap gap-2"><button type="button" onClick={() => setCreatingFor(isEditing ? null : item)} disabled={isSaving} className="min-h-11 rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-semibold text-amber-950 disabled:opacity-50">{isEditing ? "Cerrar ficha" : item.provisional_player ? "Revisar ficha y confirmar como nuevo" : "Revisar ficha y guardar como nuevo"}</button>{selectedCandidates[key] && <button type="button" onClick={() => linkPlayer(item, selectedCandidates[key].id, "updated_existing")} disabled={isSaving || (!item.position_id && !selectedPosition[key])} className="min-h-11 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Vincular ficha y guardar plantilla</button>}{isSaving && <span className="self-center text-sm text-slate-600">Guardando vínculo…</span>}</div>
          {isEditing && <div className="mt-3 rounded-lg border border-amber-200 bg-white p-3"><p className="mb-3 text-sm text-slate-600">Completa o corrige los datos de la ficha. Al guardar, el jugador se asociará a esta plantilla y a las participaciones que correspondan.</p><IncidentPlayerForm key={key} item={item} onCancel={() => setCreatingFor(null)} onSaved={(savedPlayer) => confirmNewPlayer(item, savedPlayer)} /></div>}
        </li>;
      })}</ul>
      {incidentPageCount > 1 && <nav aria-label="Paginación de incidencias de jugadores" className="mt-4 flex items-center justify-center gap-3">
        <button type="button" disabled={incidentPage <= 1} onClick={() => setIncidentPage((current) => Math.max(1, current - 1))} className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold disabled:opacity-40">Anterior</button>
        <span aria-live="polite" className="text-sm text-slate-600">Página {incidentPage} de {incidentPageCount}</span>
        <button type="button" disabled={incidentPage >= incidentPageCount} onClick={() => setIncidentPage((current) => Math.min(incidentPageCount, current + 1))} className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold disabled:opacity-40">Siguiente</button>
      </nav>}
    </div>}
    {!pendingTotal && !pending.length && <p className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">No hay incidencias de jugadores pendientes.</p>}</>}
  </section>;
}
