import { NextResponse } from "next/server";
import { handleError, HttpError, requireAlgunaSeccion, requireUser } from "@/lib/api";
import { adminDb } from "@/lib/firebase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Firmas hechas en el equipo para UNA hoja de esta cuenta (para verlas en el Historial). */
export async function GET(req: Request, { params: p }: { params: Promise<{ id: string }> }) {
  const params = await p;
  try {
    const user = await requireUser(req);
    await requireAlgunaSeccion(user, ["general", "opc"]);
    if (!/^[\w-]{10,200}$/.test(params.id)) throw new HttpError(400, "Hoja inválida.");
    const ref = adminDb().collection("hojas").doc(params.id);
    const hoja = await ref.get();
    if (!hoja.exists || hoja.data()?.uid !== user.uid) throw new HttpError(404, "No se encontró esa hoja.", "NO_ENCONTRADA");
    const snap = await ref.collection("firmas").get();
    const firmas = snap.docs
      .map((d) => {
        const x = d.data();
        return { fila: x.fila as number, nombre: x.nombre as string, png: x.png as string, firmadoEn: x.firmadoEn?.toMillis?.() ?? null };
      })
      .sort((a, b) => a.fila - b.fila);
    return NextResponse.json({ firmas }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}
