import { adminDb } from "@/lib/firebase/admin";
import { normalize } from "@/lib/format";
import type { Dependencia } from "./schema";

/** Recuerda los datos de la dependencia (sin cédulas ni teléfonos), máximo 40, la más reciente primero. */
export async function recordarDependencia(uid: string, d: Dependencia) {
  const ref = adminDb().collection("opcDependencias").doc(uid);
  await adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const lista: Dependencia[] = Array.isArray(snap.data()?.lista) ? snap.data()!.lista : [];
    const anterior = lista.find((x) => normalize(x.dependencia) === normalize(d.dependencia)) as (Dependencia & { usos?: number }) | undefined;
    const otras = lista.filter((x) => normalize(x.dependencia) !== normalize(d.dependencia));
    // usos: cuántas veces se ha descargado con esta dependencia (para sugerir primero lo más usado).
    const nueva = { dependencia: d.dependencia, centroCostos: d.centroCostos, area: d.area, proyecto: d.proyecto, cuenta: d.cuenta, usos: (anterior?.usos ?? 0) + 1 };
    tx.set(ref, { uid, lista: [nueva, ...otras].slice(0, 40), actualizado: Date.now() });
  });
}
