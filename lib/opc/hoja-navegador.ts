/**
 * Planilla OPC firmada, en el navegador: pdf.js dibuja cada página, se detectan las filas y se lee el
 * nombre que Goodnotes reconoció en cada una (capa de texto invisible). Nada sale del equipo.
 */
import type { PaginaGeo } from "@/lib/general/completar";
import { escalaSegura, liberar, pdfjs } from "@/lib/general/navegador";
import { detectarHojaOpc, type CampoOpc, type HojaDetectada } from "./hoja";
import { OPC } from "./plantillas";

export type ColumnaOpc = keyof typeof OPC.columnas;
const COLUMNAS_OPC = Object.keys(OPC.columnas) as ColumnaOpc[];
const columnaEn = (cx: number) => COLUMNAS_OPC.find((c) => cx >= OPC.columnas[c].x0 && cx <= OPC.columnas[c].x1);

export interface PaginaHoja extends HojaDetectada {
  /** índice de la página en el PDF */
  n: number;
  /** nombre reconocido por fila ("" si no hay) */
  nombres: string[];
  /** total escrito a mano en la casilla Total (lo que reconoció Goodnotes) */
  totalEscrito: string;
  /** texto reconocido en cada columna de cada fila (cédula, llegada, salida, horas, valor…) */
  celdas: Array<Partial<Record<ColumnaOpc, string>>>;
  /** lo que ya está escrito en cada línea del encabezado, según el reconocimiento de Goodnotes */
  textosEncabezado: Partial<Record<CampoOpc, string>>;
  geo: PaginaGeo;
}

interface ItemTexto {
  str: string;
  transform: number[];
  width: number;
  fontName?: string;
}

/**
 * Fuentes de texto que puso la app al llenar la hoja (una letra por pieza, nunca palabras). Goodnotes
 * reconoce lo escrito a mano en palabras ("12", "00PM"): si una celda tiene las dos capas, manda la de mano.
 */
function fuentesDeLaApp(items: unknown[]): Set<string> {
  const cuenta = new Map<string, { total: number; sueltas: number }>();
  for (const raw of items) {
    const it = raw as ItemTexto;
    if (!it.str?.trim() || !it.fontName) continue;
    const c = cuenta.get(it.fontName) ?? { total: 0, sueltas: 0 };
    c.total++;
    if (it.str.trim().length === 1) c.sueltas++;
    cuenta.set(it.fontName, c);
  }
  return new Set([...cuenta].filter(([, c]) => c.total >= 5 && c.sueltas === c.total).map(([f]) => f));
}

/** Junta los trozos de una fila de izquierda a derecha, con espacio solo donde hay hueco entre ellos. */
export function unir(trozos: Array<{ x0: number; x1: number; t: string; alto: number }>): string {
  // Goodnotes a veces deja dos lecturas del mismo trazo ("8" y "8:" en el mismo sitio): se queda la más completa.
  const sinRepetidos = trozos.filter(
    (p) => !trozos.some((q) => q !== p && q.t.length > p.t.length && q.t.includes(p.t) && q.x0 <= p.x0 + 0.5 && q.x1 >= p.x1 - 0.5),
  );
  const orden = [...sinRepetidos].sort((a, b) => a.x0 - b.x0);
  let out = "";
  orden.forEach((p, i) => {
    const antes = orden[i - 1];
    out += antes && p.x0 - antes.x1 > Math.max(1.2, p.alto * 0.18) ? ` ${p.t}` : p.t;
  });
  return out.replace(/\s+/g, " ").trim();
}

export async function analizarHojaOpc(bytes: Uint8Array): Promise<PaginaHoja[]> {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  const out: PaginaHoja[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const vp1 = page.getViewport({ scale: 1 });
      // La plantilla es carta horizontal: otra medida no es esta hoja (p. ej. una foto).
      if (Math.abs(vp1.width - 792) > 12 || Math.abs(vp1.height - 612) > 12) continue;
      const k = escalaSegura(vp1.width, vp1.height, 3);
      const vp = page.getViewport({ scale: k });
      const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(vp.width), height: Math.round(vp.height) });
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      liberar(canvas);
      const gris = new Uint8Array(img.width * img.height);
      for (let i = 0, j = 0; i < img.data.length; i += 4, j++) gris[j] = (img.data[i] * 299 + img.data[i + 1] * 587 + img.data[i + 2] * 114) / 1000;
      const det = detectarHojaOpc({ w: img.width, h: img.height, gris, k });
      if (!det) continue;

      // Nombre reconocido por fila: cada palabra va a la fila y columna NOMBRE donde cae su centro, y se
      // unen por su posición (un espacio solo donde hay hueco: hay PDF que traen cada letra aparte).
      const nombres = det.filas.map(() => [] as Array<{ x0: number; x1: number; t: string; alto: number }>);
      type Trozo = { x0: number; x1: number; t: string; alto: number };
      // por fila y columna: lo escrito a mano (Goodnotes) y lo que escribió la app, por separado
      const porColumna = det.filas.map(() => ({ mano: new Map<ColumnaOpc, Trozo[]>(), app: new Map<ColumnaOpc, Trozo[]>() }));
      let deLaApp = false;
      const enTotal = { mano: [] as Trozo[], app: [] as Trozo[] };
      const poner = (fila: number, c: ColumnaOpc | undefined, trozo: Trozo) => {
        if (!c) return;
        const m = porColumna[fila][deLaApp ? "app" : "mano"];
        m.set(c, [...(m.get(c) ?? []), trozo]);
      };
      const col = OPC.columnas.nombre;
      const contenido = await page.getTextContent().catch(() => ({ items: [] as unknown[] }));
      const enLinea = new Map<CampoOpc, Array<{ x0: number; x1: number; t: string; alto: number }>>();
      for (const raw of contenido.items) {
        const it = raw as ItemTexto;
        if (!it.str?.trim() || !it.transform) continue;
        const [x, y] = vp1.convertToViewportPoint(it.transform[4], it.transform[5]);
        const alto = Math.hypot(it.transform[2], it.transform[3]);
        const cy = y - alto * 0.35;
        const porLetra = it.width / Math.max(it.str.length, 1);
        let pos = 0;
        for (const palabra of it.str.split(/(\s+)/)) {
          const x0 = x + pos * porLetra;
          const x1 = x0 + palabra.length * porLetra;
          pos += palabra.length;
          if (!palabra.trim() || /^_+$/.test(palabra)) continue;
          const cx = (x0 + x1) / 2;
          for (const campo of Object.keys(OPC.campos) as CampoOpc[]) {
            const l = OPC.campos[campo];
            if (cx >= l.x0 && cx <= l.x1 && cy >= l.linea - 16 && cy <= l.linea + 3) enLinea.set(campo, [...(enLinea.get(campo) ?? []), { x0, x1, t: palabra.trim(), alto }]);
          }
        }
      }
      const textosEncabezado = Object.fromEntries([...enLinea].map(([c, t]) => [c, unir(t)])) as Partial<Record<CampoOpc, string>>;
      const fuentesApp = fuentesDeLaApp(contenido.items);
      for (const raw of contenido.items) {
        const it = raw as ItemTexto;
        if (!it.str?.trim() || !it.transform) continue;
        deLaApp = !!it.fontName && fuentesApp.has(it.fontName);
        {
          const [tx, ty] = vp1.convertToViewportPoint(it.transform[4], it.transform[5]);
          const ta = Math.hypot(it.transform[2], it.transform[3]);
          const tcx = tx + it.width / 2;
          const tcy = ty - ta * 0.35;
          const T = OPC.total;
          if (tcx >= T.x0 && tcx <= T.x1 && tcy >= T.y0 - 2 && tcy <= T.y1 + 2) enTotal[deLaApp ? "app" : "mano"].push({ x0: tx, x1: tx + it.width, t: it.str.trim(), alto: ta });
        }
        const [x, y] = vp1.convertToViewportPoint(it.transform[4], it.transform[5]);
        const alto = Math.hypot(it.transform[2], it.transform[3]);
        const cy = y - alto * 0.35;
        const fila = det.filas.findIndex((f) => cy >= f.y0 && cy <= f.y1);
        if (fila < 0) continue;
        let pos = 0;
        const porLetra = it.width / Math.max(it.str.length, 1);
        for (const palabra of it.str.split(/(\s+)/)) {
          const x0 = x + pos * porLetra;
          const x1 = x0 + palabra.length * porLetra;
          pos += palabra.length;
          if (!palabra.trim()) continue;
          if (!deLaApp && (x0 + x1) / 2 >= col.x0 && (x0 + x1) / 2 <= col.x1) nombres[fila].push({ x0, x1, t: palabra.trim(), alto });
          // Números largos (cédula y teléfono pegados): van enteros a la columna donde empiezan; quien los
          // usa decide dónde cortar. El resto, a la columna donde cae su centro.
          if (/^\d{5,}$/.test(palabra)) poner(fila, columnaEn(x0 + porLetra / 2), { x0, x1, t: palabra, alto });
          else poner(fila, columnaEn((x0 + x1) / 2), { x0, x1, t: palabra.trim(), alto });
        }
      }
      const celdas = porColumna.map(({ mano, app }) => {
        const out: Partial<Record<ColumnaOpc, string>> = {};
        for (const c of COLUMNAS_OPC) {
          const t = mano.get(c)?.length ? mano.get(c)! : app.get(c);
          if (t?.length) out[c] = unir(t);
        }
        return out;
      });
      const totalEscrito = unir(enTotal.mano.length ? enTotal.mano : enTotal.app);
      out.push({ ...det, n: n - 1, nombres: nombres.map(unir), celdas, totalEscrito,
        textosEncabezado, geo: { pxPorPt: 1, aPdf: (x, y) => vp1.convertToPdfPoint(x, y) as [number, number] } });
    }
  } finally {
    await doc.destroy();
  }
  return out;
}
