/**
 * Lee cualquier Excel o CSV con columnas del consolidado: el paquete que exporta la app, la plantilla
 * llenada a mano, un consolidado del mes o un archivo con las columnas renombradas o en otro orden.
 * Tolera la fila de título del mes, filtros, columnas de más, filas vacías y la fila de TOTAL.
 * Corre en el navegador (los archivos no salen del equipo) y en las pruebas.
 */
import { clave, leerFecha, leerHora, leerNumero, limpiar, mapearColumnas, soloDigitos } from "./normalizar";
import type { Campo, Fila } from "./tipos";

export const MAX_FILAS = 20_000;

export class LecturaError extends Error {}

type Celda = unknown;

/** Valor plano de una celda de exceljs (fórmulas, texto enriquecido, hipervínculos). */
export function valorCelda(v: unknown): Celda {
  if (v == null) return null;
  if (v instanceof Date || typeof v !== "object") return v;
  const o = v as Record<string, unknown>;
  if ("result" in o) return valorCelda(o.result);
  if (Array.isArray(o.richText)) return (o.richText as Array<{ text: string }>).map((t) => t.text).join("");
  if ("text" in o) return valorCelda(o.text);
  if ("error" in o) return null;
  return String(v);
}

/** CSV con coma o punto y coma, comillas dobles y saltos de línea dentro de comillas. */
export function leerCsv(texto: string): string[][] {
  const t = texto.replace(/^﻿/, "");
  const primera = t.split(/\r?\n/, 1)[0] ?? "";
  const sep = (primera.match(/;/g)?.length ?? 0) > (primera.match(/,/g)?.length ?? 0) ? ";" : primera.includes("\t") ? "\t" : ",";
  const filas: string[][] = [];
  let fila: string[] = [];
  let campo = "";
  let comillas = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (comillas) {
      if (c === '"' && t[i + 1] === '"') {
        campo += '"';
        i++;
      } else if (c === '"') comillas = false;
      else campo += c;
    } else if (c === '"') comillas = true;
    else if (c === sep) {
      fila.push(campo);
      campo = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      fila.push(campo);
      filas.push(fila);
      fila = [];
      campo = "";
    } else campo += c;
  }
  if (campo || fila.length) {
    fila.push(campo);
    filas.push(fila);
  }
  return filas;
}

/** Fila de encabezados: la que más columnas del consolidado reconoce entre las primeras 20. */
function buscarEncabezado(tabla: Celda[][]) {
  let mejor = { fila: -1, mapa: [] as Array<Campo | null>, n: 0 };
  for (let r = 0; r < Math.min(20, tabla.length); r++) {
    const mapa = mapearColumnas(tabla[r] ?? []);
    const n = mapa.filter(Boolean).length;
    if (n > mejor.n) mejor = { fila: r, mapa, n };
  }
  return mejor.n >= 3 && mejor.mapa.includes("nombre") ? mejor : null;
}

const texto = (v: Celda) => (v instanceof Date ? v.toISOString() : limpiar(v));

/** Tabla (filas × celdas) → filas del consolidado. `desde` = número de la primera fila (1 en Excel). */
export function filasDeTabla(tabla: Celda[][], archivo: string): { filas: Fila[]; columnas: Campo[]; ignoradas: number } {
  const enc = buscarEncabezado(tabla);
  if (!enc) throw new LecturaError("No se encontraron las columnas del consolidado (al menos NOMBRE y otras dos).");
  const filas: Fila[] = [];
  let vacias = 0;
  let ignoradas = 0;
  let ultimoBloque = -1;
  for (let r = enc.fila + 1; r < tabla.length; r++) {
    const celdas = tabla[r] ?? [];
    const v: Partial<Record<Campo, Celda>> = {};
    enc.mapa.forEach((c, j) => {
      if (c) v[c] = celdas[j];
    });
    const conAlgo = Object.values(v).some((x) => texto(x) !== "");
    if (!conAlgo) {
      vacias++;
      continue;
    }
    // fila de TOTAL o subtotal: no es una persona
    const primera = celdas.map(texto).find((x) => x !== "") ?? "";
    if (/^(sub)?total\b/i.test(clave(primera)) || (!texto(v.nombre) && !texto(v.cedula) && !texto(v.evento))) {
      ignoradas++;
      continue;
    }
    if (filas.length >= MAX_FILAS) throw new LecturaError(`El archivo tiene más de ${MAX_FILAS.toLocaleString("es-CO")} filas.`);
    const crudo: Partial<Record<Campo, string>> = {};
    const f: Fila = {
      nombre: texto(v.nombre),
      cedula: "",
      dependencia: texto(v.dependencia),
      fecha: "",
      evento: texto(v.evento),
      labor: texto(v.labor),
      inicio: "",
      final: "",
      horas: null,
      valorHora: null,
      total: null,
      centroCostos: texto(v.centroCostos),
      cuenta: texto(v.cuenta),
      proyecto: texto(v.proyecto),
      origen: { archivo, fila: r + 1 },
      crudo,
    };
    // los textos se guardan tal cual vinieron (sin recortar) para avisar espacios de más
    for (const c of ["nombre", "dependencia", "evento", "labor"] as const) {
      const raw = v[c];
      if (typeof raw === "string" && raw.replace(/ /g, " ") !== limpiar(raw) && limpiar(raw)) f[c] = raw.replace(/ /g, " ");
    }
    if (typeof v.centroCostos === "number") f.centroCostos = String(v.centroCostos);
    // cédula: solo dígitos; el original si traía puntos o espacios
    const ced = v.cedula == null ? "" : typeof v.cedula === "number" ? String(Math.round(v.cedula)) : String(v.cedula);
    f.cedula = soloDigitos(ced);
    if (ced && ced !== f.cedula) crudo.cedula = ced;
    // fecha
    if (texto(v.fecha)) {
      const fl = leerFecha(v.fecha);
      if (fl) {
        f.fecha = fl.iso;
        f.fechaTexto = fl.esTexto;
        if (fl.esTexto) crudo.fecha = texto(v.fecha);
      } else crudo.fecha = texto(v.fecha);
    }
    // horas
    for (const c of ["inicio", "final"] as const) {
      if (!texto(v[c])) continue;
      const h = leerHora(v[c]);
      if (!h) {
        crudo[c] = texto(v[c]);
        continue;
      }
      f[c] = h.hhmm;
      if (typeof v[c] === "string") crudo[c] = limpiar(v[c]);
      if (c === "final" && h.medianoche) f.medianoche = true;
      if (!h.conMeridiano) f.sinMeridiano = true;
    }
    // números
    for (const c of ["horas", "valorHora", "total"] as const) {
      const raw = v[c];
      if (raw == null || texto(raw) === "") continue;
      const n = leerNumero(raw);
      if (n == null) {
        crudo[c] = texto(raw);
        continue;
      }
      f[c] = n;
      if (c !== "horas" && typeof raw === "string") crudo[c] = limpiar(raw);
    }
    // cuenta y proyecto de Excel como número
    for (const c of ["cuenta", "proyecto"] as const) if (typeof v[c] === "number") f[c] = String(Math.round(v[c] as number));
    if (vacias > 0 && filas.length > 0) ultimoBloque = filas.length;
    vacias = 0;
    filas.push(f);
  }
  // Filas sueltas al final, separadas del resto por filas vacías: fuera de lugar.
  if (ultimoBloque >= 3 && filas.length - ultimoBloque <= 3) for (let i = ultimoBloque; i < filas.length; i++) filas[i].aparte = true;
  return { filas, columnas: enc.mapa.filter((c): c is Campo => !!c), ignoradas };
}

/** Lee un .xlsx (todas las hojas visibles con columnas del consolidado) o un .csv. */
export async function leerArchivoTabla(nombre: string, datos: ArrayBuffer): Promise<{ filas: Fila[]; columnas: Campo[]; hojas: string[]; meta: boolean }> {
  if (/\.csv$/i.test(nombre)) {
    const txt = new TextDecoder("utf-8").decode(datos);
    const r = filasDeTabla(leerCsv(txt), nombre);
    return { ...r, hojas: ["CSV"], meta: false };
  }
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(datos);
  } catch {
    throw new LecturaError("No se pudo abrir el Excel. Guárdalo como .xlsx e inténtalo de nuevo.");
  }
  const filas: Fila[] = [];
  const columnas = new Set<Campo>();
  const hojas: string[] = [];
  let meta = false;
  let ultimoError: unknown = null;
  for (const ws of wb.worksheets) {
    if (ws.name === "_meta") {
      meta = true;
      continue;
    }
    if (ws.state !== "visible" || /^(resumen|informe|listas)$/i.test(ws.name)) continue;
    const tabla: Celda[][] = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const vals = (row.values as unknown[]).slice(1).map(valorCelda);
      tabla[n - 1] = vals;
    });
    for (let i = 0; i < tabla.length; i++) tabla[i] ??= [];
    try {
      const r = filasDeTabla(tabla, wb.worksheets.length > 1 ? `${nombre} · ${ws.name}` : nombre);
      filas.push(...r.filas);
      r.columnas.forEach((c) => columnas.add(c));
      hojas.push(ws.name);
    } catch (e) {
      ultimoError = e;
    }
    if (filas.length > MAX_FILAS) throw new LecturaError(`El archivo tiene más de ${MAX_FILAS.toLocaleString("es-CO")} filas.`);
  }
  if (!hojas.length) throw ultimoError instanceof Error ? ultimoError : new LecturaError("El Excel no tiene hojas con las columnas del consolidado.");
  return { filas, columnas: [...columnas], hojas, meta };
}
