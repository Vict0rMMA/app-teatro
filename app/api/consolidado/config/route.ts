import { NextResponse } from "next/server";
import { handleError, HttpError, rateLimit, requireSeccion, requireUser } from "@/lib/api";
import { CONFIG_VACIA, configSchema, leerConfig } from "@/lib/consolidado/config";
import { adminDb } from "@/lib/firebase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PRIVADO = { "Cache-Control": "private, no-store" };

/**
 * Catálogo de dependencias, tarifas y mapa evento → dependencia del consolidado.
 * Viven en consolidado/{uid}: solo el servidor lee y escribe ahí (las reglas no dejan al cliente).
 */
export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    await requireSeccion(user, "consolidado");
    const snap = await adminDb().collection("consolidado").doc(user.uid).get();
    return NextResponse.json(snap.exists ? leerConfig(snap.data()) : CONFIG_VACIA, { headers: PRIVADO });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}

export async function PUT(req: Request) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "consolidado"), rateLimit(user.uid, "consolidado-config", 300, 60 * 60 * 1000)]);
    if (Number(req.headers.get("content-length") ?? 0) > 900_000) throw new HttpError(413, "El catálogo es demasiado grande.", "MUY_GRANDE");
    const r = configSchema.safeParse(await req.json().catch(() => null));
    if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? "Datos inválidos.", "VALIDACION");
    await adminDb()
      .collection("consolidado")
      .doc(user.uid)
      .set({ ...r.data, uid: user.uid, actualizadoEn: Date.now() });
    return NextResponse.json({ ok: true }, { headers: PRIVADO });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}
