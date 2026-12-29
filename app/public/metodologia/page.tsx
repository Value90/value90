import type { Metadata } from "next";
import Link from "next/link";
import PublicHeader from "@/components/public/PublicHeader";
import PublicFooter from "@/components/public/PublicFooter";
import PublicPageHeader from "@/components/public/PublicPageHeader";

export const metadata: Metadata = { title: "Metodología V90", description: "Cómo interpreta Value90 las notas, los pesos y la continuidad en sus rankings." };

export default function MethodologyPage() {
  return <div className="min-h-screen bg-slate-50 text-slate-900">
    <PublicHeader />
    <main>
      <PublicPageHeader eyebrow="Metodología" title="Cómo se calcula V90" description="Guía para interpretar las valoraciones y clasificaciones de Value90." />
      <article className="mx-auto max-w-3xl space-y-6 px-4 py-8 text-sm leading-7 text-slate-700 sm:px-8">
        <section><h2 className="text-xl font-black text-slate-900">La nota de un partido</h2>
          <p>Value90 parte de una valoración externa disponible para la participación. El cálculo contextual del partido considera el peso de la competición y del rival alrededor de una nota de referencia de 5, y limita el resultado al intervalo de 0 a 10.</p>
          <p>Una nota ausente puede dejar el cálculo pendiente. La cobertura de las fuentes y la disponibilidad de datos influyen en las comparaciones.</p>
        </section>
        <section><h2 className="text-xl font-black text-slate-900">La media de temporada</h2>
          <p>La media acumulada divide la suma de las aportaciones ponderadas entre la suma de sus pesos. Los pesos incorporan competición, rival y participación. El tiempo de juego influye en el peso de cada encuentro dentro de la media.</p>
          <p>Por ejemplo, dos notas base de 8 y 6 con pesos de 2 y 1 producen una media de (8 × 2 + 6 × 1) / 3 = 7,33. Los pesos reales dependen del contexto de cada partido.</p>
        </section>
        <section><h2 className="text-xl font-black text-slate-900">Quién aparece en el ranking</h2>
          <p>Se requieren al menos cinco partidos valorados y participación en un mínimo del 60 % de los encuentros disputados por uno de los equipos del jugador en la temporada. Se cuentan las participaciones con minutos o como titular y se excluyen partidos sin finalizar.</p>
          <p>En caso de traslado, la continuidad se comprueba por equipo. Los filtros de competición y posición permiten acotar las notas mostradas. La clasificación puede cambiar al incorporarse nuevos datos.</p>
          <Link href="/public/rankings" className="font-bold text-emerald-700">Consultar rankings →</Link>
        </section>
      </article>
    </main>
    <PublicFooter />
  </div>;
}
