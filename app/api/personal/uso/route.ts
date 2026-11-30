import { NextResponse } from "next/server";
import { handleError, HttpError, rateLimit, requireSeccion, requireUser } from "@/lib/api";
import { adminDb } from "@/lib/firebase/admin";
import { idPersonaSchema, isPngBytes, usoFirmasSchema, nombreNorm } from "@/lib/personal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Resuelve firmas elegidas explícitamente al generar y deja auditoría sin datos sensibles. */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "personal"), rateLimit(user.uid, "personal-uso", 300, 60 * 60 * 1000)]);
    const raw = await req.text();
    if (raw.length > 100_000) throw new HttpError(413, "La solicitud supera el límite permitido.");
    let json: unknown;
    try { json = JSON.parse(raw); } catch { throw new HttpError(400, "Datos inválidos."); }
    const parsed = usoFirmasSchema.safeParse(json);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Datos inválidos.", "VALIDACION");
    const db = adminDb();
    const resultados = await Promise.all(parsed.data.personas.map(async ({ id, nombre, eventoNombre }) => {
      if (!idPersonaSchema.safeParse(id).success) throw new HttpError(400, "Persona no válida.");
      const ref = db.collection("personal").doc(id);
      const snap = await ref.get();
      const p = snap.data();
      if (!p || p.uid !== user.uid || p.consentimiento?.otorgado !== true) throw new HttpError(404, "No se encontró una firma autorizada.");
      if (p.nombreNorm !== nombreNorm(nombre)) throw new HttpError(400, "La persona elegida no coincide con el nombre de la fila.", "NOMBRE_NO_COINCIDE");
      const firma = Buffer.from(String(p.firma ?? ""), "base64");
      if (parsed.data.firmas && (firma.length > 150 * 1024 || !isPngBytes(firma))) throw new HttpError(400, "La firma guardada no es un PNG válido.");
      return { id, nombre: p.nombre, nombreNorm: nombreNorm(p.nombre), ...(parsed.data.firmas ? { firma: p.firma } : {}), cedula: p.cedula ?? null, telefono: p.telefono ?? null };
    }));
    if (parsed.data.firmas) {
      const usadas = new Map(parsed.data.personas.map((p) => [`${p.id}|${p.eventoNombre}`, p]));
      await Promise.all([...usadas.values()].map((p) => db.collection("auditoria").add({ uid: user.uid, accion: "firma_usada", personaId: p.id, eventoNombre: p.eventoNombre, fecha: Date.now() })));
    }
    return NextResponse.json({ personas: resultados }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) { return handleError(e, new URL(req.url).pathname); }
}
