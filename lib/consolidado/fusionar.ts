/**
 * Junta filas de varios archivos sin repetir: misma persona, evento, fecha y horas = un solo registro.
 * Solo compara contra lo que ya estaba (otros archivos); dentro de un mismo archivo no une nada.
 * Si la misma persona en el mismo evento y fecha viene con otras horas u otra cédula, es un conflicto:
 * se conserva la primera y se muestran las dos para elegir.
 */
import { clave, huella } from "./normalizar";
import type { Fila } from "./tipos";

export interface Conflicto {
  id: string;
  /** índice de la fila que quedó en el consolidado */
  indice: number;
  otra: Fila;
  diferencias: Array<"horas" | "cedula">;
}

export interface Fusion {
  filas: Fila[];
  /** filas que ya estaban (repetidas exactas) y no se agregaron */
  repetidas: number;
  conflictos: Conflicto[];
}

const persona = (f: Fila) => [clave(f.nombre), f.fecha, clave(f.evento)].join("|");
const mismasHoras = (a: Fila, b: Fila) => a.inicio === b.inicio && a.final === b.final && (a.horas ?? -1) === (b.horas ?? -1);

/**
 * Agrega `nuevas` a `base`. Las de `base` se conservan tal cual; las nuevas que entran quedan marcadas
 * (`nueva: true`) si `marcar` es verdadero (fusión con un consolidado existente).
 */
export function fusionar(base: Fila[], nuevas: Fila[], opts: { marcar?: boolean; conflictos?: Conflicto[] } = {}): Fusion {
  const filas = [...base];
  const conflictos = [...(opts.conflictos ?? [])];
  const porHuella = new Map<string, number>();
  const porPersona = new Map<string, number>();
  filas.forEach((f, i) => {
    porHuella.set(huella(f), i);
    if (!porPersona.has(persona(f))) porPersona.set(persona(f), i);
  });
  let repetidas = 0;
  for (const n of nuevas) {
    const h = huella(n);
    const igual = porHuella.get(h);
    if (igual != null) {
      const f = filas[igual];
      if (!n.cedula || !f.cedula || n.cedula === f.cedula) {
        // completa la cédula si la que estaba no la tenía
        if (!f.cedula && n.cedula) filas[igual] = { ...f, cedula: n.cedula };
        repetidas++;
        continue;
      }
      conflictos.push({ id: `${n.origen.archivo}:${n.origen.fila}`, indice: igual, otra: n, diferencias: ["cedula"] });
      continue;
    }
    const misma = porPersona.get(persona(n));
    if (misma != null && clave(n.nombre)) {
      const f = filas[misma];
      const dif: Conflicto["diferencias"] = [];
      if (!mismasHoras(f, n)) dif.push("horas");
      if (n.cedula && f.cedula && n.cedula !== f.cedula) dif.push("cedula");
      if (dif.length) {
        conflictos.push({ id: `${n.origen.archivo}:${n.origen.fila}`, indice: misma, otra: n, diferencias: dif });
        continue;
      }
    }
    // Las filas del mismo archivo no se comparan entre sí: sus repetidas las señala la revisión.
    filas.push(opts.marcar ? { ...n, nueva: true } : n);
  }
  return { filas, repetidas, conflictos };
}

/** Resuelve un conflicto quedándose con la otra versión. */
export function elegirOtra(filas: Fila[], c: Conflicto): Fila[] {
  return filas.map((f, i) => (i === c.indice ? { ...c.otra, nueva: f.nueva, corregida: true } : f));
}
