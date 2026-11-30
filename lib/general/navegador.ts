/**
 * Coordinación general en el navegador: pdf.js dibuja cada página, se detecta la tabla y se recortan
 * los nombres para reconocer las filas. Solo las celdas de firma que el usuario autoriza se envían a la base.
 */
import { aGris, detectarEncabezado, detectarTabla, type CampoEncabezado, type LineaEncabezado, type Rect, type Tabla } from "./cuadricula";
import type { PaginaGeo } from "./completar";
import { removeBackground, trimAndScale } from "@/components/firma/image-tools";

/** Ancho al que se dibuja cada página para detectar la tabla (suficiente para ver la tinta). */
const ANCHO_PX = 1800;

/**
 * Escala que no pasa los límites de Safari en iPad/iPhone (un canvas de más de ~16 millones de
 * píxeles falla sin avisar): máximo 4096 px por lado y 12 millones de píxeles.
 */
/** Safari en iPad tarda en soltar la memoria de los canvas: se vacían apenas se usan. */
export function liberar(c: HTMLCanvasElement) {
  c.width = 0;
  c.height = 0;
}

export function escalaSegura(anchoPt: number, altoPt: number, deseada: number): number {
  const lado = 4096 / Math.max(anchoPt, altoPt, 1);
  const area = Math.sqrt(12_000_000 / Math.max(anchoPt * altoPt, 1));
  return Math.min(deseada, lado, area);
}

export interface Pagina {
  /** número de página en el PDF (puede haber páginas sin tabla en medio) */
  n: number;
  tabla: Tabla;
  geo: PaginaGeo;
  /** recorte de la celda NOMBRE de cada fila (solo en memoria, para reconocer la fila) */
  nombres: string[];
  /** texto reconocido de la celda NOMBRE (Goodnotes guarda el reconocimiento de escritura); "" si no hay */
  textos: string[];
  /** líneas del encabezado (evento, fecha, horas) y si ya vienen escritas */
  encabezado: Partial<Record<CampoEncabezado, LineaEncabezado>>;
}

interface ItemTexto {
  str: string;
  transform: number[];
  width: number;
}

/**
 * Texto (invisible) que Goodnotes pone debajo de la tinta, repartido por filas: cada palabra va a la fila
 * y columna NOMBRE donde cae su centro. Un mismo trozo puede cruzar varias celdas, por eso se reparte
 * palabra por palabra según su posición dentro del trozo.
 */
async function textoPorFila(
  page: { getTextContent: () => Promise<{ items: unknown[] }> },
  vp: { convertToViewportPoint: (x: number, y: number) => number[]; scale: number },
  tabla: Tabla,
): Promise<string[]> {
  const out = tabla.filas.map(() => [] as string[]);
  const contenido = await page.getTextContent().catch(() => ({ items: [] as unknown[] }));
  for (const raw of contenido.items) {
    const it = raw as ItemTexto;
    if (!it.str?.trim() || !it.transform) continue;
    const [x, y] = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
    const ancho = it.width * vp.scale;
    const alto = Math.hypot(it.transform[2], it.transform[3]) * vp.scale;
    const cy = y - alto * 0.35;
    const fila = tabla.filas.findIndex((f) => cy >= f.celdas.nombre.y0 && cy <= f.celdas.nombre.y1);
    if (fila < 0) continue;
    const c = tabla.filas[fila].celdas.nombre;
    let pos = 0;
    for (const palabra of it.str.split(/(\s+)/)) {
      const centro = x + ((pos + palabra.length / 2) / Math.max(it.str.length, 1)) * ancho;
      pos += palabra.length;
      if (palabra.trim() && centro >= c.x0 && centro <= c.x1) out[fila].push(palabra.trim());
    }
  }
  return out.map((p) => p.join(" "));
}

/** pdf.js solo en esta pantalla (se carga al usarla). */
export async function pdfjs() {
  const lib = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // El worker se sirve tal cual desde /public (empaquetarlo rompe el minificador de Next).
  lib.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  return lib;
}

/** Dibuja cada página, detecta la tabla y recorta los nombres. Nada sale del equipo. */
export async function analizar(bytes: Uint8Array): Promise<Pagina[]> {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  const out: Pagina[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const escala = escalaSegura(base.width, base.height, ANCHO_PX / Math.max(base.width, 1));
    const vp = page.getViewport({ scale: escala });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const raster = aGris(img.data, img.width, img.height);
    const tabla = detectarTabla(raster);
    if (!tabla) {
      liberar(canvas);
      continue;
    }
    const textos = await textoPorFila(page, vp, tabla);
    const nombres = tabla.filas.map((f) => {
      const c = f.celdas.nombre;
      const w = Math.max(1, Math.round(c.x1 - c.x0));
      const h = Math.max(1, Math.round(c.y1 - c.y0));
      const recorte = Object.assign(document.createElement("canvas"), { width: w, height: h });
      recorte.getContext("2d")!.drawImage(canvas, c.x0, c.y0, w, h, 0, 0, w, h);
      const url = recorte.toDataURL("image/png");
      liberar(recorte);
      return url;
    });
    liberar(canvas);
    out.push({ n: n - 1, tabla, nombres, textos, encabezado: detectarEncabezado(raster, tabla), geo: { aPdf: (x, y) => vp.convertToPdfPoint(x, y) as [number, number], pxPorPt: escala } });
  }
  await doc.destroy();
  return out;
}

/** Extrae solo las celdas FIRMA elegidas, limpias como PNG transparente para guardarlas con consentimiento. */
export async function extraerFirmas(
  bytes: Uint8Array,
  recortes: Array<{ pagina: number; celda: Rect; pxPorPt: number }>,
): Promise<Array<Uint8Array | null>> {
  const salida: Array<Uint8Array | null> = recortes.map(() => null);
  if (!recortes.length) return salida;
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const indices = recortes.map((r, i) => (r.pagina === n - 1 ? i : -1)).filter((i) => i >= 0);
      if (!indices.length) continue;
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const k = escalaSegura(base.width, base.height, 240 / 72);
      const vp = page.getViewport({ scale: k });
      const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(vp.width), height: Math.round(vp.height) });
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      for (const i of indices) {
        const { celda, pxPorPt } = recortes[i];
        const factor = k / pxPorPt;
        const margenX = (celda.x1 - celda.x0) * 0.045;
        const margenY = (celda.y1 - celda.y0) * 0.12;
        const x = Math.max(0, Math.round((celda.x0 + margenX) / pxPorPt * k));
        const y = Math.max(0, Math.round((celda.y0 + margenY) / pxPorPt * k));
        const x1 = Math.min(canvas.width, Math.round((celda.x1 - margenX) / pxPorPt * k));
        const y1 = Math.min(canvas.height, Math.round((celda.y1 - margenY) / pxPorPt * k));
        const crop = Object.assign(document.createElement("canvas"), { width: Math.max(1, x1 - x), height: Math.max(1, y1 - y) });
        crop.getContext("2d")!.drawImage(canvas, x, y, crop.width, crop.height, 0, 0, crop.width, crop.height);
        const tinta = removeBackground(crop, 238);
        const png = await trimAndScale(tinta, Math.min(800, Math.round((celda.x1 - celda.x0) * factor)));
        if (png) salida[i] = new Uint8Array(await png.arrayBuffer());
        liberar(crop);
        liberar(tinta);
      }
      liberar(canvas);
    }
  } finally {
    await doc.destroy();
  }
  return salida;
}

/** Páginas del resultado como imágenes (hasta 6), para revisarlas antes de entregar. */
export async function vistaPrevia(bytes: Uint8Array): Promise<string[]> {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  const out: string[] = [];
  for (let n = 1; n <= Math.min(doc.numPages, 6); n++) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    // Vista previa liviana (se redibuja con cada cambio).
    const vp = page.getViewport({ scale: escalaSegura(base.width, base.height, 1100 / base.width) });
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(vp.width), height: Math.round(vp.height) });
    await page.render({ canvasContext: canvas.getContext("2d")!, viewport: vp }).promise;
    out.push(canvas.toDataURL("image/jpeg", 0.85));
    liberar(canvas);
  }
  await doc.destroy();
  return out;
}


/** Celda que en el Word va aparte (para poder corregirla): en puntos desde la esquina superior izquierda. */
export interface RecorteCelda {
  pagina: number;
  x: number;
  y: number;
  ancho: number;
  alto: number;
}

const aJpeg = async (c: HTMLCanvasElement) =>
  new Uint8Array(await (await new Promise<Blob>((ok, mal) => c.toBlob((b) => (b ? ok(b) : mal(new Error("imagen"))), "image/jpeg", 0.9))).arrayBuffer());

/**
 * Cada página del PDF como JPEG nítido (≈200 ppp) con su tamaño en puntos, para el Word.
 * Las celdas de `recortes` se cortan aparte (null si están vacías) y quedan en blanco en el fondo:
 * así en Word cada una se puede borrar y reescribir sin que quede la letra original debajo.
 */
export async function paginasComoImagen(
  bytes: Uint8Array,
  recortes: RecorteCelda[] = [],
): Promise<{ fondos: Array<{ jpeg: Uint8Array; anchoPt: number; altoPt: number }>; celdas: Array<Uint8Array | null> }> {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  const fondos: Array<{ jpeg: Uint8Array; anchoPt: number; altoPt: number }> = [];
  const celdas: Array<Uint8Array | null> = recortes.map(() => null);
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const k = escalaSegura(base.width, base.height, 200 / 72);
    const vp = page.getViewport({ scale: k });
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(vp.width), height: Math.round(vp.height) });
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    for (let i = 0; i < recortes.length; i++) {
      const r = recortes[i];
      if (r.pagina !== n - 1) continue;
      const x = Math.round(r.x * k);
      const y = Math.round(r.y * k);
      const w = Math.max(1, Math.round(r.ancho * k));
      const h = Math.max(1, Math.round(r.alto * k));
      const datos = ctx.getImageData(x, y, w, h).data;
      let oscuros = 0;
      for (let p = 0; p < datos.length; p += 4) if (datos[p] * 0.3 + datos[p + 1] * 0.59 + datos[p + 2] * 0.11 < 150) oscuros++;
      if (oscuros / (w * h) > 0.004) {
        const corte = Object.assign(document.createElement("canvas"), { width: w, height: h });
        corte.getContext("2d")!.drawImage(canvas, x, y, w, h, 0, 0, w, h);
        celdas[i] = await aJpeg(corte);
        liberar(corte);
      }
      ctx.fillStyle = "#fff";
      ctx.fillRect(x, y, w, h);
    }
    fondos.push({ jpeg: await aJpeg(canvas), anchoPt: base.width, altoPt: base.height });
    liberar(canvas);
  }
  await doc.destroy();
  return { fondos, celdas };
}
