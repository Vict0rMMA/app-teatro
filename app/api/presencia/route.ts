import { NextResponse } from "next/server";
import { z } from "zod";
import { handleError, HttpError, requireUser } from "@/lib/api";
import { adminDb } from "@/lib/firebase/admin";
import { seccionVisible } from "@/lib/presencia";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ ruta: z.string().max(120).regex(/^\/[\w\-/]*$/) });

/**
 * La app avisa en qué sección está la persona (solo el nombre de la sección, nunca datos) para que la
 * administradora lo vea en Administración. Solo el servidor escribe y lee presencia/{uid}.
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const r = schema.safeParse(await req.json().catch(() => null));
    if (!r.success) throw new HttpError(400, "Ruta inválida.", "VALIDACION");
    const seccion = seccionVisible(r.data.ruta);
    if (!seccion) return NextResponse.json({ ok: true });
    await adminDb().collection("presencia").doc(user.uid).set({ uid: user.uid, seccion, en: Date.now() });
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}
