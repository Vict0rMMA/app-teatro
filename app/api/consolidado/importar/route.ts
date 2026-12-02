import { NextResponse } from "next/server";
import { handleError, HttpError, rateLimit, requireSeccion, requireUser } from "@/lib/api";
import { filasDeRegistro } from "@/lib/consolidado/armar";
import { leerConfig } from "@/lib/consolidado/config";
import { adminDb } from "@/lib/firebase/admin";
import { MAX_UPLOAD_BYTES, parseRegistro, RegistroError } from "@/lib/registro";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Lee un REGISTRO (.docx o .pdf) en memoria y devuelve sus filas para el consolidado (una por persona).
 * Las cédulas solo viajan en esta respuesta: el archivo no se guarda y nada de esto queda en Firestore
 * ni en los registros del servidor. Los Excel y CSV se leen en el equipo, sin pasar por aquí.
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "consolidado"), rateLimit(user.uid, "consolidado-importar", 400, 60 * 60 * 1000)]);

    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "No se recibió ningún archivo.", "SIN_ARCHIVO");
    if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(413, "El archivo supera el máximo de 10 MB.", "MUY_GRANDE");
    if (!/\.(docx|pdf)$/i.test(file.name)) throw new HttpError(415, "Aquí solo se leen REGISTRO .docx o .pdf.", "TIPO_NO_PERMITIDO");
    const nombre = file.name.slice(0, 200);

    const cfg = leerConfig((await adminDb().collection("consolidado").doc(user.uid).get()).data());
    let filas;
    let reg;
    try {
      reg = await parseRegistro(nombre, Buffer.from(await file.arrayBuffer()));
      filas = filasDeRegistro(reg, nombre, cfg.tarifas);
    } catch (err) {
      if (err instanceof RegistroError) throw new HttpError(422, err.message, err.code);
      throw err;
    }
    if (!filas.length) throw new HttpError(422, "El registro no tiene personal.", "SIN_PERSONAL");
    return NextResponse.json({ evento: reg.evento, fecha: reg.fecha, filas, avisos: reg.warnings }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}
