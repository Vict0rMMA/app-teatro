/**
 * Historial de hojas: lo que se completó en Planilla Teatro, OPC y SLYA, para consultarlo después.
 * Solo datos del trabajo (evento, horas, valores, nombres). NUNCA cédulas, teléfonos ni la hoja firmada:
 * el esquema no los acepta (zod descarta cualquier campo que no esté aquí).
 */
import { z } from "zod";

const texto = (max: number) => z.string().trim().max(max);
const hora = z.string().regex(/^(\d{2}:\d{2})?$/);
const fecha = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/);
const numero = z.number().finite().min(0).max(100_000_000).nullable();

export const TIPOS_HOJA = ["teatro", "opc", "slya"] as const;
export type TipoHoja = (typeof TIPOS_HOJA)[number];
export const NOMBRE_TIPO: Record<TipoHoja, string> = {
  teatro: "Planilla Teatro",
  opc: "Planilla OPC",
  slya: "Planilla SLYA",
};

export const filaHojaSchema = z.object({
  nombre: texto(80),
  cargo: texto(4).optional(),
  // Tal como se escribió en la hoja ("6:30 pm" o "18:30"): solo para consultar.
  llegada: texto(16),
  salida: texto(16),
  horas: numero,
  valor: numero,
});

export const eventoSlyaSchema = z.object({
  evento: texto(120),
  fecha,
  llegada: hora,
  salida: hora,
  horas: numero,
  valor: numero,
});

/** Firma que la persona hizo en el equipo para ESTA hoja (PNG en base64, ≤ 150 KB). Nunca se usa en otra hoja. */
export const firmaHojaSchema = z.object({
  /** fila en la hoja (página × 1000 + N°) */
  fila: z.number().int().min(1).max(100_000),
  nombre: texto(80),
  png: z.string().max(210_000, "La firma es demasiado grande.").regex(/^[A-Za-z0-9+/=]+$/, "Firma inválida."),
});

/** ¿Es un PNG de verdad? (los 8 bytes de su firma) */
export function esPng(bytes: Uint8Array): boolean {
  const cab = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return bytes.length > 8 && cab.every((b, i) => bytes[i] === b);
}

export const hojaSchema = z.object({
  tipo: z.enum(TIPOS_HOJA),
  /** identifica la hoja en este equipo: descargar la misma hoja otra vez actualiza la entrada */
  clave: texto(200).min(1),
  evento: texto(120),
  fecha,
  dependencia: texto(120),
  centroCostos: texto(40),
  area: texto(40),
  proyecto: texto(40),
  cuenta: texto(40),
  coordinador: texto(80),
  personas: z.array(filaHojaSchema).max(200),
  /** SLYA: sus eventos (con esto se puede volver a descargar) */
  eventos: z.array(eventoSlyaSchema).max(60),
  totalHoras: z.number().finite().min(0).max(100_000),
  totalValor: z.number().finite().min(0).max(1_000_000_000),
  /** firmas hechas en el equipo para esta hoja: se guardan aparte (hojas/{id}/firmas) */
  firmas: z.array(firmaHojaSchema).max(60).optional(),
});

export type Hoja = z.infer<typeof hojaSchema>;
export type HojaGuardada = Hoja & {
  id: string;
  actualizado: number;
  creado: number;
  /** cuántas personas firmaron en el equipo esta hoja */
  firmasEquipo?: number;
};

/** Id del documento: la misma hoja (misma clave) en la misma cuenta = el mismo registro. */
export function idHoja(uid: string, tipo: TipoHoja, clave: string): string {
  let h = 2166136261;
  for (const ch of `${tipo}|${clave}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `${uid}_${tipo}_${h.toString(36)}`;
}
