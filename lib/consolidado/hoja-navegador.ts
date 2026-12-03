/**
 * Planillas OPC y SLYA en el navegador: reconoce si el PDF es una de ellas, saca la imagen de cada página
 * (para leerla con Gemini) y, sin Gemini, lee la SLYA con el texto del PDF y las medidas de la plantilla.
 */
import { escalaSegura, liberar, pdfjs } from "@/lib/general/navegador";
import { SLYA } from "@/lib/opc/plantillas";
import { esSlya, type LecturaHoja } from "./lectura";

interface ItemTexto {
  str: string;
  transform: number[];
  width: number;
}

export interface FotoPlanilla {
  tipo: "opc" | "slya";
  /** JPEG en base64 de cada página de la planilla (máx. 4) */
  imagenes: Array<{ base64: string; mediaType: "image/jpeg" }>;
}

const aBase64 = (c: HTMLCanvasElement) => c.toDataURL("image/jpeg", 0.85).split(",")[1] ?? "";

/** Null si el PDF no es una planilla OPC/SLYA (carta horizontal con el título del formato). */
export async function fotografiarPlanilla(bytes: Uint8Array): Promise<FotoPlanilla | null> {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  try {
    let tipo: FotoPlanilla["tipo"] | null = null;
    const imagenes: FotoPlanilla["imagenes"] = [];
    for (let n = 1; n <= Math.min(doc.numPages, 4); n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      if (Math.abs(base.width - 792) > 12 || Math.abs(base.height - 612) > 12) continue;
      const texto = ((await page.getTextContent().catch(() => ({ items: [] }))).items as ItemTexto[]).map((i) => i.str).join(" ");
      if (!/FORMATO\s+DE\s+REGISTRO\s+DE\s+PERSONAL/i.test(texto)) continue;
      tipo ??= esSlya(texto) ? "slya" : "opc";
      // ~1700 px de ancho: se lee bien la letra sin pasar del tamaño que acepta el servidor
      const vp = page.getViewport({ scale: escalaSegura(base.width, base.height, 1700 / base.width) });
      const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(vp.width), height: Math.round(vp.height) });
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      imagenes.push({ base64: aBase64(canvas), mediaType: "image/jpeg" });
      liberar(canvas);
    }
    return tipo ? { tipo, imagenes } : null;
  } finally {
    await doc.destroy();
  }
}

/** SLYA sin Gemini: texto del PDF ubicado en las líneas y columnas de la plantilla. */
export async function slyaDeTexto(bytes: Uint8Array): Promise<LecturaHoja | null> {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  try {
    const page = await doc.getPage(1);
    const vp = page.getViewport({ scale: 1 });
    const items = ((await page.getTextContent()).items as ItemTexto[])
      .filter((i) => i.str?.trim() && i.transform)
      .map((i) => {
        const [x, y] = vp.convertToViewportPoint(i.transform[4], i.transform[5]);
        const alto = Math.hypot(i.transform[2], i.transform[3]);
        return { x0: x, x1: x + i.width, cy: y - alto * 0.35, t: i.str.trim() };
      });
    const unir = (l: typeof items) =>
      l
        .sort((a, b) => a.x0 - b.x0)
        .map((i) => i.t)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
    const enLinea = (c: { x0: number; x1: number; linea: number }) =>
      unir(items.filter((i) => (i.x0 + i.x1) / 2 >= c.x0 && (i.x0 + i.x1) / 2 <= c.x1 && i.cy >= c.linea - 16 && i.cy <= c.linea + 3));
    const C = SLYA.campos;
    const filas = SLYA.filas.map((f) => {
      const en = (col: { x0: number; x1: number }) =>
        unir(items.filter((i) => (i.x0 + i.x1) / 2 >= col.x0 && (i.x0 + i.x1) / 2 <= col.x1 && i.cy >= f.y0 && i.cy <= f.y1));
      const K = SLYA.columnas;
      return { evento: en(K.evento), fecha: en(K.fecha), llegada: en(K.llegada), salida: en(K.salida), horas: en(K.horas), valor: en(K.valor) };
    });
    return {
      tipo: "slya",
      encabezado: {
        dependencia: enLinea(C.dependencia),
        area: enLinea(C.area),
        proyecto: enLinea(C.proyecto),
        centroCostos: enLinea(C.centroCostos),
        cuenta: enLinea(C.cuenta),
        coordinador: enLinea(C.nombreCoordinador),
        cedulaCoordinador: enLinea(C.cedulaCoordinador),
      },
      filas: filas.filter((f) => f.evento),
      total: "",
    };
  } finally {
    await doc.destroy();
  }
}
