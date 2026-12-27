export default function PublicLoading() {
  return <div role="status" aria-label="Cargando página" className="mx-auto max-w-[1440px] animate-pulse space-y-6 px-4 py-6 sm:px-7 lg:px-10">
    <div className="h-4 w-36 rounded bg-slate-200" />
    <div className="flex min-h-48 items-center gap-6 rounded-[1.8rem] bg-[#0b2932] p-8">
      <div className="h-28 w-28 shrink-0 rounded-3xl bg-white/10 sm:h-36 sm:w-36" />
      <div className="space-y-4"><div className="h-3 w-24 rounded bg-white/15" /><div className="h-8 w-40 rounded bg-white/20 sm:w-72" /><div className="h-4 w-32 rounded bg-white/10" /></div>
    </div>
    <div className="grid gap-5 lg:grid-cols-2">{[0, 1].map(n => <div key={n} className="h-64 rounded-2xl border border-slate-200 bg-white p-6"><div className="h-5 w-36 rounded bg-slate-200" /><div className="mt-6 space-y-4">{[0, 1, 2].map(i => <div key={i} className="h-9 rounded bg-slate-100" />)}</div></div>)}</div>
  </div>;
}
