import { NextResponse } from "next/server";
import { handleError, HttpError, rateLimit, requireAlgunaSeccion, requireUser } from "@/lib/api";
import { adminDb } from "@/lib/firebase/admin";
import { FieldValue } from "firebase-admin/firestore";
import { esPng, hojaSchema, idHoja, type HojaGuardada } from "@/lib/hojas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_CACHE = { "Cache-Control": "private, no-store" };
const SECCIONES = ["general", "opc"] as const;

/** Historial de hojas de esta cuenta (lo más reciente primero). Solo el servidor lee y escribe hojas/. */
export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    await requireAlgunaSeccion(user, [...SECCIONES]);
    const snap = await adminDb().collection("hojas").where("uid", "==", user.uid).limit(500).get();
    const hojas = snap.docs
      .map((d) => {
        const { uid: _uid, ...resto } = d.data();
        return { id: d.id, ...resto } as HojaGuardada;
      })
      .sort((a, b) => b.actualizado - a.actualizado);
    return NextResponse.json({ hojas }, { headers: NO_CACHE });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}

/** Guarda (o actualiza) una hoja al descargarla. Sin cédulas ni teléfonos: el esquema no los acepta. */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireAlgunaSeccion(user, [...SECCIONES]), rateLimit(user.uid, "hojas", 300, 60 * 60 * 1000)]);
    const crudo = await req.text();
    if (crudo.length > 4_000_000) throw new HttpError(413, "La hoja es demasiado grande para el historial.", "MUY_GRANDE");
    let json: unknown;
    try {
      json = JSON.parse(crudo);
    } catch {
      throw new HttpError(400, "Datos inválidos.");
    }
    const r = hojaSchema.safeParse(json);
    if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? "Datos inválidos.", "VALIDACION");
    const { firmas = [], ...hoja } = r.data;
    for (const f of firmas)
      if (!esPng(new Uint8Array(Buffer.from(f.png, "base64")))) throw new HttpError(400, `La firma de ${f.nombre || "una persona"} no es una imagen válida.`, "VALIDACION");
    const ref = adminDb().collection("hojas").doc(idHoja(user.uid, r.data.tipo, r.data.clave));
    const ahora = Date.now();
    await adminDb().runTransaction(async (tx) => {
      const antes = await tx.get(ref);
      tx.set(ref, { ...hoja, uid: user.uid, actualizado: ahora, creado: antes.exists ? (antes.data()?.creado ?? ahora) : ahora }, { merge: true });
    });
    // Firmas hechas en el equipo: solo dentro de ESTA hoja (una por fila; rehacerla la reemplaza).
    if (firmas.length) {
      const batch = adminDb().batch();
      for (const f of firmas)
        batch.set(ref.collection("firmas").doc(String(f.fila)), { uid: user.uid, fila: f.fila, nombre: f.nombre, png: f.png, dispositivo: "equipo", firmadoEn: FieldValue.serverTimestamp() });
      await batch.commit();
      const n = (await ref.collection("firmas").count().get()).data().count;
      await ref.update({ firmasEquipo: n });
    }
    return NextResponse.json({ ok: true, id: ref.id }, { headers: NO_CACHE });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}

/** Borra una hoja del historial (solo si es de esta cuenta). */
export async function DELETE(req: Request) {
  try {
    const user = await requireUser(req);
    await requireAlgunaSeccion(user, [...SECCIONES]);
    const id = new URL(req.url).searchParams.get("id") ?? "";
    if (!/^[\w-]{10,200}$/.test(id)) throw new HttpError(400, "Hoja inválida.");
    const ref = adminDb().collection("hojas").doc(id);
    const snap = await ref.get();
    if (!snap.exists || snap.data()?.uid !== user.uid) throw new HttpError(404, "No se encontró esa hoja.", "NO_ENCONTRADA");
    await adminDb().recursiveDelete(ref); // con sus firmas
    return NextResponse.json({ ok: true }, { headers: NO_CACHE });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}
