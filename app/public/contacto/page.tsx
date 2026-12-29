import type { Metadata } from "next";
import PublicHeader from "@/components/public/PublicHeader";
import PublicFooter from "@/components/public/PublicFooter";
import PublicContactForm from "@/components/public/PublicContactForm";
import PublicPageHeader from "@/components/public/PublicPageHeader";

export const metadata: Metadata = {
  title: "Contacto",
  description: "Envía una consulta o comunica un error en los datos de Value90.",
};

export default function ContactPage() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <PublicHeader />
      <main>
        <PublicPageHeader eyebrow="Value90" title="Contacto" description="Envíanos una consulta o solicita la revisión de un dato." />
        <section className="mx-auto max-w-3xl px-4 py-8 sm:px-8">
          <PublicContactForm />
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
