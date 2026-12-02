/**
 * Formato con que se copian las filas para pegarlas en el Excel de cada quien: cómo escriben las horas
 * ("6:00 a.m." o "6:00 AM") y la plata ("$10,000", "$10.000" o "10000"). Se puede sacar de una fila
 * pegada de su propio Excel. Solo se guarda el estilo, nunca datos de personas.
 */
import { limpiar } from "./normalizar";

export type EstiloHora = "a.m." | "AM";
export type EstiloDinero = "coma" | "punto" | "simple";

export interface FormatoCopia {
  hora: EstiloHora;
  dinero: EstiloDinero;
}

/** Como lo tiene el consolidado compartido: "6:00 a.m." y "$10,000". */
export const FORMATO_POR_DEFECTO: FormatoCopia = { hora: "a.m.", dinero: "coma" };

/** "18:30" → "6:30 p.m." o "6:30 PM". */
export function horaEnFormato(hhmm: string, estilo: EstiloHora): string {
  if (!/^\d{2}:\d{2}$/.test(hhmm)) return "";
  const [h, m] = hhmm.split(":").map(Number);
  const base = `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")}`;
  const pm = h >= 12;
  return estilo === "a.m." ? `${base} ${pm ? "p.m." : "a.m."}` : `${base} ${pm ? "PM" : "AM"}`;
}

/** 80000 → "$80,000" · "$80.000" · "80000". */
export function dineroEnFormato(n: number | null, estilo: EstiloDinero): string {
  if (n == null) return "";
  const r = Math.round(n);
  if (estilo === "simple") return String(r);
  const miles = String(r).replace(/\B(?=(\d{3})+(?!\d))/g, estilo === "coma" ? "," : ".");
  return `$${miles}`;
}

/**
 * Formato de una fila pegada del Excel (celdas separadas por tabulador): mira cómo vienen las horas y
 * la plata. Lo que no se reconozca queda como está en `base`.
 */
export function detectarFormato(fila: string, base: FormatoCopia = FORMATO_POR_DEFECTO): { formato: FormatoCopia; reconocido: string[] } {
  const celdas = fila.split(/\t|\s{2,}/).map(limpiar).filter(Boolean);
  const out = { ...base };
  const reconocido: string[] = [];
  const hora = celdas.find((c) => /^\d{1,2}[:.]\d{2}\s*(a\.?\s?m\.?|p\.?\s?m\.?)$/i.test(c));
  if (hora) {
    out.hora = /[ap]\.\s?m\./i.test(hora) || /[ap]\s?m\./i.test(hora) ? "a.m." : "AM";
    reconocido.push(`horas como "${horaEnFormato("06:00", out.hora)}"`);
  }
  const plata = celdas.find((c) => /^\$/.test(c)) ?? celdas.find((c) => /^\d{1,3}([.,]\d{3})+$/.test(c));
  if (plata) {
    const sinSimbolo = plata.replace(/^\$\s*/, "");
    out.dinero = /,\d{3}(?!\d)/.test(sinSimbolo) ? "coma" : /\.\d{3}(?!\d)/.test(sinSimbolo) ? "punto" : "simple";
    reconocido.push(`plata como "${dineroEnFormato(10000, out.dinero)}"`);
  }
  return { formato: out, reconocido };
}
