/**
 * Completa el "FORMATO DE REGISTRO DE PERSONAL LOGÍSTICO" escrito a mano: cálculo y plan de qué se
 * escribe en CARGO, LLEGADA, SALIDA, TOTAL HORAS, VALOR PAGADO y la fila Total. La escritura sobre el
 * PDF está en escribir.ts (se carga solo al descargar).
 */
import { diffHoras } from "../format";
import { fromMin, HORAS_BASE, toMin } from "../registro/calculo";
import type { Rect } from "./cuadricula";

/** C = coordinador, AC = apoyo, A = acomodador, G = coordinadora general (se anota "A" con las horas de C). */
export type Rol = "A" | "AC" | "C" | "G";

export interface Opciones {
  /** hora de citación "HH:mm" (llegada de los A); si falta, la base sale de Ajustes */
  citacion: string | null;
  /** salida común "HH:mm" */
  salida: string;
  valorHora: number;
  extras: { ac: number; c: number };
  /** horas base si no hay citación */
  baseSinCitacion?: number;
}

export interface Valores {
  cargo: string;
  llegada: string;
  salida: string;
  horas: string;
  valor: string;
  horasNum: number;
  valorNum: number;
}

/** "18:30" → "6:30 pm" (como se escribe en la planilla). */
export function horaPlanilla(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "pm" : "am"}`;
}

/** 40000 → "40.000" (sin $, como en la planilla). */
export const pesosPlanilla = (n: number) => Math.round(n).toLocaleString("es-CO");

/** 4 → "4"; 4.5 → "4,5". */
export const horasPlanilla = (h: number) => (Number.isInteger(h) ? String(h) : String(Math.round(h * 100) / 100).replace(".", ","));

/** Horas de los acomodadores: de la citación a la salida; si no hay citación, las de Ajustes. */
export function horasBase(o: Opciones): number {
  const d = o.citacion ? diffHoras(o.citacion, o.salida) : null;
  return d != null && d > 0 ? d : o.baseSinCitacion ?? HORAS_BASE;
}

export function valoresFila(rol: Rol, o: Opciones, horasManual?: number | null): Valores {
  const base = horasBase(o);
  const porRol = rol === "C" || rol === "G" ? base + o.extras.c : rol === "AC" ? base + o.extras.ac : base;
  const horas = horasManual != null && horasManual > 0 ? horasManual : porRol;
  const valor = horas * o.valorHora;
  return {
    cargo: rol === "G" ? "A" : rol,
    llegada: horaPlanilla(fromMin(toMin(o.salida) - horas * 60)),
    salida: horaPlanilla(o.salida),
    horas: horasPlanilla(horas),
    valor: pesosPlanilla(valor),
    horasNum: horas,
    valorNum: valor,
  };
}

// ---------------------------------------------------------------------------
// Plan: qué se escribe y dónde (coordenadas en píxeles de la imagen de cada página)

export interface Trazo {
  pagina: number;
  celda: Rect;
  texto: string;
  /** misma pluma = misma letra y tinta (una por fila) */
  pluma: number;
  /** escribir desde el borde izquierdo (sobre una línea de formulario) en vez de centrado */
  izquierda?: boolean;
  /** tamaño de la letra como fracción del alto de la celda (por defecto 0,55) */
  escala?: number;
  /** antes de escribir, se tapa con blanco este rectángulo (corregir algo ya escrito; nunca una firma) */
  tapar?: Rect;
  /** en vez de texto, una imagen PNG (la firma propia de la cuenta), ajustada a la celda y apoyada abajo */
  imagen?: Uint8Array;
  /** Firma autorizada del personal: centrada, con un giro leve y margen interno. */
  firmaPersonal?: boolean;
}

/** Fila del REGISTRO del coordinador (lo que devuelve /api/parse; sin cédula ni teléfono). */
export interface PersonaRegistro {
  nombre: string;
  cargo: "C" | "AC" | "A" | "";
  llegada: string | null;
  salida: string | null;
  horas: number | null;
  valor: number | null;
}

/**
 * Valores tal como están en el REGISTRO del coordinador. Lo que falte se completa con la regla
 * (horas por cargo, llegada = salida − horas, valor = horas × valor hora).
 */
export function valoresDeRegistro(p: PersonaRegistro, o: Opciones): Valores {
  const salida = p.salida ?? o.salida;
  const regla = valoresFila(p.cargo === "C" ? "C" : p.cargo === "AC" ? "AC" : "A", { ...o, salida });
  const horas = p.horas != null && p.horas > 0 ? p.horas : p.llegada ? diffHoras(p.llegada, salida) ?? regla.horasNum : regla.horasNum;
  const valor = p.valor != null && p.valor > 0 ? p.valor : horas * o.valorHora;
  return {
    cargo: p.cargo || "A",
    llegada: horaPlanilla(p.llegada ?? fromMin(toMin(salida) - horas * 60)),
    salida: horaPlanilla(salida),
    horas: horasPlanilla(horas),
    valor: pesosPlanilla(valor),
    horasNum: horas,
    valorNum: valor,
  };
}

export interface FilaElegida {
  pagina: number;
  celdas: Record<"cargo" | "llegada" | "salida" | "horas" | "valor", Rect>;
  rol: Rol;
  horasManual?: number | null;
  /** si la fila está emparejada con el REGISTRO, sus valores exactos */
  valores?: Valores;
}

export interface CeldaTotal {
  pagina: number;
  horas: Rect;
  valor: Rect;
}

export function planificar(filas: FilaElegida[], total: CeldaTotal | null, o: Opciones) {
  const trazos: Trazo[] = [];
  let horas = 0;
  let valor = 0;
  filas.forEach((f, i) => {
    const v = f.valores ?? valoresFila(f.rol, o, f.horasManual);
    horas += v.horasNum;
    valor += v.valorNum;
    for (const c of ["cargo", "llegada", "salida", "horas", "valor"] as const) trazos.push({ pagina: f.pagina, celda: f.celdas[c], texto: v[c], pluma: i });
  });
  if (total && filas.length) {
    // Como en la planilla: "Total" en la columna de horas y la suma en la de valor.
    trazos.push({ pagina: total.pagina, celda: total.horas, texto: "Total", pluma: filas.length });
    trazos.push({ pagina: total.pagina, celda: total.valor, texto: pesosPlanilla(valor), pluma: filas.length });
  }
  return { trazos, totalHoras: horas, totalValor: valor };
}

export interface PaginaGeo {
  /** píxel de la imagen de la página → punto PDF (respeta rotación y mediabox) */
  aPdf: (x: number, y: number) => [number, number];
  /** píxeles de la imagen por punto PDF */
  pxPorPt: number;
}
