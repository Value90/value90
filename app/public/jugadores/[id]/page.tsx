import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import PublicHeader from "@/components/public/PublicHeader";
import PublicFooter from "@/components/public/PublicFooter";
import PlayerSeasonRatings from "@/components/public/PlayerSeasonRatings";
import PlayerAvatar from "@/components/public/PlayerAvatar";
import { getPublicPlayerProfile } from "@/services/public-data.server";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return { title: `Ficha de jugador ${id}`, description: "Rendimiento, trayectoria y valoraciones Value90." };
}

function displayDate(value: string | null) {
  if (!value) return null;
  const date = new Date(`${value.slice(0, 10)}T12:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" });
}

function displayMonth(value: string) {
  const date = new Date(`${value.slice(0, 7)}-01T12:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("es-ES", { month: "long", year: "numeric" });
}

function getAge(value: string | null) {
  if (!value) return null;
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return null;
  const now = new Date();
  return now.getFullYear() - year - (now.getMonth() + 1 < month || (now.getMonth() + 1 === month && now.getDate() < day) ? 1 : 0);
}

const displayMarketValue = (value: number) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(value);

export default async function PublicPlayerProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const playerId = Number(id);
  if (!Number.isSafeInteger(playerId) || playerId <= 0) notFound();
  const profile = await getPublicPlayerProfile(playerId);
  if (!profile) notFound();

  const age = getAge(profile.player.birthDate);
  const currentAverage = profile.seasons.find((season) => season.seasonId === profile.currentSeason?.id)?.score ?? null;
  const marketHistoryByMonth = new Map(profile.marketValueHistory.map((entry) => [entry.periodStart.slice(0, 7), entry]));
  if (profile.marketValue) {
    marketHistoryByMonth.set(profile.marketValue.periodStart.slice(0, 7), {
      periodStart: `${profile.marketValue.periodStart.slice(0, 7)}-01`,
      valueEur: profile.marketValue.valueEur,
    });
  }
  const recentMarketHistory = [...marketHistoryByMonth.values()]
    .sort((a, b) => b.periodStart.localeCompare(a.periodStart))
    .slice(0, 3);

  return <div className="min-h-screen bg-[#f3f6f7] text-slate-950"><PublicHeader showAds={profile.seasons.some((season) => season.matches >= 5)} /><main>
    <div className="mx-auto max-w-[1440px] px-4 pt-5 sm:px-7 lg:px-10">
      <Link href="/public/jugadores" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-500 transition hover:text-emerald-700"><span aria-hidden="true">←</span> Jugadores <span className="text-slate-300">/</span> <span className="text-slate-800">Ficha</span></Link>

      <section className="relative mt-4 overflow-hidden rounded-[1.8rem] bg-gradient-to-br from-[#082d36] via-[#0b2932] to-[#123e36] shadow-[0_20px_60px_-34px_rgba(4,35,39,0.65)]">
        <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-40 h-[28rem] w-[28rem] rounded-full border border-white/[0.07]" />
        <div aria-hidden="true" className="pointer-events-none absolute -right-7 -top-28 h-[20rem] w-[20rem] rounded-full border border-white/[0.07]" />
        <div className="relative grid gap-6 p-5 sm:p-8 lg:grid-cols-[minmax(0,1fr)_26rem] lg:items-end lg:p-10">
          <div className="flex min-w-0 flex-col gap-5 sm:flex-row sm:items-center sm:gap-7">
            <div className="relative h-28 w-28 shrink-0 overflow-hidden rounded-[1.6rem] border border-white/15 bg-white/10 shadow-xl sm:h-36 sm:w-36">
              {profile.photo ? <Image src={profile.photo.imageUrl} alt={`Fotografía de ${profile.player.name}`} fill sizes="(max-width: 640px) 112px, 144px" priority unoptimized referrerPolicy="no-referrer" className="object-cover object-top" /> : <div className="grid h-full place-items-center"><PlayerAvatar name={profile.player.name} size={112} /></div>}
            </div>
            <div className="min-w-0 text-white">
              <p className="text-[11px] font-black uppercase tracking-[0.2em] text-emerald-300">Perfil Value90 <span className="px-1 text-white/30">/</span> Jugador</p>
              <h1 className="mt-2 break-words text-3xl font-black tracking-[-0.045em] sm:text-4xl lg:text-5xl">{profile.player.name}</h1>
              <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-2 text-sm text-white/75">
                {profile.currentTeam ? <><Link href={`/public/equipos/${profile.currentTeam.id}`} className="font-bold text-white transition hover:text-emerald-300">{profile.currentTeam.name}</Link>{profile.currentTeam.position && <><span className="text-white/30">·</span><span>{profile.currentTeam.position}</span></>}{profile.currentTeam.shirtNumber != null && <span className="rounded-md border border-white/15 bg-white/[0.07] px-2 py-0.5 text-xs font-bold">#{profile.currentTeam.shirtNumber}</span>}</> : <span>Equipo actual sin registrar</span>}
              </div>
              <div className="mt-5 flex flex-wrap gap-2 text-xs font-medium text-white/75">
                {profile.player.country && <span className="rounded-full border border-white/10 bg-white/[0.07] px-3 py-1.5">{profile.player.country}</span>}
                {age != null && <span className="rounded-full border border-white/10 bg-white/[0.07] px-3 py-1.5">{age} años</span>}
                {profile.currentSeason && <span className="rounded-full border border-white/10 bg-white/[0.07] px-3 py-1.5">Temporada {profile.currentSeason.name}</span>}
              </div>
              {profile.photo && <p className="mt-3 text-[10px] text-white/45">Foto: {profile.photo.attribution} · <a href={profile.photo.pageUrl} target="_blank" rel="noreferrer" className="underline decoration-white/30 underline-offset-2 hover:text-white">Fuente y licencia</a></p>}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 lg:gap-3">
            <div className="rounded-2xl border border-white/10 bg-white/[0.08] p-3.5 backdrop-blur-sm sm:p-4">
              <p className="text-[9px] font-black uppercase tracking-[0.13em] text-emerald-200 sm:text-[10px]">Valor estimado V90</p>
              <p className="mt-2 text-xl font-black tracking-tight text-white sm:text-2xl">{profile.marketValue ? displayMarketValue(profile.marketValue.valueEur) : "—"}</p>
              <p className="mt-1 text-[10px] leading-4 text-white/55 sm:text-xs">Estimación propia Value90</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.08] p-3.5 backdrop-blur-sm sm:p-4">
              <p className="text-[9px] font-black uppercase tracking-[0.13em] text-emerald-200 sm:text-[10px]">Media de temporada</p>
              <p className="mt-2 text-xl font-black tracking-tight text-white sm:text-2xl">{currentAverage == null ? "—" : currentAverage.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
              <p className="mt-1 text-[10px] leading-4 text-white/55 sm:text-xs">{profile.seasons.find((season) => season.seasonId === profile.currentSeason?.id)?.matches ?? 0} partidos valorados</p>
            </div>
          </div>
        </div>
        <nav aria-label="Secciones de la ficha" className="relative flex gap-1 overflow-x-auto border-t border-white/10 px-4 sm:px-8 lg:px-10">
          {[{ href: "#rendimiento", label: "Rendimiento" }, { href: "#valor", label: "Valor de mercado" }, { href: "#trayectoria", label: "Trayectoria" }].map((item, index) => <a key={item.href} href={item.href} className={`shrink-0 border-b-2 px-4 py-3.5 text-xs font-bold transition sm:px-5 ${index === 0 ? "border-emerald-300 text-white" : "border-transparent text-white/55 hover:text-white"}`}>{item.label}</a>)}
        </nav>
      </section>

      <div className="grid items-start gap-5 py-5 sm:py-7 lg:grid-cols-[minmax(0,1.65fr)_minmax(18rem,0.8fr)] lg:gap-6">
        <section id="rendimiento" className="min-w-0 scroll-mt-5"><PlayerSeasonRatings seasons={profile.seasons} matchHistory={profile.matchHistory} currentSeasonId={profile.currentSeason?.id ?? null} /></section>

        <aside className="space-y-5">
          <section id="valor" className="scroll-mt-5 overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm">
            <div className="p-5 sm:p-6">
              <div><p className="text-[10px] font-black uppercase tracking-[0.16em] text-emerald-700">Mercado Value90</p><h2 className="mt-1 text-lg font-black tracking-tight">Valor orientativo</h2></div>
              {profile.marketValue ? <><div className="mt-4 flex items-end justify-between gap-3">
                <div className={`min-w-0 pb-1 ${profile.marketValue.changePercent == null || profile.marketValue.changePercent === 0 ? "text-slate-500" : profile.marketValue.changePercent > 0 ? "text-emerald-700" : "text-rose-700"}`}>
                  <p className="text-[10px] font-black uppercase tracking-[0.12em]">{profile.marketValue.changePercent == null || profile.marketValue.changePercent === 0 ? "Sin cambios" : profile.marketValue.changePercent > 0 ? "Sube" : "Baja"}</p>
                  {profile.marketValue.changePercent != null && <p className="mt-1 text-sm font-bold">{profile.marketValue.changePercent > 0 ? "+" : ""}{profile.marketValue.changePercent.toLocaleString("es-ES", { maximumFractionDigits: 1 })}%{profile.marketValue.previousValueEur != null && <span className="ml-1 text-xs font-semibold">({profile.marketValue.changePercent > 0 ? "+" : ""}{displayMarketValue(profile.marketValue.valueEur - profile.marketValue.previousValueEur)})</span>}</p>}
                </div>
                <p className="shrink-0 text-right text-2xl font-black tracking-[-0.04em] text-slate-950 sm:text-3xl">{displayMarketValue(profile.marketValue.valueEur)}</p>
              </div><div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500"><span>V90 {profile.marketValue.marketRating.toLocaleString("es-ES", { minimumFractionDigits: 3, maximumFractionDigits: 3 })}</span><span>Actualizado {displayDate(profile.marketValue.periodStart)}</span></div></> : <p className="mt-4 text-sm text-slate-500">Aún no hay una estimación disponible.</p>}
              {recentMarketHistory.length > 0 && <div className="mt-5 border-t border-slate-100 pt-2">
                <div className="mb-1 flex items-center justify-between"><h3 className="text-[10px] font-black uppercase tracking-[0.13em] text-slate-400">Últimos tres meses</h3><span className="text-[10px] text-slate-400">incluye el actual</span></div>
                <div className="divide-y divide-slate-100">{recentMarketHistory.map((entry, index) => {
                  const previous = recentMarketHistory[index + 1];
                  const change = previous ? entry.valueEur - previous.valueEur : null;
                  return <div key={entry.periodStart} className="flex items-center justify-between gap-3 py-2"><span className="text-xs font-medium capitalize text-slate-500">{displayMonth(entry.periodStart)}</span><div className="flex items-baseline gap-2">{change != null && <span className={`text-[10px] font-bold ${change > 0 ? "text-emerald-700" : change < 0 ? "text-rose-700" : "text-slate-400"}`}>{change > 0 ? "+" : ""}{displayMarketValue(change)}</span>}<span className="text-sm font-bold text-slate-900">{displayMarketValue(entry.valueEur)}</span></div></div>;
                })}</div>
              </div>}
            </div>
          </section>

          <section id="trayectoria" className="scroll-mt-5 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex items-center justify-between gap-3"><div><p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Carrera</p><h2 className="mt-1 text-lg font-black tracking-tight">Trayectoria</h2></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-500">{profile.history.length}</span></div>
            {profile.history.length ? <div className="relative mt-5 space-y-0 before:absolute before:bottom-4 before:left-[7px] before:top-2 before:w-px before:bg-slate-200">{profile.history.map((item, index) => <div key={`${item.seasonId}-${item.teamId}-${index}`} className="relative flex gap-3 pb-5 last:pb-0"><span className={`relative z-10 mt-1.5 h-[15px] w-[15px] shrink-0 rounded-full border-[3px] ${item.current ? "border-emerald-500 bg-emerald-50" : "border-slate-300 bg-white"}`} /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1"><p className="font-bold leading-5">{item.team}</p>{item.current && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Actual</span>}</div><p className="mt-1 text-xs text-slate-500">{item.season}{item.position ? ` · ${item.position}` : ""}{item.shirtNumber != null ? ` · #${item.shirtNumber}` : ""}</p></div></div>)}</div> : <p className="mt-4 text-sm text-slate-500">No hay historial registrado.</p>}
          </section>

          <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Datos del jugador</p>
            <h2 className="mt-1 text-lg font-black tracking-tight">Información</h2>
            <dl className="mt-4 divide-y divide-slate-100 text-sm">
              <div className="flex items-center justify-between gap-4 py-3"><dt className="text-slate-500">Nacimiento</dt><dd className="text-right font-semibold">{displayDate(profile.player.birthDate) ?? "No disponible"}</dd></div>
              <div className="flex items-center justify-between gap-4 py-3"><dt className="text-slate-500">Edad</dt><dd className="font-semibold">{age != null ? `${age} años` : "No disponible"}</dd></div>
              <div className="flex items-center justify-between gap-4 py-3"><dt className="text-slate-500">País</dt><dd className="font-semibold">{profile.player.country ?? "No disponible"}</dd></div>
            </dl>
          </section>
        </aside>
      </div>
    </div>
  </main><PublicFooter /></div>;
}
