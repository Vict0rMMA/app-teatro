import pdf from "pdf-parse/lib/pdf-parse.js";
import { normalize } from "../format";
import { buildRow, columnFor, finalizeRegistro, type Column } from "./build";
import { RegistroError, type Registro, type StaffRowRaw } from "./types";

export interface Item {
  x: number;
  y: number;
  w: number;
  str: string;
}

interface TextItem {
  str: string;
  transform: number[];
  width: number;
}

/** Línea vertical de la cuadrícula: x y tramo en y. */
export interface VLine {
  x: number;
  y0: number;
  y1: number;
}

interface OpList {
  fnArray: number[];
  argsArray: unknown[];
}

// Códigos de pdf.js 1.10 (OPS)
const OP = { save: 10, restore: 11, transform: 12, moveTo: 13, lineTo: 14, rectangle: 19, constructPath: 91 };

/** Líneas verticales (trazos o rectángulos delgados) que dibuja la página: son los bordes de las columnas. */
function lineasVerticales(ops: OpList): VLine[] {
  const out: VLine[] = [];
  const stack: number[][] = [];
  let m = [1, 0, 0, 1, 0, 0];
  const mul = (a: number[], b: number[]) => [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
  const pt = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const add = (a: [number, number], b: [number, number]) => {
    if (Math.abs(a[0] - b[0]) < 1.2 && Math.abs(a[1] - b[1]) > 8) out.push({ x: (a[0] + b[0]) / 2, y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) });
  };
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i] as unknown;
    if (fn === OP.save) stack.push(m);
    else if (fn === OP.restore) m = stack.pop() ?? m;
    else if (fn === OP.transform) m = mul(m, args as number[]);
    else if (fn === OP.constructPath) {
      const [codes, c] = args as [number[], number[]];
      let k = 0;
      let cur: [number, number] = [0, 0];
      for (const code of codes) {
        if (code === OP.moveTo) cur = pt(c[k++], c[k++]);
        else if (code === OP.lineTo) {
          const to = pt(c[k++], c[k++]);
          add(cur, to);
          cur = to;
        } else if (code === OP.rectangle) {
          const [x, y, w, h] = [c[k++], c[k++], c[k++], c[k++]];
          const a = pt(x, y);
          const b = pt(x + w, y + h);
          if (Math.abs(a[0] - b[0]) < 2.5) add([(a[0] + b[0]) / 2, a[1]], [(a[0] + b[0]) / 2, b[1]]); // borde grueso dibujado como rectángulo
          else {
            // rectángulo grande: sus lados izquierdo y derecho también son bordes
            add(a, [a[0], b[1]]);
            add([b[0], a[1]], b);
          }
        } else if (code === 15) k += 6;
        else if (code === 16) k += 4;
        else if (code === 17) k += 4;
      }
    }
  });
  return out;
}

export async function extractItems(buffer: Buffer, lineas?: VLine[][]): Promise<Item[][]> {
  const pages: Item[][] = [];
  // pdf.js intenta cargar tipografías con el DOM al leer las líneas; en el servidor no existe: se desactiva.
  const g = globalThis as unknown as { PDFJS?: { disableFontFace?: boolean } };
  g.PDFJS = Object.assign(g.PDFJS ?? {}, { disableFontFace: true });
  try {
    await pdf(buffer, {
      pagerender: async (page: { getTextContent: (o: object) => Promise<{ items: TextItem[] }>; getOperatorList?: () => Promise<OpList> }) => {
        if (lineas) {
          try {
            lineas.push(page.getOperatorList ? lineasVerticales(await page.getOperatorList()) : []);
          } catch {
            lineas.push([]);
          }
        }
        const tc = await page.getTextContent({ normalizeWhitespace: true });
        pages.push(
          tc.items
            .filter((it) => it.str.trim())
            .map((it) => ({ x: it.transform[4], y: it.transform[5], w: it.width, str: it.str })),
        );
        return "";
      },
    });
  } catch {
    throw new RegistroError("ARCHIVO_INVALIDO", "No se pudo leer el PDF. Puede estar dañado o protegido con contraseña.");
  }
  return pages;
}

const center = (it: Item) => it.x + it.w / 2;

export function isHeaderAnchor(it: Item) {
  const t = normalize(it.str);
  return t.includes("nombre") && t.includes("completo");
}

export function groupLines(items: Item[]): string {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Item[][] = [];
  for (const it of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last[0].y - it.y) <= 3) last.push(it);
    else lines.push([it]);
  }
  return lines.map((l) => l.sort((a, b) => a.x - b.x).map((i) => i.str).join(" ")).join("\n");
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

export interface FilaPdf {
  page: number;
  /** y del número de la fila (N°) */
  y: number;
  cells: Partial<Record<Column, string>>;
}

export interface LayoutPdf {
  pages: Item[][];
  p0: number;
  headY: number;
  /** columnas con su extensión X (según el encabezado), de izquierda a derecha */
  /** start/end: texto del encabezado; x0/x1: bordes de la celda (líneas de la tabla o, si no hay, punto medio entre encabezados) */
  cols: Array<{ col: Column; start: number; end: number; x0: number; x1: number }>;
  columnAt: (x: number) => Column | null;
  filas: FilaPdf[];
  headerText: string;
}

/** Localiza la tabla del PDF: columnas por encabezado y filas por el número N°. */
/** Bordes [x0, x1] de la celda de cada columna según las líneas verticales de la tabla; null si no calzan. */
function bordesPorLineas(lineas: VLine[], headY: number, cols: Array<{ start: number; end: number }>): Array<[number, number]> | null {
  const xs = lineas
    .filter((l) => l.y0 <= headY + 4 && l.y1 >= headY - 2)
    .map((l) => l.x)
    .sort((a, b) => a - b)
    .reduce<number[]>((acc, x) => (acc.length && x - acc[acc.length - 1] < 2 ? acc : [...acc, x]), []);
  if (xs.length < cols.length + 1) return null;
  const out: Array<[number, number]> = [];
  for (const c of cols) {
    const cx = (c.start + c.end) / 2;
    const i = xs.findIndex((x, k) => x <= cx && cx < (xs[k + 1] ?? Infinity));
    if (i < 0 || i >= xs.length - 1 || out.some((o) => o[0] === xs[i])) return null;
    out.push([xs[i], xs[i + 1]]);
  }
  return out;
}

export async function layoutPdf(buffer: Buffer): Promise<LayoutPdf> {
  if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-") {
    throw new RegistroError("ARCHIVO_INVALIDO", "El archivo no es un PDF válido.");
  }
  const lineas: VLine[][] = [];
  const pages = await extractItems(buffer, lineas);
  if (!pages.some((p) => p.length)) {
    throw new RegistroError(
      "FORMATO_NO_RECONOCIDO",
      "El PDF no tiene texto seleccionable (¿es un escaneo?). Sube el .docx original.",
    );
  }

  const p0 = pages.findIndex((p) => p.some(isHeaderAnchor));
  if (p0 < 0) {
    throw new RegistroError("SIN_TABLA", "No se encontró la tabla de personal (columna NOMBRE COMPLETO).");
  }
  const headY = pages[p0].find(isHeaderAnchor)!.y;

  // Columnas: extensión X de los textos del encabezado (un encabezado puede ocupar varias líneas).
  const acc = new Map<Column, { start: number; end: number }>();
  for (const it of pages[p0]) {
    if (Math.abs(it.y - headY) > 22) continue;
    const col = columnFor(it.str);
    if (!col) continue;
    const prev = acc.get(col);
    acc.set(col, prev ? { start: Math.min(prev.start, it.x), end: Math.max(prev.end, it.x + it.w) } : { start: it.x, end: it.x + it.w });
  }
  if (acc.size < 3 || !acc.has("nombre")) {
    throw new RegistroError("SIN_TABLA", "La tabla de personal del PDF no tiene las columnas esperadas.");
  }
  const base = [...acc.entries()].map(([col, r]) => ({ col, ...r })).sort((a, b) => a.start - b.start);
  // Sin líneas: límite entre columnas = punto medio entre el final de un encabezado y el inicio del siguiente.
  const mids = base.map((c, i) => (i < base.length - 1 ? (c.end + base[i + 1].start) / 2 : Infinity));
  const porLineas = bordesPorLineas(lineas[p0] ?? [], headY, base);
  const cols = base.map((c, i) => ({
    ...c,
    x0: porLineas ? porLineas[i][0] : i === 0 ? c.start - 12 : mids[i - 1],
    x1: porLineas ? porLineas[i][1] : i === base.length - 1 ? c.end + 12 : mids[i],
  }));
  const columnAt = (x: number): Column | null => {
    if (porLineas) return cols.find((c) => x >= c.x0 && x < c.x1)?.col ?? null;
    return cols[mids.findIndex((b) => x < b)].col;
  };

  const anchorCol: Column = acc.has("n") ? "n" : "nombre";
  const filas: FilaPdf[] = [];

  pages.forEach((items, pi) => {
    if (pi < p0) return;
    const head = items.find(isHeaderAnchor);
    const limit = head ? head.y - 8 : Infinity;
    const body = items.filter((it) => it.y < limit);

    const anchors = body
      .filter((it) => columnAt(center(it)) === anchorCol && (anchorCol !== "n" || /^\d{1,3}$/.test(it.str.trim())))
      .sort((a, b) => b.y - a.y);
    if (!anchors.length) return;

    const gaps = anchors.slice(1).map((a, i) => anchors[i].y - a.y);
    const tol = Math.max(6, (median(gaps) || 24) * 0.5);

    const rows = anchors.map(() => [] as Item[]);
    for (const it of body) {
      let best = -1;
      let bestDy = Infinity;
      anchors.forEach((a, i) => {
        const dy = Math.abs(a.y - it.y);
        if (dy < bestDy) {
          bestDy = dy;
          best = i;
        }
      });
      if (best >= 0 && bestDy <= tol) rows[best].push(it);
    }

    rows.forEach((rowItems, i) => {
      const cells: Partial<Record<Column, string>> = {};
      rowItems
        .sort((a, b) => b.y - a.y || a.x - b.x)
        .forEach((it) => {
          const col = columnAt(center(it));
          if (!col) return;
          cells[col] = cells[col] ? `${cells[col]} ${it.str}` : it.str;
        });
      filas.push({ page: pi, y: anchors[i].y, cells });
    });
  });

  const headerText = groupLines(pages[p0].filter((it) => it.y > headY + 22));
  return { pages, p0, headY, cols, columnAt, filas, headerText };
}

export async function parseRegistroPdf(buffer: Buffer): Promise<Registro> {
  const { filas, headerText } = await layoutPdf(buffer);
  const staff: StaffRowRaw[] = [];
  for (const f of filas) {
    const row = buildRow(f.cells, staff.length + 1);
    if (row) staff.push(row);
  }
  return finalizeRegistro(headerText, staff);
}
