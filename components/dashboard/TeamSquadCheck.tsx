"use client";

import { useEffect, useRef, useState } from "react";
import { getPositions } from "@/services/position.service";
import { getCountries } from "@/services/country.service";
import PlayerForm from "@/components/players/PlayerForm";
import type { Player } from "@/types/player";
import { refreshPlayerIncidents } from "@/lib/refresh-player-incidents";

type Position = Awaited<ReturnType<typeof getPositions>>[number];
type Candidate = { id: number; name: string; short_name: string | null; birth_date: string | null; country_id: number | null; active: boolean };
type TeamOption = { id: number; name: string; country: string | null };
type Provider = "highlightly" | "api-football";
type Member = {
  id: number; name: string; number: number | null; position: string | null;
  linked: Candidate | null; conflicted: boolean; already: boolean; candidates: Candidate[];
};
type Choice = { playerId: string; positionId: string; countryId: string; move: boolean; saved?: boolean; localId?: number; error?: string; nationality?: string; countryEdited?: boolean };
const endpoint = "/api/admin/sports/team-squad";
const positionNames: Record<string, string> = {
  Goalkeeper: "portero", Defender: "defensa central", Midfielder: "mediocentro", Attacker: "delantero centro", Forward: "delantero centro",
};
async function request(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error ?? "No se pudo completar la operación."), { code: data.code });
  return data;
}

export default function TeamSquadCheck({ teamId, teamName, seasonId, onClose, onSaved }: {
  teamId: number; teamName: string; seasonId: number; onClose: () => void; onSaved: () => void;
}) {
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [provider, setProvider] = useState<Provider>("api-football");
  const [sourceMessage, setSourceMessage] = useState("");
  const generation = useRef(0);
  const [externalId, setExternalId] = useState<number | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const [countries, setCountries] = useState<Awaited<ReturnType<typeof getCountries>>>([]);
  const [assigned, setAssigned] = useState<Candidate[]>([]);
  const [editingPlayer, setEditingPlayer] = useState<Player | null>(null);
  const editRef = useRef<HTMLDivElement>(null);
  const [countryLoading, setCountryLoading] = useState(false);
  const [countryFailures, setCountryFailures] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState("");
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [query, setQuery] = useState(teamName);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<number | null>(null);
  const [batch, setBatch] = useState(false);
  const [clubs, setClubs] = useState<Record<number, string[]>>({});
  const [error, setError] = useState("");
  const [searchId, setSearchId] = useState<number | null>(null);
  const [playerQuery, setPlayerQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Candidate[]>([]);
  const base = `teamId=${teamId}&seasonId=${seasonId}&provider=${provider}`;

  async function load(name?: string, selected?: number, source: Provider = provider) {
    const token = ++generation.current;
    setBusy(true); setError("");
    try {
      const sourceBase = `teamId=${teamId}&seasonId=${seasonId}&provider=${source}`;
      const data = await request(`${endpoint}?${sourceBase}${selected ? `&externalId=${selected}` : ""}${name ? `&name=${encodeURIComponent(name)}` : ""}`);
      if (token !== generation.current) return;
      if (data.needsTeam) { setTeams(data.teams); return; }
      const [available, countryList] = await Promise.all([getPositions(), getCountries()]);
      setPositions(available); setCountries(countryList);
      setExternalId(data.externalId); setMembers(data.players); setClubs(data.clubsByPlayer ?? {});
      setAssigned(data.assigned ?? []);
      setChoices(Object.fromEntries((data.players as Member[]).map((p) => {
        const name = positionNames[p.position ?? ""];
        const pos = available.find((x) => x.name.toLowerCase() === name);
        return [p.id, { playerId: p.linked ? String(p.linked.id) : "", positionId: pos ? String(pos.id) : "",
          countryId: p.linked?.country_id ? String(p.linked.country_id) : "", move: false }];
      })));
      void preloadCountries(data.players, data.externalId, source, token);
    } catch (e) {
      if (token !== generation.current) return;
      const code = (e as { code?: string }).code;
      if (source === "api-football" && (code === "NO_SQUAD" || code === "PROVIDER_UNAVAILABLE")) {
        switchProvider("highlightly", `${e instanceof Error ? e.message : "API-Football no está disponible."} Se consultarán los partidos recientes de Highlightly.`);
        return;
      }
      setError(e instanceof Error ? e.message : "Error consultando la plantilla.");
    } finally { if (token === generation.current) setBusy(false); }
  }
  function switchProvider(source: Provider, message = "") {
    ++generation.current;
    setProvider(source); setSourceMessage(message); setTeams([]); setMembers(null); setExternalId(null);
    setAssigned([]); setChoices({}); setCountryLoading(false); setCountryFailures(0); setError("");
    setQuery(teamName); setSearchId(null); setSearchResults([]); setSyncMessage("");
    void load(undefined, undefined, source);
  }
  useEffect(() => { void load(); /* Load once for the selected club. */ }, [teamId, seasonId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const handle = (event: KeyboardEvent) => { if (event.key === "Escape" && saving == null && !batch && !syncing) onClose(); };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [onClose, saving, batch, syncing]);
  function change(id: number, patch: Partial<Choice>) {
    setChoices((old) => ({ ...old, [id]: { ...old[id], ...patch } }));
  }
  async function preloadCountries(list: Member[], clubId: number, source = provider, token = generation.current) {
    const needed = list.filter((p) => !p.already && !p.linked?.country_id).map((p) => p.id);
    if (!needed.length) return;
    setCountryLoading(true); setCountryFailures(0);
    let failed = 0;
    try {
      for (let i = 0; i < needed.length; i += 4) {
        if (token !== generation.current) return;
        try {
          const result = await request(`${endpoint}?teamId=${teamId}&seasonId=${seasonId}&provider=${source}&externalId=${clubId}&nationalities=1&ids=${needed.slice(i, i + 4).join(",")}`);
          if (token !== generation.current) return;
          failed += Number(result.failed ?? 0);
          const values = new Map<number, { countryId: number | null; nationality: string | null }>(
            (result.nationalities ?? []).map((n: { playerId: number; countryId: number | null; nationality: string | null }) => [n.playerId, n]),
          );
          setChoices((old) => Object.fromEntries(Object.entries(old).map(([key, choice]) => {
            const value = values.get(Number(key));
            return [key, value && !choice.countryEdited ? { ...choice, nationality: value.nationality ?? undefined,
              countryId: value.countryId ? String(value.countryId) : choice.countryId } : choice];
          })));
        } catch { failed += Math.min(4, needed.length - i); }
      }
    } finally { if (token === generation.current) { setCountryFailures(failed); setCountryLoading(false); } }
  }
  async function syncIncidents() {
    setSyncing(true); setSyncMessage("Revisando incidencias del club…");
    try {
      const result = await refreshPlayerIncidents({ teamId, seasonId });
      setSyncMessage(`Incidencias revisadas: ${result.checked} · vinculadas: ${result.linked}${result.failed ? ` · pendientes de revisión: ${result.failed}` : ""}.`);
    } catch (e) { setSyncMessage(e instanceof Error ? e.message : "Actualiza los vínculos desde Incidencias de jugadores."); }
    finally { setSyncing(false); }
  }
  function countryField(p: Member, c: Choice, done: boolean | undefined) {
    return <div>
      <label className="block text-xs font-semibold text-slate-600">Nacionalidad
        <select value={c.countryId} disabled={batch || syncing}
          onChange={(e) => change(p.id, { countryId: e.target.value, countryEdited: true })}
          className="mt-1 w-full rounded-lg border bg-white p-2 text-sm">
          <option value="">Selecciona nacionalidad</option>
          {countries.map((country) => <option key={country.id} value={country.id}>{country.name}</option>)}
        </select>
      </label>
      {c.nationality && !c.countryId && <p className="mt-1 text-xs text-slate-500">Proveedor · {c.nationality}</p>}
      {done && <button type="button" disabled={!c.countryId || saving != null || batch || syncing}
        onClick={() => void saveNationality(p)} className="mt-2 rounded-lg border border-emerald-300 px-3 py-1 text-sm text-emerald-800 disabled:opacity-50">
        Guardar nacionalidad
      </button>}
      {done && c.error && <p role="alert" className="mt-1 text-sm text-red-700">{c.error}</p>}
    </div>;
  }
  async function editPlayer(id: number) {
    setError("");
    try {
      const { player } = await request(`${endpoint}?${base}&localPlayerId=${id}`);
      setEditingPlayer({ id: player.id, name: player.name, shortName: player.short_name ?? "",
        countryId: player.country_id, birthDate: player.birth_date, active: player.active });
      window.setTimeout(() => editRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo abrir la ficha."); }
  }
  function playerEdited(player?: Player) {
    if (player) {
      const candidate: Candidate = { id: player.id, name: player.name, short_name: player.shortName,
        country_id: player.countryId, birth_date: player.birthDate, active: player.active };
      setAssigned((old) => old.some((p) => p.id === player.id)
        ? old.map((p) => p.id === player.id ? candidate : p) : [...old, candidate]);
      setMembers((old) => old?.map((p) => p.linked?.id === player.id ? { ...p, linked: candidate } : p) ?? null);
      setChoices((old) => Object.fromEntries(Object.entries(old).map(([key, c]) => [
        key, c.localId === player.id || members?.find((p) => p.id === Number(key))?.linked?.id === player.id
          ? { ...c, countryId: player.countryId ? String(player.countryId) : "", countryEdited: true } : c,
      ])));
    }
    setEditingPlayer(null);
  }
  async function saveNationality(p: Member) {
    setSaving(p.id); change(p.id, { error: "" });
    try {
      await request(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        action: "nationality", provider, teamId, seasonId, externalId, playerExternalId: p.id,
        playerId: choices[p.id].localId ?? p.linked?.id, countryId: choices[p.id].countryId,
      }) });
      change(p.id, { nationality: "Nacionalidad guardada" });
    } catch (e) { change(p.id, { error: e instanceof Error ? e.message : "No se pudo guardar." }); }
    finally { setSaving(null); }
  }
  async function save(p: Member, refresh = true) {
    const choice = choices[p.id];
    if (!choice || !externalId) return;
    setSaving(p.id); change(p.id, { error: "" });
    try {
      const result = await request(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        provider, teamId, seasonId, externalId, playerExternalId: p.id, positionId: choice.positionId,
        playerId: choice.playerId === "new" ? null : choice.playerId,
        create: choice.playerId === "new", moveFromOtherClubs: choice.move, countryId: choice.countryId || null,
      }) });
      change(p.id, { saved: true, localId: Number(result.playerId) }); if (refresh) { onSaved(); await syncIncidents(); }
    } catch (e) { change(p.id, { error: e instanceof Error ? e.message : "Error guardando." }); }
    finally { setSaving(null); }
  }
  async function saveSelected() {
    if (!members) return;
    setBatch(true);
    try {
      for (const p of members) {
        const c = choices[p.id];
        if (!p.already && !p.conflicted && !c?.saved && c?.playerId && c.positionId) await save(p, false);
      }
    } finally { onSaved(); await syncIncidents(); setBatch(false); }
  }
  async function search() {
    setError(""); setSearchResults([]);
    if (playerQuery.trim().length < 3) { setError("Escribe al menos tres caracteres."); return; }
    setBusy(true);
    try {
      const data = await request(`${endpoint}?${base}&search=${encodeURIComponent(playerQuery.trim())}`);
      setSearchResults(data.players);
    } catch (e) { setError(e instanceof Error ? e.message : "Error buscando jugadores."); }
    finally { setBusy(false); }
  }
  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/50 p-3" role="dialog" aria-modal="true" aria-label="Comprobar plantilla">
    <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-4 shadow-xl sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div><h2 className="text-xl font-bold text-slate-900">Comprobar plantilla · {teamName}</h2>
          <p className="mt-1 text-sm text-slate-600">{provider === "highlightly"
            ? "Jugadores de partidos recientes de Highlightly, incluidos suplentes. La lista puede ser parcial."
            : "Plantilla actual de API-Football. Revisa cada vínculo antes de guardarlo."}</p></div>
        <button type="button" onClick={onClose} disabled={saving != null || batch || syncing} className="rounded-lg border px-3 py-1 text-lg" aria-label="Cerrar">×</button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold text-slate-600">Fuente</span>
        {(["api-football", "highlightly"] as const).map((source) => <button key={source} type="button"
          disabled={source === provider || saving != null || batch || syncing}
          onClick={() => switchProvider(source)} className={source === provider
            ? "rounded-lg bg-emerald-100 px-3 py-1 font-semibold text-emerald-900"
            : "rounded-lg border px-3 py-1 text-slate-700"}>
          {source === "highlightly" ? "Highlightly" : "API-Football"}</button>)}
      </div>
      {sourceMessage && <p role="status" className="mt-2 text-sm text-amber-800">{sourceMessage}</p>}
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {syncMessage && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{syncMessage}</p>}
      {editingPlayer && <div ref={editRef} className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
        <h3 className="mb-3 font-semibold">Gestionar ficha · {editingPlayer.name}</h3>
        <PlayerForm key={editingPlayer.id} player={editingPlayer} onCancel={() => setEditingPlayer(null)} onSaved={playerEdited} />
      </div>}
      {countryLoading && <p role="status" className="mt-2 text-sm text-slate-600">Cargando nacionalidades del proveedor…</p>}
      {countryFailures > 0 && <p role="status" className="mt-2 text-sm text-amber-800">
        No se pudieron consultar {countryFailures} nacionalidades. Puedes seleccionarlas manualmente.
        <button type="button" onClick={() => members && externalId && void preloadCountries(members, externalId)}
          className="ml-2 underline">Reintentar</button>
      </p>}
      {busy && <p role="status" className="mt-3 text-sm text-slate-600">Consultando datos…</p>}
      {!members && !busy && <>
        <p className="mt-4 text-sm text-slate-700">Selecciona el club correspondiente en el proveedor para evitar vínculos cruzados.</p>
        <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void load(query); }}>
          <input value={query} onChange={(e) => setQuery(e.target.value)} className="min-w-0 flex-1 rounded-lg border px-3 py-2" aria-label="Nombre del club" />
          <button className="rounded-lg bg-slate-800 px-4 py-2 text-sm text-white">Buscar</button>
        </form>
        <ul className="mt-3 space-y-2">{teams.map((t) => <li key={t.id}>
          <button type="button" onClick={() => void load(undefined, t.id)} className="w-full rounded-lg border border-slate-200 p-3 text-left hover:bg-emerald-50">{t.name} · {t.country ?? "País desconocido"}</button>
        </li>)}</ul>
        {!teams.length && !error && <p className="mt-3 text-sm text-slate-500">Sin resultados. Prueba otro nombre del club.</p>}
      </>}
      {members && <>
        <p className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{members.length} jugadores consultados · {new Set([
          ...assigned.map((p) => p.id), ...Object.values(choices).flatMap((c) => c.saved && c.localId ? [c.localId] : []),
        ]).size} en la plantilla de Value90. Las posiciones propuestas son generales y se pueden corregir.</p>
        {assigned.length > 0 && <details className="mt-3 rounded-lg border border-slate-200 p-3">
          <summary className="cursor-pointer text-sm font-semibold">Jugadores asignados en Value90</summary>
          <ul className="mt-2 divide-y divide-slate-100">{assigned.map((p) => <li key={p.id} className="flex items-center justify-between gap-2 py-2 text-sm">
            <span>{p.name} · En plantilla</span><button type="button" onClick={() => void editPlayer(p.id)} className="text-emerald-700 underline">Gestionar ficha</button>
          </li>)}</ul>
        </details>}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={batch || saving != null} onClick={() => setChoices((old) => {
            const next = { ...old };
            for (const p of members) if (!p.already && !p.linked && !p.conflicted && !p.candidates.length && !next[p.id]?.playerId)
              next[p.id] = { ...next[p.id], playerId: "new" };
            return next;
          })} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">Preparar nuevas sin coincidencias</button>
          <button type="button" disabled={batch || countryLoading || saving != null || !members.some((p) => !p.already && !p.conflicted && !choices[p.id]?.saved && choices[p.id]?.playerId && choices[p.id]?.positionId)}
            onClick={() => void saveSelected()} className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {batch ? "Guardando seleccionados…" : "Guardar vínculos seleccionados"}
          </button>
        </div>
        <ul className="mt-3 space-y-3">{members.map((p) => {
          const c = choices[p.id];
          if (!c) return null;
          const done = p.already || c.saved;
          const options = [...p.candidates, ...(searchId === p.id ? searchResults : [])].filter((v, i, a) => a.findIndex((x) => x.id === v.id) === i);
          if (p.linked && !options.some((x) => x.id === p.linked!.id)) options.unshift(p.linked);
          return <li key={p.id} className="rounded-xl border border-slate-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><strong>{p.name}{p.number != null ? ` · #${p.number}` : ""}</strong>
              <span className="flex items-center gap-2 text-xs text-slate-500">{done ? "En plantilla" : p.conflicted ? "Identidad en conflicto" : p.linked ? "Ficha vinculada" : "Por revisar"}
                {done && (c.localId ?? p.linked?.id) && <button type="button" onClick={() => void editPlayer((c.localId ?? p.linked?.id)!)}
                  className="text-emerald-700 underline">Gestionar ficha</button>}
              </span></div>
            {!done && !p.conflicted && <>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <label className="text-xs font-semibold text-slate-600">Ficha de jugador
                  <select value={c.playerId} disabled={!!p.linked || saving != null || batch || syncing} onChange={(e) => {
                    const selected = options.find((v) => String(v.id) === e.target.value);
                    change(p.id, { playerId: e.target.value, countryId: c.countryEdited || c.nationality
                      ? c.countryId : selected?.country_id ? String(selected.country_id) : "" });
                  }} className="mt-1 w-full rounded-lg border bg-white p-2 text-sm">
                    <option value="">Selecciona una ficha</option>
                    {options.map((v) => <option key={v.id} value={v.id}>{v.name}{v.birth_date ? ` · ${v.birth_date}` : ""}</option>)}
                    {!p.linked && <option value="new">Crear ficha nueva</option>}
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-600">Posición
                  <select value={c.positionId} disabled={batch} onChange={(e) => change(p.id, { positionId: e.target.value })} className="mt-1 w-full rounded-lg border bg-white p-2 text-sm">
                    <option value="">Selecciona posición</option>{positions.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </select>
                </label>
                <div className="sm:col-start-2">{countryField(p, c, done)}</div>
              </div>
              {!!clubs[Number(c.playerId)]?.length && <p className="mt-2 text-sm text-slate-600">Otros clubes esta temporada · {clubs[Number(c.playerId)].join(", ")}</p>}
              {!p.linked && <><button type="button" onClick={() => { setSearchId(searchId === p.id ? null : p.id); setPlayerQuery(""); setSearchResults([]); }} className="mt-2 text-sm text-emerald-700 underline">Buscar otra ficha</button>
                {searchId === p.id && <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); void search(); }}>
                  <input value={playerQuery} onChange={(e) => setPlayerQuery(e.target.value)} className="min-w-0 flex-1 rounded border px-2" placeholder="Nombre del jugador" />
                  <button disabled={busy} className="rounded border px-3 py-1 text-sm">Buscar</button>
                </form>}</>}
              <label className="mt-2 flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={c.move} disabled={batch} onChange={(e) => change(p.id, { move: e.target.checked })} /> Cerrar otros clubes de esta temporada si corresponde al traspaso</label>
              {c.error && <p role="alert" className="mt-2 text-sm text-red-700">{c.error}</p>}
              <button type="button" disabled={!c.playerId || !c.positionId || saving != null || batch || countryLoading} onClick={() => void save(p)} className="mt-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving === p.id ? "Guardando…" : "Guardar en plantilla"}</button>
            </>}
            {p.conflicted && <p className="mt-2 text-sm text-amber-800">Hay vínculos contradictorios para este identificador. Revísalos antes de importar.</p>}
          </li>;
        })}</ul>
      </>}
    </div>
  </div>;
}
