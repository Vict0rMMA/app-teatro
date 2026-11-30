import { NextResponse } from "next/server";
import { PDFDocument } from "pdf-lib";
import { handleError, HttpError, rateLimit, requireSeccion, requireUser } from "@/lib/api";
import { adminDb } from "@/lib/firebase/admin";
import { isPng } from "@/lib/docx/planillas";
import { guardarPersonaSchema, nombreNorm } from "@/lib/personal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

function cuerpo(raw: string) {
  let json: unknown;
  try { json = JSON.parse(raw); } catch { throw new HttpError(400, "Los datos de la persona no tienen un formato válido."); }
  if (!json || typeof json !== "object" || !("consentimiento" in json) || !(json as { consentimiento?: { otorgado?: boolean } }).consentimiento?.otorgado)
    throw new HttpError(400, "Confirma que la persona autorizó el uso de su firma.", "CONSENTIMIENTO_REQUERIDO");
  return json;
}

async function validarPng(firma: string) {
  const bytes = Buffer.from(firma, "base64");
  if (bytes.length > 150 * 1024) throw new HttpError(400, "La firma supera 150 KB.", "PNG_GRANDE");
  if (!isPng(bytes)) throw new HttpError(400, "La firma debe ser un PNG válido.", "PNG_INVALIDO");
  try { await (await PDFDocument.create()).embedPng(bytes); }
  catch { throw new HttpError(400, "La firma debe ser un PNG válido.", "PNG_INVALIDO"); }
}

/** Lista solo personas del dueño; cédula y teléfono nunca salen en el listado. */
export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "hojas"), rateLimit(user.uid, "personal-lista", 120, 60 * 60 * 1000)]);
    const db = adminDb();
    const [personas, auditoria] = await Promise.all([
      db.collection("personal").where("uid", "==", user.uid).orderBy("nombreNorm").limit(500).get(),
      db.collection("auditoria").where("uid", "==", user.uid).where("accion", "==", "firma_usada").get(),
    ]);
    const usos = new Map<string, { cantidad: number; ultima: number }>();
    for (const d of auditoria.docs) {
      const a = d.data();
      const prev = usos.get(a.personaId) ?? { cantidad: 0, ultima: 0 };
      usos.set(a.personaId, { cantidad: prev.cantidad + 1, ultima: Math.max(prev.ultima, a.fecha ?? 0) });
    }
    return NextResponse.json({ personas: personas.docs.map((d) => {
      const p = d.data();
      return { id: d.id, nombre: p.nombre, nombreNorm: p.nombreNorm, firma: p.firma, consentimiento: p.consentimiento, tieneCedula: !!p.cedula, tieneTelefono: !!p.telefono, createdAt: p.createdAt, updatedAt: p.updatedAt, usos: usos.get(d.id) ?? { cantidad: 0, ultima: 0 } };
    }) }, { headers });
  } catch (e) { return handleError(e, new URL(req.url).pathname); }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "hojas"), rateLimit(user.uid, "personal-guardar", 60, 60 * 60 * 1000)]);
    const raw = await req.text();
    if (raw.length > 220_000) throw new HttpError(413, "Los datos de la persona superan el límite permitido.");
    const parsed = guardarPersonaSchema.safeParse(cuerpo(raw));
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Datos inválidos.", "VALIDACION");
    const d = parsed.data;
    await validarPng(d.firma);
    if (d.guardarCedula && !d.cedula) throw new HttpError(400, "Escribe la cédula o desactiva su almacenamiento.", "VALIDACION");
    if (d.guardarTelefono && !d.telefono) throw new HttpError(400, "Escribe el teléfono o desactiva su almacenamiento.", "VALIDACION");
    const db = adminDb();
    const ref = db.collection("personal").doc();
    const now = Date.now();
    await ref.set({
      uid: user.uid, nombre: d.nombre, nombreNorm: nombreNorm(d.nombre), firma: d.firma,
      consentimiento: { otorgado: true, fecha: now, registradoPor: user.uid, nota: d.consentimiento.nota ?? "" },
      ...(d.guardarCedula && d.cedula ? { cedula: d.cedula } : {}),
      ...(d.guardarTelefono && d.telefono ? { telefono: d.telefono } : {}), createdAt: now, updatedAt: now,
    });
    await db.collection("auditoria").add({ uid: user.uid, accion: "firma_creada", personaId: ref.id, eventoNombre: d.eventoNombre ?? "", fecha: now });
    return NextResponse.json({ id: ref.id }, { status: 201, headers });
  } catch (e) { return handleError(e, new URL(req.url).pathname); }
}
