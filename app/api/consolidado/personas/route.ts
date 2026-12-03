import { NextResponse } from "next/server";
import { z } from "zod";
import { handleError, HttpError, rateLimit, requireAdmin, requireSeccion, requireUser } from "@/lib/api";
import { idPersona, MAX_PERSONAS, nombreNorm, personaSchema, type Persona } from "@/lib/consolidado/personas";
import { adminDb } from "@/lib/firebase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PRIVADO = { "Cache-Control": "private, no-store" };

/**
 * Directorio de personas (nombre + cédula, celular opcional) COMPARTIDO entre todas las cuentas con
 * Consolidado: consolidadoCompartido/personas/lista. Solo el servidor lee y escribe (las reglas no dejan al
 * cliente); cada cuenta necesita el permiso y haber aceptado el consentimiento (consolidado/{uid}.directorio).
 * Las cédulas nunca van a los logs.
 */
const coleccion = (_uid?: string) => adminDb().collection("consolidadoCompartido").doc("personas").collection("lista");
/** Lo que una cuenta guardó antes en su propio directorio (se pasa al común una sola vez). */
const propia = (uid: string) => adminDb().collection("users").doc(uid).collection("personas");

async function pasarAlComun(uid: string) {
  const viejas = await propia(uid).limit(MAX_PERSONAS).get();
  if (viejas.empty) return;
  const comun = coleccion();
  for (let i = 0; i < viejas.docs.length; i += 400) {
    const lote = adminDb().batch();
    for (const d of viejas.docs.slice(i, i + 400)) {
      // no pisa a quien ya esté en el común
      lote.create(comun.doc(d.id), d.data());
    }
    await lote.commit().catch(async () => {
      // si alguno ya existía, se pasan uno por uno los que falten
      for (const d of viejas.docs.slice(i, i + 400)) await comun.doc(d.id).create(d.data()).catch(() => undefined);
    });
  }
  await adminDb().recursiveDelete(propia(uid));
}

async function exigirDirectorio(uid: string) {
  const d = (await adminDb().collection("consolidado").doc(uid).get()).data()?.directorio as { activo?: boolean; aceptadoEn?: number } | undefined;
  if (!d?.aceptadoEn) throw new HttpError(403, "Primero acepta recordar nombres y cédulas en la pestaña Personas.", "SIN_CONSENTIMIENTO");
  return !!d.activo;
}

export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    await requireSeccion(user, "consolidado");
    await exigirDirectorio(user.uid);
    await pasarAlComun(user.uid);
    const snap = await coleccion(user.uid).orderBy("nombreNorm").limit(MAX_PERSONAS).get();
    const personas: Persona[] = snap.docs.map((d) => ({
      id: d.id,
      nombre: String(d.data().nombre ?? ""),
      cedula: String(d.data().cedula ?? ""),
      ...(d.data().celular ? { celular: String(d.data().celular) } : {}),
    }));
    return NextResponse.json({ personas }, { headers: PRIVADO });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}

const guardarSchema = z.object({
  personas: z.array(personaSchema).min(1).max(2000),
  /** sobrescribir aunque el nombre ya tenga otra cédula (cuando la persona lo eligió) */
  reemplazar: z.boolean().default(false),
  origen: z.enum(["manual", "archivo", "confirmada"]).default("manual"),
});

/** Guarda o actualiza por nombre. Sin `reemplazar`, un nombre con otra cédula guardada queda como conflicto. */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "consolidado"), rateLimit(user.uid, "consolidado-personas", 300, 60 * 60 * 1000)]);
    const activo = await exigirDirectorio(user.uid);
    if (!activo) throw new HttpError(409, "Recordar nombres y cédulas está apagado.", "DIRECTORIO_APAGADO");
    const r = guardarSchema.safeParse(await req.json().catch(() => null));
    if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? "Datos inválidos.", "VALIDACION");
    const col = coleccion(user.uid);
    const total = (await col.count().get()).data().count;
    const refs = r.data.personas.map((p) => col.doc(idPersona(p.nombre)));
    const actuales = refs.length ? await adminDb().getAll(...refs) : [];
    const lote = adminDb().batch();
    const conflictos: Array<{ nombre: string; guardada: string; nueva: string }> = [];
    let guardadas = 0;
    let nuevos = 0;
    r.data.personas.forEach((p, i) => {
      const ya = actuales[i];
      const previa = ya.exists ? String(ya.data()?.cedula ?? "") : "";
      if (previa && previa !== p.cedula && !r.data.reemplazar) {
        conflictos.push({ nombre: String(ya.data()?.nombre ?? p.nombre), guardada: previa, nueva: p.cedula });
        return;
      }
      if (!ya.exists) nuevos++;
      // el celular solo se guarda si se escribió; si no, se conserva el que hubiera
      const celular = p.celular ? { celular: p.celular } : ya.exists && ya.data()?.celular ? { celular: String(ya.data()?.celular) } : {};
      lote.set(refs[i], { nombre: p.nombre.trim(), nombreNorm: nombreNorm(p.nombre), cedula: p.cedula, ...celular, origen: r.data.origen, actualizadoEn: Date.now(), actualizadoPor: user.uid });
      guardadas++;
    });
    if (total + nuevos > MAX_PERSONAS) throw new HttpError(413, `El directorio llegó al máximo de ${MAX_PERSONAS} personas.`, "MUY_GRANDE");
    if (guardadas) await lote.commit();
    return NextResponse.json({ guardadas, conflictos }, { headers: PRIVADO });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}

/** Borra una persona ({ id }) o todo el directorio ({ todo: true }, solo la administradora: es de todos). */
export async function DELETE(req: Request) {
  try {
    const user = await requireUser(req);
    await requireSeccion(user, "consolidado");
    const body = z.union([z.object({ id: z.string().min(1).max(130) }), z.object({ todo: z.literal(true) })]).parse(await req.json().catch(() => ({})));
    if ("todo" in body) {
      requireAdmin(user);
      await adminDb().recursiveDelete(coleccion(user.uid));
    }
    else await coleccion(user.uid).doc(body.id).delete();
    return NextResponse.json({ ok: true }, { headers: PRIVADO });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}
