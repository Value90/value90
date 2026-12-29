import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { retryIncompleteV90 } from "@/lib/retry-v90.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 240;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`)
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  try {
    const results = await retryIncompleteV90(createAdminSupabaseClient());
    return NextResponse.json({ ok: true, processed: results.length, results });
  } catch (error) {
    console.error("Error en los reintentos V90:", error);
    return NextResponse.json({ error: "No se pudieron procesar los reintentos V90." }, { status: 500 });
  }
}
