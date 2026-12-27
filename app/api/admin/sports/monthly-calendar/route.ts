import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { POST as importCalendar } from "@/app/api/admin/sports/import/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const now = new Date();
  const localParts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const localValue = (type: string) => Number(localParts.find((part) => part.type === type)?.value);
  const year = localValue("year");
  const month = localValue("month");
  if (localValue("day") !== 1 || localValue("hour") !== 0 || localValue("minute") !== 15) {
    return NextResponse.json({ ok: true, skipped: "Esta llamada UTC no corresponde al día 1 a las 00:15 de Madrid." });
  }
  const targetYear = month === 12 ? year + 1 : year;
  const targetMonth = month === 12 ? 1 : month + 1;
  const startDate = `${targetYear}-${String(targetMonth).padStart(2, "0")}-01`;
  const endDate = new Date(Date.UTC(targetYear, targetMonth, 0)).toISOString().slice(0, 10);
  const seasonYear = targetMonth >= 7 ? targetYear : targetYear - 1;
  const supabase = createAdminSupabaseClient();
  const { data: rows, error } = await supabase.from("competitions")
    .select("id,name").eq("active", true).eq("highlightly_active", true).order("id");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const results: Array<Record<string, unknown>> = [];
  for (const competition of rows ?? []) {
    try {
      const response = await importCalendar(new NextRequest("http://localhost/api/admin/sports/import", {
        method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: JSON.stringify({ competitionId: Number(competition.id), competitionName: competition.name,
          mode: "calendar-month", seasonYear, startDate, endDate }),
      }));
      const payload = await response.json() as Record<string, unknown>;
      if (!response.ok || payload.error) throw new Error(String(payload.error ?? "Falló la actualización del calendario."));
      results.push({ competitionId: competition.id, name: competition.name, ...payload });
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Error al actualizar el calendario.";
      results.push({ competitionId: competition.id, name: competition.name, error: message });
    }
  }
  const resolvedCompetitionIds = results
    .filter((item) => !item.error)
    .map((item) => Number(item.competitionId));
  if (resolvedCompetitionIds.length) {
    const resolved = await supabase.from("admin_notifications").delete()
      .in("competition_id", resolvedCompetitionIds)
      .or("kind.eq.calendar_import,title.ilike.Calendario:%");
    if (resolved.error) console.error("No se pudieron cerrar las incidencias del calendario mensual:", resolved.error.message);
  }
  return NextResponse.json({ ok: results.every((item) => !item.error), startDate, endDate, competitions: results.length, results });
}
