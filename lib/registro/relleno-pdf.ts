import { PDFDocument } from "pdf-lib";
import { cleanSpaces, formatCOP, formatHoras, hora12, MESES, normalize } from "../format";
import { parseHeader, buildRow, type Column } from "./build";
import { calcularRegistro, prepararPersonal, type Extras } from "./calculo";
import { layoutPdf, type Item } from "./pdf";
import { escribir, nuevaPluma, prepararEscritura } from "./manuscrito";
import type { StaffRowRaw } from "./types";

export interface RellenoOpts {
  evento?: string;
  fecha?: string | null; // YYYY-MM-DD
  horaCitacion?: string | null;
  horaEvento?: string | null;
  horaFin?: string | null;
  /** salida común; si no, la más escrita en el archivo o citación + horas base */
  salida?: string | null;
  valorHora: number;
  extras: Extras;
  semilla?: string;
}

const CAMPOS_ENCABEZADO = [
  { key: "evento", re: /NOMBRE\s+DEL\s+EVENTO\s*:/i },
  { key: "fecha", re: /FECHA\s*:/i },
  { key: "citacion", re: /HORA\s+(?:DE\s+)?CITACI[OÓ]N\s*:/i },
  { key: "horaEvento", re: /HORA\s+(?:DEL?\s+)?EVENTO\s*:/i },
  { key: "fin", re: /HORA\s+(?:DE\s+)?FINALIZACI[OÓ]N\s*:/i },
] as const;
type CampoKey = (typeof CAMPOS_ENCABEZADO)[number]["key"];

/** "2026-11-05" → "5 de noviembre 2026" */
function fechaEscrita(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} de ${MESES[m - 1].toLowerCase()} ${y}`;
}

/** Campos del encabezado que están vacíos, con la posición donde escribir (después del rótulo). */
function camposVacios(items: Item[]) {
  const out: Array<{ key: CampoKey; x: number; y: number; w: number }> = [];
  for (const it of items) {
    const marcas = CAMPOS_ENCABEZADO.flatMap((c) => {
      const m = it.str.match(c.re);
      return m && m.index != null ? [{ key: c.key, ini: m.index, fin: m.index + m[0].length }] : [];
    }).sort((a, b) => a.ini - b.ini);
    marcas.forEach((m, i) => {
      const valor = it.str.slice(m.fin, marcas[i + 1]?.ini ?? it.str.length);
      if (!/^[\s_.\-]*$/.test(valor)) return; // ya tiene valor: no se toca
      const len = it.str.length || 1;
      const x = it.x + (it.w * m.fin) / len + 10;
      const finMarca = marcas[i + 1] ? it.x + (it.w * marcas[i + 1].ini) / len : it.x + it.w + 160;
      out.push({ key: m.key, x, y: it.y, w: Math.max(40, finMarca - x - 4) });
    });
  }
  return out;
}

const vacio = (t: string | undefined) => !t || !t.trim();

/**
 * Escribe "a mano" sobre el PDF original solo lo que viene vacío: fecha y horas del encabezado, llegada,
 * salida, total de horas, valor pagado, P.P, DESEMP y la fila de totales. Nombres, cédulas, teléfonos,
 * firmas y todo lo demás queda intacto. Devuelve el PDF y cuántas casillas llenó.
 */
export async function rellenarRegistroPdf(buffer: Buffer, o: RellenoOpts): Promise<{ pdf: Buffer; rellenadas: number; alertas: string[] }> {
  const layout = await layoutPdf(buffer);
  const header = parseHeader(layout.headerText);
  const horaCitacion = header.horaCitacion ?? o.horaCitacion ?? null;

  const personas = layout.filas.map((f, i) => ({ f, row: buildRow(f.cells, i + 1) })).filter((x): x is { f: (typeof layout.filas)[number]; row: StaffRowRaw } => !!x.row);
  const prep = prepararPersonal(personas.map((p) => p.row), horaCitacion, o.extras);
  const salida = o.salida || prep.salida;
  const calc = calcularRegistro(prep.rows, { salida, horaCitacion, valorHora: o.valorHora });

  const doc = await PDFDocument.load(buffer, { ignoreEncryption: false });
  const esc = await prepararEscritura(doc, o.semilla ?? normalize(`${header.evento}${o.evento ?? ""}${personas.length}`));
  const paginas = doc.getPages();
  let rellenadas = 0;

  // --- Encabezado
  const valores: Record<CampoKey, string> = {
    evento: cleanSpaces(o.evento ?? ""),
    fecha: o.fecha ? fechaEscrita(o.fecha) : "",
    citacion: hora12(o.horaCitacion, true),
    horaEvento: hora12(o.horaEvento, true),
    fin: hora12(o.horaFin ?? salida, true),
  };
  const penHeader = nuevaPluma(esc, 11);
  for (const c of camposVacios(layout.pages[layout.p0].filter((it) => it.y > layout.headY + 22))) {
    const v = valores[c.key];
    if (!v) continue;
    escribir(esc, paginas[layout.p0], v, c.x, c.y, c.w, penHeader);
    rellenadas++;
  }

  // --- Columnas: centro y ancho disponible de cada una
  const geom = (col: Column) => {
    const i = layout.cols.findIndex((c) => c.col === col);
    if (i < 0) return null;
    const c = layout.cols[i];
    const ant = layout.cols[i - 1];
    const sig = layout.cols[i + 1];
    const izq = ant ? (ant.end + c.start) / 2 : c.start - 12;
    const der = sig ? (c.end + sig.start) / 2 : c.end + 12;
    return { x: izq + 2, w: Math.max(12, der - izq - 4) };
  };

  // --- Filas de personal
  personas.forEach(({ f }, i) => {
    const pagina = paginas[f.page];
    const pen = nuevaPluma(esc, 10);
    const valoresFila: Partial<Record<Column, string>> = {
      llegada: hora12(calc.filas[i].llegada, true),
      salida: hora12(calc.filas[i].salida, true),
      horas: calc.filas[i].horas == null ? "" : formatHoras(calc.filas[i].horas),
      valor: calc.filas[i].valor == null ? "" : formatCOP(calc.filas[i].valor),
      pp: prep.rows[i].pp,
      desempeno: prep.rows[i].desempeno,
    };
    // Baseline: la del nombre (o de cualquier texto de la fila) y no la del N°, que a veces va más arriba.
    const base = filaBase(layout.pages[f.page], f.y);
    for (const [col, v] of Object.entries(valoresFila) as Array<[Column, string]>) {
      const g = geom(col);
      if (!g || !v || !vacio(f.cells[col])) continue;
      escribir(esc, pagina, v, g.x, base, g.w, pen, "center");
      rellenadas++;
    }
  });

  // --- Total: primera fila numerada sin nombre después del último de la misma página
  const ultima = personas[personas.length - 1]?.f;
  const totalF = ultima && layout.filas.find((f) => f.page === ultima.page && f.y < ultima.y && vacio(f.cells.nombre));
  if (totalF) {
    const pen = nuevaPluma(esc, 10.5);
    const base = filaBase(layout.pages[totalF.page], totalF.y);
    for (const [col, v] of [["horas", formatHoras(calc.totalHoras)], ["valor", formatCOP(calc.totalValor)]] as Array<[Column, string]>) {
      const g = geom(col);
      if (!g || !vacio(totalF.cells[col])) continue;
      escribir(esc, paginas[totalF.page], v, g.x, base, g.w, pen, "center");
      rellenadas++;
    }
  }

  return { pdf: Buffer.from(await doc.save()), rellenadas, alertas: calc.alertas };
}

/** y para escribir en la fila: la del texto más bajo cercano al N° (el nombre) o, si no hay, la del N°. */
function filaBase(items: Item[], yN: number): number {
  const cerca = items.filter((it) => Math.abs(it.y - yN) <= 8 && it.str.trim().length > 1);
  return cerca.length ? Math.min(...cerca.map((i) => i.y)) : yN;
}
