"use client";

import { useState, type FormEvent } from "react";

const fieldClass = "mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100";

export default function PublicContactForm() {
  const [kind, setKind] = useState<"consulta" | "error">("consulta");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    setState("sending");
    setError("");
    try {
      const response = await fetch("/api/public/contacto", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...data, kind }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "No se pudo enviar el mensaje.");
      form.reset();
      setState("sent");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo enviar el mensaje.");
      setState("error");
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8">
      <div className="mb-6 flex flex-wrap gap-2" aria-label="Tipo de consulta">
        {([["consulta", "Consulta libre"], ["error", "Comunicar un error"]] as const).map(([value, label]) => (
          <button key={value} type="button" aria-pressed={kind === value} disabled={state === "sending"}
            onClick={() => { setKind(value); setState("idle"); setError(""); }}
            className={`rounded-lg px-4 py-2.5 text-sm font-bold ${kind === value ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-700"}`}>
            {label}
          </button>
        ))}
      </div>
      <form onSubmit={submit} className="space-y-4">
        <label className="block text-sm font-semibold">Nombre
          <input name="name" required maxLength={100} autoComplete="name" className={fieldClass} />
        </label>
        <label className="block text-sm font-semibold">Correo de contacto
          <input name="email" type="email" required maxLength={254} autoComplete="email" className={fieldClass} />
        </label>
        {kind === "error" && (
          <>
            <label className="block text-sm font-semibold">Tipo de ficha
              <select name="entityType" required defaultValue="" className={fieldClass}>
                <option value="" disabled>Selecciona una opción</option>
                <option value="jugador">Jugador</option>
                <option value="equipo">Equipo</option>
              </select>
            </label>
            <label className="block text-sm font-semibold">Nombre o enlace de la ficha
              <input name="entity" required maxLength={300} className={fieldClass} />
            </label>
            <label className="block text-sm font-semibold">Dato que quieres corregir
              <input name="field" required maxLength={100} placeholder="Fecha de nacimiento, año de fundación…" className={fieldClass} />
            </label>
          </>
        )}
        <label className="block text-sm font-semibold">{kind === "error" ? "Describe el error y el dato correcto" : "Tu consulta"}
          <textarea name="message" required minLength={10} maxLength={4000} rows={6} className={fieldClass} />
        </label>
        <div className="hidden" aria-hidden="true">
          <label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
        </div>
        <p className="text-xs text-slate-500">Usaremos tus datos para atender esta consulta. Consulta la política de privacidad de Value90.</p>
        {state === "sent" && <p role="status" className="text-sm font-semibold text-emerald-700">Tu mensaje se ha enviado correctamente.</p>}
        {state === "error" && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button type="submit" disabled={state === "sending"} className="rounded-xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white disabled:opacity-60">
          {state === "sending" ? "Enviando…" : "Enviar mensaje"}
        </button>
      </form>
    </div>
  );
}
