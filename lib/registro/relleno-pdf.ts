import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib";
import { cleanSpaces, formatCOP, formatHoras, hora12, normalize } from "../format";
import { parseHeader, buildRow, type Column } from "./build";
import { calcularRegistro, prepararPersonal, type Extras } from "./calculo";
import { isHeaderAnchor, layoutPdf, type Item } from "./pdf";
import { escribir, nuevaPluma, prepararEscritura } from "./manuscrito";
import type { StaffRowRaw } from "./types";

export interface RellenoOpts {
  evento?: string;
  /** firma "a mano" del coordinador general y del coordinador del evento */
  general?: string;
  coordinador?: string;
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
  { key: "general", re: /FIRMA\s+COORDINADOR(?:A)?\s+GENERAL\s*:/i },
  { key: "coordinador", re: /FIRMA\s+COORDINADOR(?:A)?\s+(?:DEL\s+)?EVENTO\s*:/i },
] as const;
type CampoKey = (typeof CAMPOS_ENCABEZADO)[number]["key"];

/** "2026-10-06" → "06/10/2026" (como se escribe en la planilla) */
function fechaEscrita(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

/** Campos del encabezado que están vacíos, con la posición donde escribir (después del rótulo). */
function camposVacios(items: Item[], helv: PDFFont) {
  // Un rótulo suelto (sin texto de valor) llega hasta el siguiente texto de su misma línea.
  const siguiente = (it: Item, desde: number) =>
    items.filter((o) => o !== it && Math.abs(o.y - it.y) <= 3 && o.x > desde).reduce((m, o) => Math.min(m, o.x), Infinity);
  const out: Array<{ key: CampoKey; x: number; y: number; w: number }> = [];
  for (const it of items) {
    const marcas = CAMPOS_ENCABEZADO.flatMap((c) => {
      const m = it.str.match(c.re);
      return m && m.index != null ? [{ key: c.key, ini: m.index, fin: m.index + m[0].length }] : [];
    }).sort((a, b) => a.ini - b.ini);
    marcas.forEach((m, i) => {
      const valor = it.str.slice(m.fin, marcas[i + 1]?.ini ?? it.str.length);
      if (!/^[\s_.\-]*$/.test(valor)) return; // ya tiene valor: no se toca
      // Posición real de cada trozo del texto: ancho medido con Helvetica y escalado al ancho del PDF.
      const pos = (n: number) => {
        try {
          const total = helv.widthOfTextAtSize(it.str, 1);
          return it.x + (it.w * helv.widthOfTextAtSize(it.str.slice(0, n), 1)) / (total || 1);
        } catch {
          return it.x + (it.w * n) / (it.str.length || 1);
        }
      };
      const x = pos(m.fin) + 5;
      const finMarca = marcas[i + 1] ? pos(marcas[i + 1].ini) : valor.trim() ? it.x + it.w : Math.min(it.x + it.w + 160, siguiente(it, it.x + it.w - 1));
      out.push({ key: m.key, x, y: it.y, w: Math.max(22, finMarca - x - 4) });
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
    general: cleanSpaces(o.general ?? ""),
    coordinador: cleanSpaces(o.coordinador ?? ""),
  };
  const helv = await doc.embedFont(StandardFonts.HelveticaBold);
  const penHeader = nuevaPluma(esc, 11);
  const penFirma = nuevaPluma(esc, 15);
  // El encabezado se repite en cada página con tabla.
  for (let pi = layout.p0; pi < layout.pages.length; pi++) {
    const ancla = layout.pages[pi].find(isHeaderAnchor);
    if (!ancla) continue;
    for (const c of camposVacios(layout.pages[pi].filter((it) => it.y > ancla.y + 22), helv)) {
      // Poco espacio entre rótulos: la hora va compacta ("6:30pm").
      const v = c.w < 45 && (c.key === "citacion" || c.key === "horaEvento" || c.key === "fin") ? valores[c.key].replace(/\s/g, "") : valores[c.key];
      if (!v) continue;
      const firma = c.key === "general" || c.key === "coordinador";
      escribir(esc, paginas[pi], v, c.x, c.y + (firma ? 1 : 2), c.w, firma ? penFirma : penHeader, firma ? "center" : "left");
      rellenadas++;
    }
  }

  // --- Columnas: centro y ancho disponible de cada una
  const geom = (col: Column) => {
    const c = layout.cols.find((x) => x.col === col);
    return c ? { x: c.x0 + 4, w: Math.max(12, c.x1 - c.x0 - 8) } : null;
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

  // --- Total: la primera fila sin nombre bajo el último de la página (con N° o sin él)
  const ultima = personas[personas.length - 1]?.f;
  if (ultima) {
    const mismaPagina = layout.filas.filter((f) => f.page === ultima.page);
    const gaps = mismaPagina.slice(1).map((f, k) => mismaPagina[k].y - f.y).filter((g) => g > 0);
    const paso = gaps.length ? [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] : 24;
    const numerada = mismaPagina.find((f) => f.y < ultima.y && vacio(f.cells.nombre));
    const baseUltima = filaBase(layout.pages[ultima.page], ultima.y);
    const base = numerada ? filaBase(layout.pages[numerada.page], numerada.y) : baseUltima - paso * 0.62;
    const celdas = numerada?.cells ?? {};
    if (base > 20) {
      const pen = nuevaPluma(esc, 10.5);
      for (const [col, v] of [["horas", formatHoras(calc.totalHoras)], ["valor", formatCOP(calc.totalValor)]] as Array<[Column, string]>) {
        const g = geom(col);
        if (!g || !vacio(celdas[col])) continue;
        escribir(esc, paginas[ultima.page], v, g.x, base, g.w, pen, "center");
        rellenadas++;
      }
    }
  }

  return { pdf: Buffer.from(await doc.save()), rellenadas, alertas: calc.alertas };
}

/** y para escribir en la fila: la del texto más bajo cercano al N° (el nombre) o, si no hay, la del N°. */
function filaBase(items: Item[], yN: number): number {
  const cerca = items.filter((it) => Math.abs(it.y - yN) <= 8 && it.str.trim().length > 1);
  return cerca.length ? Math.min(...cerca.map((i) => i.y)) : yN;
}
