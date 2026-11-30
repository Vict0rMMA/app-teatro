/**
 * Escribe encima del PDF original (pdf-lib: se carga y se dibuja; no se toca nada más) con letra de
 * mano: una "pluma" (letra y tinta) por fila y pequeñas variaciones de tamaño, giro y altura por carácter.
 * Funciona igual en el navegador y en Node (pruebas); nada se guarda.
 */
import fontkit from "@pdf-lib/fontkit";
import { degrees, PDFDocument, rgb, type PDFFont } from "pdf-lib";
import type { PaginaGeo, Trazo } from "./completar";

/** Generador pseudoaleatorio con semilla (mulberry32): otra semilla, otra "mano". */
function azar(semilla: number) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function escribirPdf(original: Uint8Array, trazos: Trazo[], geos: PaginaGeo[], fuentes: Uint8Array[], semilla: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(original, { ignoreEncryption: true });
  pdf.registerFontkit(fontkit);
  const letras: PDFFont[] = [];
  for (const f of fuentes) letras.push(await pdf.embedFont(f, { subset: true }));
  const paginas = pdf.getPages();
  const rnd = azar(semilla);
  const u = (a: number, b: number) => a + (b - a) * rnd();

  // Una pluma por fila: letra y tinta fijas en toda la fila.
  const plumas = new Map<number, { font: PDFFont; tinta: ReturnType<typeof rgb> }>();
  const pluma = (n: number) => {
    if (!plumas.has(n)) {
      const g = u(0.04, 0.14);
      plumas.set(n, { font: letras[Math.floor(rnd() * letras.length)], tinta: rgb(g, g, g + u(0, 0.06)) });
    }
    return plumas.get(n)!;
  };

  const imagenes = new Map<Uint8Array, Awaited<ReturnType<typeof pdf.embedPng>>>();
  for (const t of trazos) {
    const page = paginas[t.pagina];
    const geo = geos[t.pagina];
    if (!page || !geo || (!t.texto && !t.imagen)) continue;
    if (t.tapar) {
      // Las cuatro esquinas en coordenadas del PDF (sirve aunque la página venga rotada).
      const esquinas = [geo.aPdf(t.tapar.x0, t.tapar.y0), geo.aPdf(t.tapar.x1, t.tapar.y0), geo.aPdf(t.tapar.x0, t.tapar.y1), geo.aPdf(t.tapar.x1, t.tapar.y1)];
      const xs = esquinas.map((e) => e[0]);
      const ys = esquinas.map((e) => e[1]);
      page.drawRectangle({ x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys), color: rgb(1, 1, 1) });
    }
    if (t.imagen) {
      // Firma: cabe en la celda sin deformarse, a la izquierda y apoyada sobre la línea.
      let png = imagenes.get(t.imagen);
      if (!png) {
        png = await pdf.embedPng(t.imagen);
        imagenes.set(t.imagen, png);
      }
      const W = t.celda.x1 - t.celda.x0;
      const H = t.celda.y1 - t.celda.y0;
      const prop = png.width / Math.max(png.height, 1);
      const alto = Math.min(H * (t.firmaPersonal ? 0.85 : 1), W / prop);
      const ancho = alto * prop;
      const x = t.firmaPersonal ? t.celda.x0 + (W - ancho) / 2 : t.celda.x0;
      const y = t.firmaPersonal ? t.celda.y0 + (H - alto) / 2 : t.celda.y1 - alto;
      const [ax, ay] = geo.aPdf(x, y + alto);
      const [bx, by] = geo.aPdf(x + ancho, y);
      page.drawImage(png, { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay), ...(t.firmaPersonal ? { rotate: degrees(u(-1.5, 1.5)), x: Math.min(ax, bx) + u(-0.4, 0.4), y: Math.min(ay, by) + u(-0.4, 0.4) } : {}) });
      continue;
    }
    const { font, tinta } = pluma(t.pluma);
    const ancho = t.celda.x1 - t.celda.x0;
    const alto = t.celda.y1 - t.celda.y0;
    // Tamaño ≈ 55 % del alto de la fila, sin pasar del 84 % del ancho de la celda.
    const anchoPx = (pt: number) => font.widthOfTextAtSize(t.texto, pt) * geo.pxPorPt;
    let pt = (alto * (t.escala ?? 0.55)) / geo.pxPorPt;
    if (anchoPx(pt) > ancho * 0.84) pt *= (ancho * 0.84) / anchoPx(pt);
    const tamPx = pt * geo.pxPorPt;
    const capPx = font.heightAtSize(pt, { descender: false }) * geo.pxPorPt * 0.72;

    // Dirección "derecha" de la página en coordenadas PDF (por si la página viene rotada).
    const [ox, oy] = geo.aPdf(0, 0);
    const [dx, dy] = geo.aPdf(1, 0);
    const angulo = (Math.atan2(dy - oy, dx - ox) * 180) / Math.PI;

    let x = t.izquierda ? t.celda.x0 + u(0, 0.25) * tamPx : t.celda.x0 + (ancho - anchoPx(pt)) / 2 + u(-0.04, 0.04) * tamPx;
    const base = t.celda.y0 + alto / 2 + capPx / 2 + u(-0.05, 0.05) * tamPx;
    for (const ch of t.texto) {
      const s = pt * u(0.94, 1.06);
      const y = base + u(-0.045, 0.045) * tamPx;
      if (ch.trim()) {
        const [X, Y] = geo.aPdf(x, y);
        page.drawText(ch, { x: X, y: Y, size: s, font, color: tinta, rotate: degrees(angulo + u(-4, 4)) });
      }
      x += font.widthOfTextAtSize(ch, s) * geo.pxPorPt * u(0.97, 1.05);
    }
  }
  return pdf.save();
}

/** Foto o escaneo (JPG/PNG) → PDF de una página con la imagen entera. */
export async function imagenAPdf(bytes: Uint8Array, tipo: "image/jpeg" | "image/png"): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const img = tipo === "image/png" ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  // 150 ppp: una foto de 3000 px de ancho queda de ~51 cm; el visor la ajusta.
  const k = 72 / 150;
  const page = pdf.addPage([img.width * k, img.height * k]);
  page.drawImage(img, { x: 0, y: 0, width: img.width * k, height: img.height * k });
  return pdf.save();
}
