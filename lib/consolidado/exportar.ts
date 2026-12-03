/**
 * Excel del consolidado: general (14 columnas), por dependencia (hoja "Resumen" + una hoja por
 * dependencia con subtotales), ZIP con un archivo por dependencia, TSV para pegar y el informe de
 * la revisión. Formatos únicos: fecha dd/mm/aaaa, hora h:mm AM/PM y pesos.
 * exceljs y jszip se cargan solo al exportar.
 */
import type ExcelJS from "exceljs";
import { agruparDependencias, resumen } from "./armar";
import { dineroEnFormato, FORMATO_POR_DEFECTO, horaEnFormato, type FormatoCopia } from "./formato";
import { clave, fechaDMA, hora12, leerLabor, limpiar, minutos } from "./normalizar";
import { COLUMNAS, type Fila, type Hallazgo } from "./tipos";

const ROJO = "FFC8201A";
const BORDE = "FFD4D4D8";
const NUEVA = "FFE6F0FA";
const CORREGIDA = "FFFDE8E7";
// Anchos para que se lean los títulos con el botón del filtro y la dependencia completa.
const ANCHOS = [34, 15, 54, 13, 36, 18, 14, 14, 15, 13, 17, 19, 14, 13];
/** Horas: 8 o 4,5 (sin la coma sobrante de "8,"). */
const FMT_HORAS = "General";
const FMT_PESOS = '"$"#,##0';
const FMT_HORA = "h:mm AM/PM";
const FMT_FECHA = "dd/mm/yyyy";

const MESES = ["ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO", "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE"];

/** Mes más frecuente de las filas: "OCTUBRE 2026". */
export function mesDe(filas: Fila[]): string {
  const m = new Map<string, number>();
  for (const f of filas) if (f.fecha) m.set(f.fecha.slice(0, 7), (m.get(f.fecha.slice(0, 7)) ?? 0) + 1);
  const top = [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!top) return "";
  const [a, mes] = top.split("-").map(Number);
  return `${MESES[mes - 1]} ${a}`;
}

/** Orden del consolidado: fecha, evento, labor (coordinación primero) y nombre. */
export function ordenar(filas: Fila[]): Fila[] {
  const rango = (f: Fila) => ({ Coordinador: 0, Logístico: 1 })[leerLabor(f.labor) ?? "Logístico"];
  return [...filas].sort(
    (a, b) =>
      a.fecha.localeCompare(b.fecha) ||
      clave(a.evento).localeCompare(clave(b.evento)) ||
      rango(a) - rango(b) ||
      clave(a.nombre).localeCompare(clave(b.nombre)),
  );
}

const fechaExcel = (iso: string) => (iso ? new Date(`${iso}T00:00:00Z`) : null);
const horaExcel = (hhmm: string) => (hhmm ? minutos(hhmm) / (24 * 60) : null);

/** Valores de una fila en el orden de las 14 columnas (para Excel). */
function valores(f: Fila): ExcelJS.CellValue[] {
  return [
    limpiar(f.nombre),
    f.cedula || null,
    limpiar(f.dependencia),
    fechaExcel(f.fecha) ?? f.crudo?.fecha ?? null,
    limpiar(f.evento),
    leerLabor(f.labor) ?? limpiar(f.labor),
    horaExcel(f.inicio) ?? f.crudo?.inicio ?? null,
    horaExcel(f.final) ?? f.crudo?.final ?? null,
    f.horas,
    f.valorHora,
    f.total,
    f.centroCostos,
    f.cuenta,
    f.proyecto,
  ];
}

function hojaConsolidado(wb: ExcelJS.Workbook, nombre: string, titulo: string, filas: Fila[], subtotal: boolean) {
  const ws = wb.addWorksheet(nombre, { views: [{ state: "frozen", ySplit: 2 }], pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = ANCHOS.map((width) => ({ width }));
  ws.mergeCells(1, 1, 1, COLUMNAS.length);
  const t = ws.getCell(1, 1);
  t.value = titulo;
  t.font = { name: "Arial", size: 13, bold: true, color: { argb: ROJO } };
  ws.getRow(1).height = 22;
  const enc = ws.getRow(2);
  COLUMNAS.forEach((c, j) => {
    const cell = enc.getCell(j + 1);
    cell.value = c;
    cell.font = { name: "Arial", size: 9, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ROJO } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });
  enc.height = 44;
  ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: COLUMNAS.length } };
  filas.forEach((f, i) => {
    const row = ws.getRow(3 + i);
    row.values = valores(f);
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.font = { name: "Arial", size: 10 };
      cell.border = { bottom: { style: "thin", color: { argb: BORDE } } };
      if (col === 2 || col >= 12) cell.numFmt = "@"; // cédula y códigos como texto: no pierden ceros
      if ([2, 4, 6, 7, 8, 9, 12, 13, 14].includes(col)) cell.alignment = { horizontal: col === 6 ? "left" : "center", vertical: "middle" };
      else cell.alignment = { vertical: "middle" };
      if (col === 4 && cell.value instanceof Date) cell.numFmt = FMT_FECHA;
      if ((col === 7 || col === 8) && typeof cell.value === "number") cell.numFmt = FMT_HORA;
      if (col === 9) cell.numFmt = FMT_HORAS;
      if (col === 10 || col === 11) cell.numFmt = FMT_PESOS;
      if (f.corregida || f.nueva) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: f.corregida ? CORREGIDA : NUEVA } };
    });
  });
  // Sin fila de SUBTOTAL: la hoja queda solo con las personas, lista para copiar (los totales van en "Resumen").
  if (subtotal && filas.length && false) {
    const r = 3 + filas.length;
    const row = ws.getRow(r);
    row.getCell(1).value = "SUBTOTAL";
    row.getCell(9).value = { formula: `SUM(I3:I${r - 1})`, result: Math.round(filas.reduce((s, f) => s + (f.horas ?? 0), 0) * 100) / 100 };
    row.getCell(11).value = { formula: `SUM(K3:K${r - 1})`, result: filas.reduce((s, f) => s + (f.total ?? 0), 0) };
    row.getCell(9).numFmt = FMT_HORAS;
    row.getCell(11).numFmt = FMT_PESOS;
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.font = { name: "Arial", size: 10, bold: true };
      cell.border = { top: { style: "thin", color: { argb: "FF18181B" } } };
    });
  }
  return ws;
}

async function libro() {
  const { default: Excel } = await import("exceljs");
  const wb = new Excel.Workbook();
  wb.creator = "Planillas Teatro";
  return wb;
}

const aBytes = async (wb: ExcelJS.Workbook) => new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);

/** Consolidado general: una hoja con las 14 columnas. Nuevas en azul claro, corregidas en rojo claro. */
export async function excelGeneral(filas: Fila[]): Promise<Uint8Array> {
  const wb = await libro();
  hojaConsolidado(wb, "Consolidado", `CONSOLIDADO ${mesDe(filas)}`.trim(), ordenar(filas), false);
  return aBytes(wb);
}

/** Nombre de hoja válido en Excel: ≤31 caracteres, sin : \ / ? * [ ] y sin repetir. */
export function nombreHoja(nombre: string, usados: Set<string>): string {
  const base = (limpiar(nombre).replace(/[:\\/?*[\]]/g, " ").replace(/\s+/g, " ").replace(/^'+|'+$/g, "").trim() || "Sin dependencia").slice(0, 31);
  let n = base;
  for (let i = 2; usados.has(n.toLowerCase()); i++) n = `${base.slice(0, 31 - String(i).length - 1)} ${i}`;
  usados.add(n.toLowerCase());
  return n;
}

const porDependencia = (filas: Fila[]) => agruparDependencias(ordenar(filas));

function hojaResumen(wb: ExcelJS.Workbook, filas: Fila[]) {
  const r = resumen(filas);
  const ws = wb.addWorksheet("Resumen");
  ws.columns = [40, 18, 14, 12, 10, 10, 16].map((width) => ({ width }));
  ws.getCell("A1").value = `RESUMEN CONSOLIDADO ${mesDe(filas)}`.trim();
  ws.getCell("A1").font = { name: "Arial", size: 13, bold: true, color: { argb: ROJO } };
  const enc = ["DEPENDENCIA", "CENTRO DE COSTOS", "CUENTA", "PROYECTO", "PERSONAS", "HORAS", "TOTAL"];
  ws.getRow(3).values = enc;
  ws.getRow(3).eachCell((c) => {
    c.font = { name: "Arial", size: 9, bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ROJO } };
  });
  r.porDependencia.forEach((d, i) => {
    const row = ws.getRow(4 + i);
    row.values = [d.dependencia, d.centroCostos, d.cuenta, d.proyecto, d.personas, d.horas, d.total];
    row.getCell(6).numFmt = FMT_HORAS;
    row.getCell(7).numFmt = FMT_PESOS;
    row.eachCell((c) => (c.font = { name: "Arial", size: 10 }));
  });
  const tot = ws.getRow(4 + r.porDependencia.length);
  tot.values = ["TOTAL GENERAL", "", "", "", r.personas, r.horas, r.total];
  tot.getCell(6).numFmt = FMT_HORAS;
  tot.getCell(7).numFmt = FMT_PESOS;
  tot.eachCell((c) => {
    c.font = { name: "Arial", size: 10, bold: true };
    c.border = { top: { style: "thin", color: { argb: "FF18181B" } } };
  });
}

/** Un libro con "Resumen" (totales) y una hoja por dependencia, ordenada por fecha y evento. */
export async function excelPorDependencia(filas: Fila[]): Promise<Uint8Array> {
  const wb = await libro();
  hojaResumen(wb, filas);
  const usados = new Set<string>(["resumen"]);
  for (const [dep, l] of porDependencia(filas)) hojaConsolidado(wb, nombreHoja(dep, usados), `${dep} · ${mesDe(filas)}`, l, true);
  return aBytes(wb);
}

/** ZIP con un .xlsx por dependencia. */
export async function zipPorDependencia(filas: Fila[]): Promise<Uint8Array> {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const mes = mesDe(filas);
  const usados = new Set<string>();
  for (const [dep, l] of porDependencia(filas)) {
    const wb = await libro();
    hojaConsolidado(wb, nombreHoja(dep, new Set()), `${dep} · ${mes}`, l, true);
    zip.file(`${nombreHoja(dep, usados)} - ${mes}.xlsx`.replace(/\s+/g, " "), await aBytes(wb));
  }
  return zip.generateAsync({ type: "uint8array" });
}

/** Filas en texto separado por tabulaciones, para pegar en el Excel de ellos. */
/** Las 14 celdas de una fila tal como se pegan en el Excel. */
export function celdasCopia(f: Fila, formato: FormatoCopia = FORMATO_POR_DEFECTO): string[] {
  return [
      limpiar(f.nombre),
      f.cedula,
      limpiar(f.dependencia),
      fechaDMA(f.fecha),
      limpiar(f.evento),
      leerLabor(f.labor) ?? limpiar(f.labor),
      horaEnFormato(f.inicio, formato.hora) || f.crudo?.inicio || "",
      horaEnFormato(f.final, formato.hora) || f.crudo?.final || "",
      f.horas ?? "",
      dineroEnFormato(f.valorHora, formato.dinero),
      dineroEnFormato(f.total, formato.dinero),
      f.centroCostos,
      f.cuenta,
      f.proyecto,
    ].map((v) => String(v).replace(/[\t\n\r]/g, " "));
}

export function tsv(filas: Fila[], formato: FormatoCopia = FORMATO_POR_DEFECTO, conEncabezado = false): string {
  // Excel separa filas con CRLF y columnas con tabulador.
  return [...(conEncabezado ? [COLUMNAS.join("\t")] : []), ...ordenar(filas).map((f) => celdasCopia(f, formato).join("\t"))].join("\r\n");
}

const escaparHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Columnas que van como texto en Excel (cédula, centro de costos, cuenta, proyecto): sin notación científica ni ceros perdidos. */
const COMO_TEXTO = new Set([1, 11, 12, 13]);

/**
 * Las mismas filas como tabla HTML: al pegarla, Excel (escritorio y en línea) la reparte en columnas
 * aunque el texto plano llegue mal. Fuente Arial 10 como el consolidado.
 */
export function tablaHtml(filas: Fila[], formato: FormatoCopia = FORMATO_POR_DEFECTO): string {
  const base = "font-family:Arial;font-size:10pt;";
  const celda = (f: Fila, v: string, j: number) => {
    // FECHA: número de serie de Excel con formato dd/mm/aaaa, para que no la lea como mes/día (07/09 ≠ 9 de julio)
    if (j === 3 && /^\d{4}-\d{2}-\d{2}$/.test(f.fecha)) {
      const serie = Math.round((Date.UTC(+f.fecha.slice(0, 4), +f.fecha.slice(5, 7) - 1, +f.fecha.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86400000);
      return `<td x:num="${serie}" style="${base}mso-number-format:'dd\\/mm\\/yyyy';">${escaparHtml(v)}</td>`;
    }
    // HORAS, VALOR HORA y TOTAL: números reales (con "$10,000" un Excel en español leería $10,00)
    const numero = j === 8 ? f.horas : j === 9 ? f.valorHora : j === 10 ? f.total : undefined;
    if (numero != null) return `<td x:num="${numero}" style="${base}mso-number-format:${j === 8 ? "General" : "'&quot;$&quot;#,##0'"};">${escaparHtml(v)}</td>`;
    // cédula y códigos: texto (no pierden ceros ni se vuelven números)
    if (COMO_TEXTO.has(j)) return `<td x:str style="${base}mso-number-format:'\\@';">${escaparHtml(v)}</td>`;
    return `<td style="${base}">${escaparHtml(v)}</td>`;
  };
  const filasHtml = ordenar(filas)
    .map((f) => `<tr>${celdasCopia(f, formato).map((v, j) => celda(f, v, j)).join("")}</tr>`)
    .join("");
  return `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"></head><body><table>${filasHtml}</table></body></html>`;
}

export type EstadoHallazgo = "pendiente" | "aplicado" | "ignorado";

/** Archivo revisado: el consolidado (con lo corregido resaltado) y la hoja "Informe". */
export async function excelRevisado(filas: Fila[], hallazgos: Array<Hallazgo & { estado: EstadoHallazgo }>): Promise<Uint8Array> {
  const wb = await libro();
  hojaConsolidado(wb, "Consolidado", `CONSOLIDADO ${mesDe(filas)}`.trim(), filas, false);
  const ws = wb.addWorksheet("Informe");
  ws.columns = [10, 26, 8, 22, 28, 60, 30, 10, 12].map((width) => ({ width }));
  ws.getRow(1).values = ["ESTADO", "ARCHIVO", "FILA", "COLUMNA", "VALOR", "PROBLEMA", "SUGERENCIA", "GRAVEDAD", "REGLA"];
  ws.getRow(1).eachCell((c) => {
    c.font = { name: "Arial", size: 9, bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ROJO } };
  });
  hallazgos.forEach((h, i) => {
    ws.getRow(2 + i).values = [
      { pendiente: "Pendiente", aplicado: "Aplicado", ignorado: "Ignorado" }[h.estado],
      h.archivo,
      h.fila,
      h.columnas.map((c) => COLUMNAS[CAMPOS_IDX[c]]).join(", "),
      h.valor,
      h.problema,
      h.sugerencia ? describirSugerencia(h.sugerencia) : "",
      h.gravedad === "error" ? "Error" : "Aviso",
      h.regla,
    ];
  });
  return aBytes(wb);
}

const CAMPOS_IDX = { nombre: 0, cedula: 1, dependencia: 2, fecha: 3, evento: 4, labor: 5, inicio: 6, final: 7, horas: 8, valorHora: 9, total: 10, centroCostos: 11, cuenta: 12, proyecto: 13 } as const;

/** "HORA INICIO: 8:00 AM · TOTAL: $40.000" */
export function describirSugerencia(s: Partial<Fila>, opts: { enmascarar?: boolean } = {}): string {
  return (Object.keys(s) as Array<keyof typeof CAMPOS_IDX>)
    .filter((k) => k in CAMPOS_IDX)
    .map((k) => {
      const v = s[k];
      const txt =
        k === "inicio" || k === "final"
          ? hora12(String(v))
          : k === "fecha"
            ? fechaDMA(String(v))
            : k === "cedula" && opts.enmascarar && v
              ? `•••••${String(v).slice(-4)}`
              : k === "total" || k === "valorHora"
              ? `$${Number(v).toLocaleString("es-CO")}`
              : String(v ?? "");
      return `${COLUMNAS[CAMPOS_IDX[k]]}: ${txt}`;
    })
    .join(" · ");
}

