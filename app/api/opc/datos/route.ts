import { NextResponse } from "next/server";
import { handleError, HttpError, rateLimit, requireSeccion, requireUser } from "@/lib/api";
import { adminDb } from "@/lib/firebase/admin";
import { recordarDependencia } from "@/lib/opc/dependencias";
import { dependenciaSchema } from "@/lib/opc/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Dependencias que ya usó esta cuenta (centro de costos, área, proyecto, cuenta) para precargarlas.
 * Viven en opcDependencias/{uid}: solo el servidor lee y escribe ahí (las reglas no dejan al cliente).
 */
export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    await requireSeccion(user, "opc");
    const snap = await adminDb().collection("opcDependencias").doc(user.uid).get();
    const lista = Array.isArray(snap.data()?.lista) ? snap.data()!.lista : [];
    return NextResponse.json({ dependencias: lista }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}

/** Recuerda una dependencia (la planilla firmada se llena en el equipo, sin pasar por el servidor). */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "opc"), rateLimit(user.uid, "opc-dependencia", 120, 60 * 60 * 1000)]);
    const r = dependenciaSchema.safeParse(await req.json().catch(() => null));
    if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? "Datos inválidos.", "VALIDACION");
    await recordarDependencia(user.uid, r.data);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}
