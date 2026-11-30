import { NextResponse } from "next/server";
import { handleError, requireSeccion, requireUser } from "@/lib/api";
import { adminDb } from "@/lib/firebase/admin";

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
