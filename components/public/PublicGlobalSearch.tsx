"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

interface QuickSearchResult {
  players: Array<{ id: number; name: string }>;
  teams: Array<{ id: number; name: string; city: string }>;
}

export default function PublicGlobalSearch() {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<QuickSearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const normalizedQuery = query.trim();

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  useEffect(() => {
    if (normalizedQuery.length < 2) {
      setResult(null);
      setLoading(false);
      return;
    }
    setResult(null);
    setLoading(true);
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/public?section=quick-search&q=${encodeURIComponent(normalizedQuery)}`, { signal: controller.signal });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error ?? "No se pudo completar la búsqueda.");
        setResult(payload as QuickSearchResult);
      } catch {
        if (!controller.signal.aborted) setResult({ players: [], teams: [] });
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [normalizedQuery]);

  const hasResults = Boolean(result && (result.players.length || result.teams.length));

  return <div ref={rootRef} className="relative min-w-0 flex-1 xl:mx-2 xl:max-w-sm">
    <label className="flex h-10 min-w-0 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 transition focus-within:border-emerald-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-emerald-100">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0 fill-none stroke-slate-400 stroke-[2]"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.2 4.2" /></svg>
      <input
        aria-label="Buscar jugadores y equipos"
        aria-expanded={open && normalizedQuery.length >= 2}
        aria-controls="public-global-search-results"
        autoComplete="off"
        value={query}
        onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}
        placeholder="Jugadores y equipos"
        className="h-full min-w-0 flex-1 bg-transparent text-xs font-medium text-slate-800 outline-none placeholder:text-slate-400 sm:text-sm"
      />
      {loading && <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-emerald-600 border-r-transparent" aria-label="Buscando" />}
    </label>
    {open && normalizedQuery.length >= 2 && <div id="public-global-search-results" className="absolute right-0 top-[calc(100%+0.5rem)] z-[60] max-h-[min(70vh,28rem)] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-[0_20px_55px_-24px_rgba(15,23,42,0.5)]" role="region" aria-label="Resultados de búsqueda">
      {loading && !result ? <p className="px-3 py-5 text-center text-sm text-slate-500">Buscando…</p> : hasResults ? <>
        {result?.players.length ? <section><h2 className="px-3 pb-1 pt-2 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">Jugadores</h2>{result.players.map((player) => <Link key={player.id} href={`/public/jugadores/${player.id}`} onClick={() => setOpen(false)} className="flex items-center gap-3 rounded-xl px-3 py-2.5 transition hover:bg-emerald-50 focus:bg-emerald-50 focus:outline-none"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-emerald-100 text-xs font-black text-emerald-800">J</span><span className="min-w-0 truncate text-sm font-bold text-slate-800">{player.name}</span></Link>)}</section> : null}
        {result?.teams.length ? <section className={result.players.length ? "mt-1 border-t border-slate-100 pt-1" : ""}><h2 className="px-3 pb-1 pt-2 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">Equipos</h2>{result.teams.map((team) => <Link key={team.id} href={`/public/equipos/${team.id}`} onClick={() => setOpen(false)} className="flex items-center gap-3 rounded-xl px-3 py-2.5 transition hover:bg-emerald-50 focus:bg-emerald-50 focus:outline-none"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-xs font-black text-slate-600">E</span><span className="min-w-0"><span className="block truncate text-sm font-bold text-slate-800">{team.name}</span>{team.city && <span className="block truncate text-[11px] text-slate-500">{team.city}</span>}</span></Link>)}</section> : null}
      </> : <p className="px-3 py-5 text-center text-sm text-slate-500">{normalizedQuery.length < 2 ? "Escribe al menos dos caracteres." : "No se encontraron jugadores ni equipos."}</p>}
    </div>}
  </div>;
}
