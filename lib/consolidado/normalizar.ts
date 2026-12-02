/**
 * Lectura tolerante de lo que la gente escribe en el Excel del consolidado: horas en cualquier forma
 * ("8:00AM", "8:00 a.m.", "12.30PM", "11: 00 a. m.", con espacio no separable o como hora real de
 * Excel), fechas reales o en texto, dinero con o sin formato, cédulas con puntos o espacios.
 * Funciones puras: sirven en el navegador, en el servidor y en las pruebas.
 */
import type { Campo, Fila, Labor } from "./tipos";

/** Quita espacios no separables, espacios repetidos y en los extremos. */
export function limpiar(v: unknown): string {
  if (v == null) return "";
  return String(v)
    .replace(/[   \t]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Clave para comparar: sin tildes, sin mayúsculas, sin espacios sobrantes. */
export function clave(v: unknown): string {
  return limpiar(v)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

const pad = (n: number) => String(n).padStart(2, "0");
const aHHMM = (min: number) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
export const minutos = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

export interface HoraLeida {
  hhmm: string;
  /** traía AM/PM escrito */
  conMeridiano: boolean;
  /** "12:00 a. m." escrito tal cual */
  medianoche: boolean;
}

/**
 * Hora de una celda: hora real de Excel (Date o fracción del día) o texto.
 * Devuelve null si no se reconoce.
 */
export function leerHora(v: unknown): HoraLeida | null {
  if (v == null || v === "") return null;
  if (v instanceof Date && !isNaN(v.getTime())) {
    // exceljs entrega las horas como fecha de 1899-12-30 en UTC
    return { hhmm: aHHMM(v.getUTCHours() * 60 + v.getUTCMinutes()), conMeridiano: true, medianoche: false };
  }
  if (typeof v === "number" && isFinite(v)) {
    const frac = v - Math.floor(v);
    const min = Math.round(frac * 24 * 60);
    return { hhmm: aHHMM(min), conMeridiano: true, medianoche: false };
  }
  const t = clave(v).replace(/\s/g, "");
  // 8:00am · 8.00a.m. · 11:00a.m. · 8am · 18:30
  const m = t.match(/^(\d{1,2})(?:[:.h](\d{1,2}))?(a\.?m\.?|p\.?m\.?|m\.?)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (h > 23 || min > 59) return null;
  const mer = m[3]?.replace(/\./g, "");
  let medianoche = false;
  if (mer === "pm" && h < 12) h += 12;
  if (mer === "am" && h === 12) {
    h = 0;
    medianoche = min === 0;
  }
  if (mer === "m" && h === 12) h = 12; // "12 m" = mediodía
  return { hhmm: aHHMM(h * 60 + min), conMeridiano: !!mer, medianoche };
}

/** "18:30" → "6:30 PM" (formato único del consolidado). */
export function hora12(hhmm: string): string {
  if (!/^\d{2}:\d{2}$/.test(hhmm)) return "";
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${pad(m)} ${h >= 12 ? "PM" : "AM"}`;
}

/** Horas entre dos "HH:mm" (si la final es menor, cruza medianoche). */
export function horasEntre(inicio: string, final: string): number {
  let d = minutos(final) - minutos(inicio);
  if (d <= 0) d += 24 * 60;
  return Math.round((d / 60) * 100) / 100;
}

export interface FechaLeida {
  iso: string;
  esTexto: boolean;
}

/** Fecha de una celda: fecha real de Excel, número de serie o texto dd/mm/aaaa · aaaa-mm-dd. */
export function leerFecha(v: unknown): FechaLeida | null {
  if (v == null || v === "") return null;
  const iso = (a: number, m: number, d: number) => {
    const f = new Date(Date.UTC(a, m - 1, d));
    if (f.getUTCFullYear() !== a || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return null;
    return `${a}-${pad(m)}-${pad(d)}`;
  };
  if (v instanceof Date && !isNaN(v.getTime())) {
    const r = iso(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
    return r ? { iso: r, esTexto: false } : null;
  }
  if (typeof v === "number" && isFinite(v) && v > 20000 && v < 80000) {
    const f = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
    const r = iso(f.getUTCFullYear(), f.getUTCMonth() + 1, f.getUTCDate());
    return r ? { iso: r, esTexto: false } : null;
  }
  const t = limpiar(v);
  let m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const a = Number(m[3].length === 2 ? `20${m[3]}` : m[3]);
    const r = iso(a, Number(m[2]), Number(m[1]));
    return r ? { iso: r, esTexto: true } : null;
  }
  m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) {
    const r = iso(Number(m[1]), Number(m[2]), Number(m[3]));
    return r ? { iso: r, esTexto: true } : null;
  }
  return null;
}

/** "2026-10-17" → "17/10/2026". */
export function fechaDMA(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** Dinero o número: 40000 · "$ 40.000" · "40,000" · "40.000,50". */
export function leerNumero(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return isFinite(v) ? v : null;
  let t = limpiar(v).replace(/[$\s]/g, "").replace(/cop/i, "");
  if (!t) return null;
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) t = t.replace(/[.,]/g, "");
  else if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else t = t.replace(/,/g, "");
  const n = Number(t);
  return isFinite(n) ? n : null;
}

/** Cédula: solo dígitos (sin puntos, espacios ni espacios no separables). */
export const soloDigitos = (v: unknown) => limpiar(v).replace(/\D/g, "");

/** Centro de costos con formato único: "29150006 - 202001" → "29150006-202001". */
export function formatoCentro(v: unknown): string {
  const t = limpiar(v).replace(/\s*[-–—_/]\s*/g, "-").replace(/\s+/g, "");
  return t;
}

/** Labor escrita de cualquier forma → Coordinador · Logístico (o null: la revisión la marca). */
export function leerLabor(v: unknown): Labor | null {
  const k = clave(v);
  if (!k) return null;
  if (/^coord/.test(k) || k === "c" || k === "ac") return "Coordinador";
  if (/^log/.test(k) || k === "a" || /acomod/.test(k)) return "Logístico";
  return null;
}

/** Cargo del REGISTRO → labor del consolidado (C y AC = Coordinador, A = Logístico). */
export function laborDeCargo(cargo: string): Labor {
  return cargo === "C" || cargo === "AC" ? "Coordinador" : "Logístico";
}

/** Huella estable de una fila (sin cédula): nombre + fecha + evento + inicio + final. */
export function huella(f: Pick<Fila, "nombre" | "fecha" | "evento" | "inicio" | "final">): string {
  const s = [clave(f.nombre), f.fecha, clave(f.evento), f.inicio, f.final].join("|");
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(36);
}

/** Variantes con que la gente titula cada columna. */
const SINONIMOS: Record<Campo, string[]> = {
  nombre: ["nombre", "nombre completo", "nombres", "nombre y apellidos", "persona"],
  cedula: ["cedula", "cc", "documento", "identificacion", "c.c", "numero de documento", "cedula de ciudadania"],
  dependencia: ["facultad/dependencia", "facultad / dependencia", "facultad", "dependencia", "facultad o dependencia", "area"],
  fecha: ["fecha", "fecha del evento", "dia"],
  evento: ["evento", "nombre del evento", "actividad"],
  labor: ["labor realizada", "labor", "cargo", "rol", "funcion"],
  inicio: ["hora inicio", "hora de inicio", "inicio", "llegada", "hora llegada", "hora de llegada", "entrada"],
  final: ["hora final", "hora fin", "hora de salida", "salida", "hora salida", "fin", "hora finalizacion"],
  horas: ["horas totales trabajadas", "horas totales", "horas trabajadas", "horas", "total horas", "total, horas"],
  valorHora: ["valor hora", "valor por hora", "tarifa"],
  total: ["total a pagar por evento", "total a pagar", "total", "valor pagado", "valor", "valor total"],
  centroCostos: ["centro de costos", "centro de costo", "centro costos", "c. costos", "ccostos"],
  cuenta: ["cuenta", "cuenta contable"],
  proyecto: ["proyecto"],
};

/** Encabezados de una fila → campo por columna (null = columna desconocida). */
export function mapearColumnas(encabezados: unknown[]): Array<Campo | null> {
  const usados = new Set<Campo>();
  const out = encabezados.map((e) => {
    const k = clave(e).replace(/\s*\/\s*/g, "/");
    if (!k) return null;
    for (const campo of Object.keys(SINONIMOS) as Campo[]) {
      if (usados.has(campo)) continue;
      if (SINONIMOS[campo].some((s) => s === k)) {
        usados.add(campo);
        return campo;
      }
    }
    return null;
  });
  // Segunda pasada: coincidencias parciales para lo que quedó sin mapear ("Valor hora ($)").
  return out.map((c, i) => {
    if (c) return c;
    const k = clave(encabezados[i]);
    if (!k) return null;
    for (const campo of Object.keys(SINONIMOS) as Campo[]) {
      if (usados.has(campo)) continue;
      if (SINONIMOS[campo].some((s) => s.length > 3 && k.startsWith(s))) {
        usados.add(campo);
        return campo;
      }
    }
    return null;
  });
}

/** Fila sin cédula (para el borrador del equipo: las cédulas no se guardan en ningún lado). */
export function sinCedula<T extends Fila>(f: T): T {
  const crudo = f.crudo ? { ...f.crudo } : undefined;
  if (crudo) delete crudo.cedula;
  return { ...f, cedula: "", ...(crudo ? { crudo } : {}) };
}
