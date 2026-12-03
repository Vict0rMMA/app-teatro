/**
 * Directorio de personas (nombre + cédula, y celular si se escribe) para autollenar el consolidado. Solo con
 * permiso, con consentimiento y el interruptor encendido. Nunca firmas. Funciones puras.
 */
import { z } from "zod";
import { similitud } from "../general/emparejar";
import { clave, limpiar } from "./normalizar";
import type { Fila } from "./tipos";

export interface Persona {
  id: string;
  nombre: string;
  cedula: string;
  /** opcional: solo si se escribe */
  celular?: string;
}

export const MAX_PERSONAS = 5000;

export const personaSchema = z.object({
  nombre: z.string().trim().min(3, "Falta el nombre.").max(120),
  cedula: z.string().regex(/^\d{6,11}$/, "La cédula debe tener de 6 a 11 dígitos, solo números."),
  celular: z
    .string()
    .regex(/^(\d{7,12})?$/, "El celular debe tener de 7 a 12 dígitos.")
    .optional(),
});

/** Nombre para comparar: sin tildes, sin mayúsculas, sin espacios sobrantes (también invisibles). */
export const nombreNorm = (v: string) => clave(v);

/** Id estable del documento: el nombre normalizado. */
export const idPersona = (nombre: string) =>
  nombreNorm(nombre)
    .replace(/[^a-z0-9ñ]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 120) || "sin-nombre";

/** •••••1930 */
export const enmascarar = (c: string) => (c ? `•••••${c.slice(-4)}` : "");

/** Cédula válida para guardar: solo dígitos, de 6 a 11, sin ceros de relleno. */
export const cedulaGuardable = (c: string) => /^\d{6,11}$/.test(c) && !/^0{2,}/.test(c);

export interface Coincidencia {
  persona: Persona;
  /** exacta = mismo nombre normalizado; parecida = similitud alta */
  tipo: "exacta" | "parecida";
}

/** La persona guardada que corresponde a un nombre (exacta primero; si no, la más parecida y muy alta). */
export function buscarPersona(nombre: string, personas: Persona[]): Coincidencia | null {
  const n = nombreNorm(nombre);
  if (!n) return null;
  const exacta = personas.find((p) => nombreNorm(p.nombre) === n);
  if (exacta) return { persona: exacta, tipo: "exacta" };
  let mejor: { p: Persona; s: number } | null = null;
  for (const p of personas) {
    const s = similitud(nombre, p.nombre);
    if (!mejor || s > mejor.s) mejor = { p, s };
  }
  return mejor && mejor.s >= 0.82 ? { persona: mejor.p, tipo: "parecida" } : null;
}

export interface Conflicto {
  nombre: string;
  guardada: string;
  nueva: string;
}

/**
 * Aprendizaje: qué guardar de unas filas. Nuevas = nombre que no estaba; iguales = ya guardadas;
 * conflictos = mismo nombre con otra cédula (no se sobrescribe: la persona elige).
 */
export function aprender(filas: Pick<Fila, "nombre" | "cedula">[], personas: Persona[]): { nuevas: Array<{ nombre: string; cedula: string }>; conflictos: Conflicto[] } {
  const porNombre = new Map(personas.map((p) => [nombreNorm(p.nombre), p]));
  const nuevas = new Map<string, { nombre: string; cedula: string }>();
  const conflictos = new Map<string, Conflicto>();
  for (const f of filas) {
    const nombre = limpiar(f.nombre);
    if (!nombre || !cedulaGuardable(f.cedula)) continue;
    const k = nombreNorm(nombre);
    const ya = porNombre.get(k);
    if (!ya) nuevas.set(k, { nombre, cedula: f.cedula });
    else if (ya.cedula !== f.cedula) conflictos.set(k, { nombre: ya.nombre, guardada: ya.cedula, nueva: f.cedula });
  }
  return { nuevas: [...nuevas.values()], conflictos: [...conflictos.values()] };
}

/** Cambios de "Autollenar coincidencias exactas": índice de fila → cédula guardada. */
export function autollenarExactas(filas: Fila[], personas: Persona[]): Array<{ indice: number; nombre: string; cedula: string }> {
  const porNombre = new Map(personas.map((p) => [nombreNorm(p.nombre), p]));
  return filas.flatMap((f, indice) => {
    if (f.cedula) return [];
    const p = porNombre.get(nombreNorm(f.nombre));
    return p ? [{ indice, nombre: p.nombre, cedula: p.cedula }] : [];
  });
}
