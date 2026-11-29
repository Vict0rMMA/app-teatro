import fs from "node:fs";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { degrees, rgb, type PDFDocument, type PDFFont, type PDFPage } from "pdf-lib";

/** Escritura "a mano" sobre un PDF: fuente manuscrita, tamaño, altura, giro y separación distintos en cada letra. */

const FUENTES = ["Caveat", "PatrickHand", "Kalam", "IndieFlower"] as const;
const DIR = path.join(process.cwd(), "assets", "fuentes");
const TINTAS = [rgb(0.08, 0.1, 0.35), rgb(0.05, 0.08, 0.3), rgb(0.1, 0.12, 0.4), rgb(0.07, 0.07, 0.12), rgb(0.12, 0.15, 0.45)];

/** PRNG determinista (mulberry32): la misma semilla da el mismo "pulso". */
function prng(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) h = (Math.imul(h ^ seed.charCodeAt(i), 3432918353) << 13) | (h >>> 19);
  let a = h >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, between: (lo: number, hi: number) => lo + next() * (hi - lo), pick: <T>(arr: readonly T[]) => arr[Math.floor(next() * arr.length)] };
}

export interface Escritura {
  fonts: Record<(typeof FUENTES)[number], PDFFont>;
  rng: ReturnType<typeof prng>;
}

export async function prepararEscritura(doc: PDFDocument, semilla: string): Promise<Escritura> {
  doc.registerFontkit(fontkit);
  const fonts = {} as Escritura["fonts"];
  // Sin subset: con subset algunas fuentes pierden letras.
  for (const n of FUENTES) fonts[n] = await doc.embedFont(fs.readFileSync(path.join(DIR, `${n}.ttf`)), { subset: false });
  return { fonts, rng: prng(semilla) };
}

export interface Pluma {
  font: PDFFont;
  size: number;
  color: ReturnType<typeof rgb>;
  slant: number;
  temblor: number;
}

/** Una pluma por persona/fila: misma letra y tinta en toda la fila, como si la escribiera una sola mano. */
export function nuevaPluma(e: Escritura, size: number): Pluma {
  const { rng } = e;
  return {
    font: e.fonts[rng.pick(FUENTES)],
    size: size * rng.between(0.92, 1.08),
    color: rng.pick(TINTAS),
    slant: rng.between(-4, 2),
    temblor: rng.between(0.7, 1.4),
  };
}

function seguro(font: PDFFont, ch: string): string {
  try {
    font.widthOfTextAtSize(ch, 10);
    return ch;
  } catch {
    return ch.normalize("NFD").replace(/[̀-ͯ]/g, "") || "?";
  }
}

function ancho(p: Pluma, text: string) {
  return [...text].reduce((s, ch) => s + p.font.widthOfTextAtSize(seguro(p.font, ch), p.size), 0);
}

/** Escribe carácter por carácter; se achica para caber en `maxW`. */
export function escribir(e: Escritura, page: PDFPage, text: string, x: number, y: number, maxW: number, base: Pluma, align: "left" | "center" = "left") {
  if (!text) return;
  const p = { ...base };
  const w0 = ancho(p, text);
  // 8 % de margen: el ancho real varía un poco por letra
  if (w0 > maxW * 0.92) p.size *= (maxW * 0.92) / w0;
  const { rng } = e;
  let cx = align === "center" ? x + (maxW - Math.min(w0, maxW * 0.92)) / 2 : x;
  let deriva = rng.between(-0.5, 0.5);
  for (const raw of text) {
    const ch = seguro(p.font, raw);
    const t = p.temblor;
    const size = p.size * rng.between(0.93, 1.07);
    deriva += rng.between(-0.1, 0.1) * t;
    if (ch !== " ") {
      page.drawText(ch, {
        x: cx,
        y: y + deriva + rng.between(-0.3, 0.3) * t,
        size,
        font: p.font,
        color: p.color,
        opacity: rng.between(0.85, 1),
        rotate: degrees(p.slant * -0.5 + rng.between(-2.5, 2.5) * t),
      });
    }
    cx += p.font.widthOfTextAtSize(ch, size) * rng.between(0.95, 1.07);
  }
}
