import { NextResponse } from "next/server";
import { PDFDocument } from "pdf-lib";
import { handleError, HttpError, rateLimit, requireSeccion, requireUser } from "@/lib/api";
import { adminDb } from "@/lib/firebase/admin";
import { isPng } from "@/lib/docx/planillas";
import { guardarPersonaSchema, idPersonaSchema, nombreNorm } from "@/lib/personal";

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

export async function PUT(req: Request, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "personal"), rateLimit(user.uid, "personal-guardar", 60, 60 * 60 * 1000)]);
    if (!idPersonaSchema.safeParse(params.id).success) throw new HttpError(400, "Persona no válida.");
    const raw = await req.text();
    if (raw.length > 220_000) throw new HttpError(413, "Los datos de la persona superan el límite permitido.");
    const parsed = guardarPersonaSchema.safeParse(cuerpo(raw));
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Datos inválidos.", "VALIDACION");
    const ref = adminDb().collection("personal").doc(params.id);
    const snap = await ref.get();
    if (!snap.exists || snap.data()?.uid !== user.uid) throw new HttpError(404, "No se encontró esa persona.");
    const d = parsed.data;
    await validarPng(d.firma);
    const actualizacion: Record<string, unknown> = { nombre: d.nombre, nombreNorm: nombreNorm(d.nombre), firma: d.firma,
      updatedAt: Date.now() };
    const ahora = Date.now();
    const existente = snap.data()!;
    actualizacion.consentimiento = d.firma === existente.firma
      ? { ...existente.consentimiento, nota: d.consentimiento.nota ?? existente.consentimiento?.nota ?? "" }
      : { otorgado: true, fecha: ahora, registradoPor: user.uid, nota: d.consentimiento.nota ?? "" };
    if (d.guardarCedula) { if (d.cedula) actualizacion.cedula = d.cedula; }
    else actualizacion.cedula = null;
    if (d.guardarTelefono) { if (d.telefono) actualizacion.telefono = d.telefono; }
    else actualizacion.telefono = null;
    await ref.update(actualizacion);
    return NextResponse.json({ ok: true }, { headers });
  } catch (e) { return handleError(e, new URL(req.url).pathname); }
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "personal"), rateLimit(user.uid, "personal-borrar", 60, 60 * 60 * 1000)]);
    if (!idPersonaSchema.safeParse(params.id).success) throw new HttpError(400, "Persona no válida.");
    const db = adminDb();
    const ref = db.collection("personal").doc(params.id);
    const snap = await ref.get();
    if (!snap.exists || snap.data()?.uid !== user.uid) throw new HttpError(404, "No se encontró esa persona.");
    await Promise.all([ref.delete(), db.collection("auditoria").add({ uid: user.uid, accion: "firma_borrada", personaId: params.id, eventoNombre: "", fecha: Date.now() })]);
    return NextResponse.json({ ok: true }, { headers });
  } catch (e) { return handleError(e, new URL(req.url).pathname); }
}
