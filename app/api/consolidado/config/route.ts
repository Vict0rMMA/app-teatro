import { NextResponse } from "next/server";
import { handleError, HttpError, rateLimit, requireSeccion, requireUser } from "@/lib/api";
import { CONFIG_VACIA, configSchema, leerConfig } from "@/lib/consolidado/config";
import { clave } from "@/lib/consolidado/normalizar";
import type { ConfigConsolidado, Dependencia } from "@/lib/consolidado/tipos";
import { adminDb } from "@/lib/firebase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PRIVADO = { "Cache-Control": "private, no-store" };

/**
 * Consolidado: el catálogo de dependencias y las tarifas son COMPARTIDOS entre todas las cuentas con la
 * sección (consolidadoCompartido/dependencias); evento → dependencia, formato de copia y el consentimiento
 * del directorio son de cada cuenta (consolidado/{uid}). Solo el servidor lee y escribe ahí (las reglas no dejan al cliente). Nada de personas.
 */
const compartido = () => adminDb().collection("consolidadoCompartido").doc("dependencias");

export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    await requireSeccion(user, "consolidado");
    const [propio, comun] = await Promise.all([adminDb().collection("consolidado").doc(user.uid).get(), compartido().get()]);
    const cfg = propio.exists ? leerConfig(propio.data()) : CONFIG_VACIA;
    // Quien ya tenía dependencias propias las pasa al catálogo común (una sola vez) y se le limpian.
    if (cfg.dependencias.length) {
      const version = await adminDb().runTransaction(async (tx) => {
        const snap = await tx.get(compartido());
        const actual = leerConfig({ ...cfg, dependencias: snap.data()?.lista ?? [] }).dependencias;
        const v = Number(snap.data()?.version ?? 0) + 1;
        tx.set(compartido(), { lista: unir(cfg.dependencias, actual), version: v, actualizadoEn: Date.now() }, { merge: true });
        return v;
      });
      await adminDb().collection("consolidado").doc(user.uid).set({ dependencias: [] }, { merge: true });
      const lista = leerConfig({ ...cfg, dependencias: (await compartido().get()).data()?.lista ?? [] }).dependencias;
      return NextResponse.json({ ...cfg, ...tarifasComunes((await compartido().get()).data(), cfg), dependencias: lista, versionCatalogo: version }, { headers: PRIVADO });
    }
    const lista = leerConfig({ ...cfg, dependencias: comun.data()?.lista ?? [] }).dependencias;
    return NextResponse.json({ ...cfg, ...tarifasComunes(comun.data(), cfg), dependencias: lista, versionCatalogo: Number(comun.data()?.version ?? 0) }, { headers: PRIVADO });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}

/** Tarifas comunes (si ya hay); si no, las de la cuenta (y esas pasan a ser las comunes al guardar). */
function tarifasComunes(comun: Record<string, unknown> | undefined, cfg: { tarifas: ConfigConsolidado["tarifas"] }) {
  const t = configSchema.shape.tarifas.safeParse(comun?.tarifas);
  return { tarifas: t.success ? t.data : cfg.tarifas };
}

/** Junta dos catálogos: lo que se envía gana para el mismo nombre; lo que otra persona agregó entre tanto se conserva. */
function unir(actual: Dependencia[], enviado: Dependencia[]): Dependencia[] {
  const m = new Map(actual.map((d) => [clave(d.nombre), d]));
  for (const d of enviado) m.set(clave(d.nombre), d);
  return [...m.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

export async function PUT(req: Request) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "consolidado"), rateLimit(user.uid, "consolidado-config", 300, 60 * 60 * 1000)]);
    if (Number(req.headers.get("content-length") ?? 0) > 900_000) throw new HttpError(413, "El catálogo es demasiado grande.", "MUY_GRANDE");
    const cuerpo = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const r = configSchema.safeParse(cuerpo);
    if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? "Datos inválidos.", "VALIDACION");
    const versionBase = Number(cuerpo?.versionCatalogo ?? -1);
    const { dependencias, ...personal } = r.data;

    // Catálogo común: si alguien lo cambió desde que se leyó, se juntan los dos (sin perder lo ajeno).
    const version = await adminDb().runTransaction(async (tx) => {
      const snap = await tx.get(compartido());
      const actual = leerConfig({ ...personal, dependencias: snap.data()?.lista ?? [] }).dependencias;
      const vActual = Number(snap.data()?.version ?? 0);
      const lista = vActual === versionBase ? dependencias : unir(actual, dependencias);
      if (lista.length > 300) throw new HttpError(413, "El catálogo superó 300 dependencias.", "MUY_GRANDE");
      tx.set(compartido(), { lista, tarifas: personal.tarifas, version: vActual + 1, actualizadoEn: Date.now(), actualizadoPor: user.uid });
      return vActual + 1;
    });
    await adminDb()
      .collection("consolidado")
      .doc(user.uid)
      .set({ ...personal, dependencias: [], uid: user.uid, actualizadoEn: Date.now() });
    return NextResponse.json({ ok: true, versionCatalogo: version }, { headers: PRIVADO });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}
