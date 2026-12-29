import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import PublicHeader from "@/components/public/PublicHeader";
import PublicFooter from "@/components/public/PublicFooter";
import TeamCrestImage from "@/components/public/TeamCrestImage";
import { getPublicTeamProfile } from "@/services/public-data.server";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return { title: `Ficha de equipo ${id}`, description: "Información, plantilla y partidos del equipo." };
}
function pageNumber(value: string | string[] | undefined) {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return Number.isSafeInteger(n) && n > 0 && n <= 10000 ? n : 1;
}
function dateTime(value: string) {
  return new Intl.DateTimeFormat("es-ES", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Madrid" }).format(new Date(value));
}
export default async function TeamPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const teamId = Number(id);
  if (!Number.isSafeInteger(teamId) || teamId <= 0) notFound();
  const query = await searchParams;
  const pages = { recent: pageNumber(query.resultados), upcoming: pageNumber(query.partidos) };
  const profile = await getPublicTeamProfile(teamId, pages);
  if (!profile) notFound();
  const team = profile.team;
  function pageLink(kind: "resultados" | "partidos", page: number) {
    const q = new URLSearchParams({ resultados: String(pages.recent), partidos: String(pages.upcoming) });
    q.set(kind, String(page));
    return `/public/equipos/${teamId}?${q}#${kind}`;
  }
  function matchesList(kind: "resultados" | "partidos", matches: NonNullable<Awaited<ReturnType<typeof getPublicTeamProfile>>>["recentMatches"], count: number, current: number) {
    const total = Math.ceil(count / 5);
    return <article id={kind} className="scroll-mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <div className="flex items-center justify-between gap-2"><h2 className="text-xl font-black">{kind === "partidos" ? "Próximos partidos" : "Últimos resultados"}</h2><span className="text-xs text-slate-500">{count} partidos</span></div>
      {matches.length ? <div className="mt-4 divide-y divide-slate-100">{matches.map(m => <div key={m.id} className="py-3">
        <p className="text-xs font-bold text-emerald-700">{m.competition}</p>
        <p className="mt-1 font-bold">{m.homeTeam} <span className="text-emerald-700">{kind === "resultados" ? `${m.homeScore ?? "–"} : ${m.awayScore ?? "–"}` : "vs"}</span> {m.awayTeam}</p>
        <p className="mt-1 text-xs text-slate-500">{dateTime(m.date)}</p>
      </div>)}</div> : <p className="mt-4 text-sm text-slate-500">No hay partidos registrados en esta página.</p>}
      {total > 1 && <nav aria-label={`Paginación de ${kind}`} className="mt-4 flex items-center justify-between border-t border-slate-100 pt-4 text-sm">
        {current > 1 ? <Link className="font-bold text-emerald-700" href={pageLink(kind, current - 1)}>← Anterior</Link> : <span />}
        <span className="text-slate-500">{current} / {total}</span>
        {current < total ? <Link className="font-bold text-emerald-700" href={pageLink(kind, current + 1)}>Siguiente →</Link> : <span />}
      </nav>}
    </article>;
  }
  return <div className="min-h-screen bg-slate-50 text-slate-900"><PublicHeader showAds={profile.roster.length >= 5 && profile.recentCount >= 1} /><main className="mx-auto max-w-[1440px] space-y-6 px-4 py-5 sm:px-7 lg:px-10">
    <Link href="/public/equipos" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-500 transition hover:text-emerald-700">← Equipos / Ficha</Link>
    <header className="relative overflow-hidden rounded-[1.8rem] bg-gradient-to-br from-[#082d36] via-[#0b2932] to-[#123e36] text-white shadow-[0_20px_60px_-34px_rgba(4,35,39,0.65)]">
      <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-40 h-[28rem] w-[28rem] rounded-full border border-white/[0.07]" />
      <div aria-hidden="true" className="pointer-events-none absolute -right-7 -top-28 h-[20rem] w-[20rem] rounded-full border border-white/[0.07]" />
      <div className="relative grid gap-6 p-5 sm:p-8 lg:grid-cols-[minmax(0,1fr)_26rem] lg:items-end lg:p-10">
      <div className="flex min-w-0 flex-col gap-5 sm:flex-row sm:items-center sm:gap-7">
        <figure className="shrink-0"><TeamCrestImage name={team.name} shortName={team.shortName} isNational={team.type === "Selección"} imageUrl={profile.crest?.imageUrl} />
          {profile.crest && <figcaption className="mt-1 text-[10px] text-white/60"><a href={profile.crest.pageUrl} target="_blank" rel="noreferrer">Fuente · Highlightly</a></figcaption>}
        </figure>
        <div><p className="text-[11px] font-black uppercase tracking-[0.2em] text-emerald-300">Perfil Value90 <span className="px-1 text-white/30">/</span> Equipo</p>
          <h1 className="mt-2 break-words text-3xl font-black tracking-[-0.045em] sm:text-4xl lg:text-5xl">{team.name}</h1>
          <p className="mt-3 text-sm text-white/75">{[team.country, team.city, team.type].filter(Boolean).join(" · ")}</p>
          <div className="mt-4 flex flex-wrap gap-2 text-xs font-semibold">{[team.stadium && `Estadio · ${team.stadium}`, team.foundationYear && `Fundación · ${team.foundationYear}`, team.stadiumCapacity != null && `Aforo · ${team.stadiumCapacity.toLocaleString("es-ES")}`].filter(Boolean).map(label => <span key={String(label)} className="rounded-full border border-white/15 bg-white/10 px-3 py-1.5">{label}</span>)}</div>
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1.65fr)_minmax(0,0.8fr)] gap-2.5 lg:gap-3">
        {[{ label: "Valor estimado V90", value: profile.marketValue ? new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(profile.marketValue.totalEur) : "—", detail: "Plantilla" }, { label: "Jugadores", value: String(profile.roster.length), detail: "Temporada activa" }].map(card =>
          <div key={card.label} className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.08] p-3.5 sm:p-4">
            <p className="text-[10px] font-black uppercase tracking-[0.13em] text-emerald-200">{card.label}</p>
            <p className="mt-2 whitespace-nowrap text-[clamp(0.9rem,2.4vw,1.5rem)] font-black tracking-tight">{card.value}</p>
            <p className="mt-1 text-xs text-white/55">{card.detail}</p>
          </div>)}
      </div>
      </div>
      <nav className="relative flex gap-1 overflow-x-auto border-t border-white/10 px-4 sm:px-8 lg:px-10" aria-label="Secciones de la ficha">
        {[["partidos","Próximos partidos"],["resultados","Resultados"],["plantilla","Plantilla"]].map(([href,label], i) => <a key={href} href={`#${href}`} className={`shrink-0 border-b-2 px-4 py-3.5 text-xs font-bold sm:px-5 ${i === 0 ? "border-emerald-300" : "border-transparent text-white/60 hover:text-white"}`}>{label}</a>)}
      </nav>
    </header>
    <div className="grid gap-6 lg:grid-cols-2">{matchesList("partidos", profile.upcomingMatches, profile.upcomingCount, pages.upcoming)}{matchesList("resultados", profile.recentMatches, profile.recentCount, pages.recent)}</div>
    {profile.marketValue && <article className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 sm:p-7"><p className="text-xs font-black uppercase tracking-widest text-emerald-800">Value90</p><h2 className="mt-2 text-xl font-black">Valor estimado de la plantilla</h2><p className="mt-2 text-3xl font-black text-emerald-800">{new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(profile.marketValue.totalEur)}</p><p className="mt-1 text-sm text-slate-600">{profile.marketValue.valuedPlayers} jugadores con estimación</p></article>}
    <article id="plantilla" className="scroll-mt-20 rounded-2xl border border-slate-200 bg-white p-5 sm:p-7"><h2 className="text-xl font-black">Plantilla</h2><p className="mt-1 text-sm text-slate-500">{profile.currentSeason?.name ?? "Temporada activa"}</p>
      <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{profile.roster.map(p => <Link key={p.playerId} href={`/public/jugadores/${p.playerId}`} className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3 hover:bg-emerald-50"><span className="font-bold">{p.name}</span><span className="text-xs text-slate-500">{p.shirtNumber ? `#${p.shirtNumber}` : ""} {p.position}</span></Link>)}</div>
      {!profile.roster.length && <p className="mt-4 text-sm text-slate-500">No hay plantilla registrada.</p>}
    </article>
  </main><PublicFooter /></div>;
}
