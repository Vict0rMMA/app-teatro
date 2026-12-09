/**
 * Convierte un Excel de consolidado (.xlsx) en el mismo texto que da copiar y pegar sus celdas (columnas con
 * tabulador, filas con salto de línea), para pasarlo por el lector de siempre (leerConsolidadoTexto). Se lee en
 * el equipo: el archivo no sale del navegador. Si el libro tiene varias hojas, se usa la que más veces trae a la
 * persona (o la más grande si no aparece).
 */
import { esLaPersona } from "./consolidado-texto";

const dos = (n: number) => String(n).padStart(2, "0");

/** Fechas y horas como se ven en el Excel: 02/11/2026 y 14:30. Las horas sueltas vienen como fecha de 1899/1900. */
function fechaOHora(d: Date): string {
  const y = d.getUTCFullYear();
  const hora = `${dos(d.getUTCHours())}:${dos(d.getUTCMinutes())}`;
  if (y <= 1900) return hora;
  const fecha = `${dos(d.getUTCDate())}/${dos(d.getUTCMonth() + 1)}/${y}`;
  return d.getUTCHours() || d.getUTCMinutes() ? `${fecha} ${hora}` : fecha;
}

type ValorCelda = unknown;

function textoCelda(valor: ValorCelda, formateado: string): string {
  if (valor instanceof Date) return fechaOHora(valor);
  if (valor && typeof valor === "object") {
    const v = valor as { result?: unknown; richText?: Array<{ text: string }>; text?: string; hyperlink?: string };
    if (v.result instanceof Date) return fechaOHora(v.result);
    if (v.result !== undefined && v.result !== null) return formateado || String(v.result);
    if (Array.isArray(v.richText)) return v.richText.map((r) => r.text).join("");
    if (typeof v.text === "string") return v.text;
  }
  return formateado ?? (valor == null ? "" : String(valor));
}

export async function excelATexto(datos: ArrayBuffer, persona = ""): Promise<{ texto: string; hoja: string; hojas: number }> {
  const { default: ExcelJS } = await import("exceljs");
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(datos);
  const hojas = libro.worksheets.filter((h) => h.state !== "hidden" && h.state !== "veryHidden" && h.rowCount > 0);
  if (!hojas.length) throw new Error("El Excel no tiene hojas con datos.");

  const leer = (h: (typeof hojas)[number]) => {
    const filas: string[][] = [];
    h.eachRow({ includeEmpty: false }, (fila) => {
      const celdas: string[] = [];
      for (let c = 1; c <= h.columnCount; c++) {
        const cel = fila.getCell(c);
        let t = "";
        try {
          t = textoCelda(cel.value, cel.text);
        } catch {
          t = cel.value == null ? "" : String(cel.value);
        }
        celdas.push(t.replace(/[\t\r\n]+/g, " ").trim());
      }
      if (celdas.some(Boolean)) filas.push(celdas);
    });
    return filas;
  };

  let mejor = { hoja: hojas[0].name, filas: leer(hojas[0]), puntos: -1 };
  for (const h of hojas) {
    const filas = h === hojas[0] ? mejor.filas : leer(h);
    const deLaPersona = persona.trim() ? filas.filter((f) => esLaPersona(persona, f.join(" "), f.find((x) => /^\d{5,12}$/.test(x)) ?? "")).length : 0;
    const puntos = deLaPersona * 100000 + filas.length;
    if (puntos > mejor.puntos) mejor = { hoja: h.name, filas, puntos };
  }
  return { texto: mejor.filas.map((f) => f.join("\t")).join("\n"), hoja: mejor.hoja, hojas: hojas.length };
}
