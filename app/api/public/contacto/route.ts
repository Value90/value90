import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const recipient = "pastues@icloud.com";
const emailPattern = /^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]+$/;
const limits = new Map<string, { count: number; reset: number }>();
const windowMs = 60 * 60 * 1000;

function reply(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

function allowedRequest(request: NextRequest) {
  try {
    const origin = new URL(request.headers.get("origin") ?? "");
    const host = request.headers.get("host");
    return origin.host === host && (origin.protocol === "https:" || (origin.protocol === "http:" && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin.host)));
  } catch { return false; }
}

function withinLimit(request: NextRequest) {
  const ip = (request.headers.get("x-vercel-forwarded-for") ?? request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  const key = createHash("sha256").update(ip).digest("hex");
  const now = Date.now();
  if (limits.size > 10000) {
    for (const [id, entry] of limits) if (entry.reset <= now) limits.delete(id);
    if (limits.size > 10000) return false;
  }
  const entry = limits.get(key);
  if (!entry || entry.reset <= now) {
    limits.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  if (entry.count >= 5) return false;
  entry.count++;
  return true;
}

async function readBody(request: NextRequest) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("empty");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16_384) { await reader.cancel(); throw new Error("size"); }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

export async function POST(request: NextRequest) {
  if (!allowedRequest(request)) return reply("Solicitud no permitida.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    return reply("Formato de solicitud no válido.", 415);
  let data: Record<string, unknown>;
  try {
    data = await readBody(request);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("invalid");
  } catch { return reply("Solicitud no válida o demasiado grande.", 400); }
  const field = (key: string) => typeof data[key] === "string" ? (data[key] as string).trim() : "";
  if (field("website")) return reply("Solicitud no válida.", 400);
  const name = field("name"), email = field("email"), message = field("message"), kind = field("kind");
  const entityType = field("entityType"), entity = field("entity"), affectedField = field("field");
  if (!name || name.length > 100 || email.length > 254 || !emailPattern.test(email) ||
      message.length < 10 || message.length > 4000 || !["consulta", "error"].includes(kind) ||
      (kind === "error" && (!["jugador", "equipo"].includes(entityType) || !entity || entity.length > 300 || !affectedField || affectedField.length > 100)))
    return reply("Revisa los datos del formulario.", 400);
  if (!withinLimit(request)) return reply("Has enviado demasiados mensajes. Inténtalo más tarde.", 429);

  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.CONTACT_FROM_EMAIL?.trim();
  if (!apiKey || !from) return reply("El envío de correo aún no está disponible. Inténtalo más tarde.", 503);
  const text = [
    kind === "error" ? "Comunicación de error en Value90" : "Consulta libre de Value90",
    `Nombre: ${name}`, `Correo: ${email}`,
    ...(kind === "error" ? [`Tipo: ${entityType}`, `Ficha: ${entity}`, `Dato: ${affectedField}`] : []),
    "", message,
  ].join("\n");
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [recipient], reply_to: email,
        subject: kind === "error" ? "Value90 · Error de datos comunicado" : "Value90 · Nueva consulta", text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return reply("No se pudo enviar el mensaje. Inténtalo más tarde.", 502);
  } catch { return reply("No se pudo enviar el mensaje. Inténtalo más tarde.", 502); }
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
