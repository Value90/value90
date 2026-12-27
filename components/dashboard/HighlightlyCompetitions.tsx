"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

type Row = { id: number; name: string; active: boolean; highlightly_active: boolean };

export default function HighlightlyCompetitions() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    const { data, error: resultError } = await supabase.from("competitions")
      .select("id,name,active,highlightly_active").order("name");
    if (resultError) setError("No se pudieron cargar las competiciones; comprueba que la migración de automatización esté aplicada.");
    else { setRows((data ?? []) as Row[]); setError(""); }
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function toggle(row: Row) {
    setBusy(row.id); setError("");
    const { error: updateError } = await supabase.from("competitions")
      .update({ highlightly_active: !row.highlightly_active }).eq("id", row.id);
    if (updateError) setError(updateError.message);
    else setRows((current) => current.map((item) => item.id === row.id ? { ...item, highlightly_active: !row.highlightly_active } : item));
    setBusy(null);
  }
  return <section className="space-y-4">
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <h2 className="text-lg font-bold text-slate-800">Competiciones de Highlightly</h2>
      <p className="mt-1 text-sm text-slate-600">Activa las competiciones que se sincronizarán automáticamente. Se consultará el calendario del mes siguiente el día 1 y los partidos del día cada noche a las 23:30.</p>
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      {loading ? <p className="p-5 text-sm text-slate-500">Cargando competiciones…</p> : rows.length ? rows.map((row) => <label key={row.id} className="flex min-h-14 items-center justify-between gap-4 border-b border-slate-100 px-4 py-3 last:border-0">
        <span className="font-medium text-slate-800">{row.name}{!row.active && <span className="ml-2 text-xs text-slate-400">(inactiva en Value90)</span>}</span>
        <input aria-label={`Sincronizar ${row.name} con Highlightly`} type="checkbox" checked={row.highlightly_active} disabled={busy === row.id || !row.active} onChange={() => void toggle(row)} className="h-5 w-5 accent-emerald-700" />
      </label>) : <p className="p-5 text-sm text-slate-500">No hay competiciones creadas.</p>}
    </div>
  </section>;
}
