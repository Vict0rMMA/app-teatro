import fs from "node:fs";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { formatCOP, hora12, titleCase } from "../format";
import type { RegistroPersona } from "./docx";

/** Planilla REGISTRO impresa como si la hubieran llenado a mano: fuentes manuscritas, trazo y tinta variables. */

export interface ManuscritoInput {
  evento: string;
  fecha: string; // YYYY-MM-DD
  horaCitacion: string;
  horaEvento: string;
  salida: string;
  coordinadorGeneral: string;
  coordinadorEvento: string;
  personas: RegistroPersona[];
  totals: { horas: number; valor: number };
  /** misma semilla = mismo "pulso"; cambia para obtener otra copia */
  semilla?: string;
}

const FUENTES = ["Caveat", "PatrickHand", "Kalam", "IndieFlower", "ShadowsIntoLight", "ReenieBeanie"] as const;
const DIR = path.join(process.cwd(), "assets", "fuentes");
const PAGE = { w: 792, h: 612 };
const FILAS = 20;
const COLS = [
  { k: "n", x: 42, w: 22 },
  { k: "nombre", x: 64, w: 164 },
  { k: "cedula", x: 228, w: 76 },
  { k: "telefono", x: 304, w: 74 },
  { k: "cargo", x: 378, w: 42 },
  { k: "llegada", x: 420, w: 54 },
  { k: "salida", x: 474, w: 54 },
  { k: "horas", x: 528, w: 46 },
  { k: "valor", x: 574, w: 52 },
  { k: "firma", x: 626, w: 124 },
] as const;
const TABLE_X0 = 42;
const TABLE_X1 = 750;
const HEAD_Y = 428; // borde superior del encabezado de la tabla
const HEAD_H = 24;
const ROW_H = 17;
const TINTAS = [rgb(0.08, 0.1, 0.35), rgb(0.05, 0.08, 0.3), rgb(0.1, 0.12, 0.4), rgb(0.07, 0.07, 0.12), rgb(0.12, 0.15, 0.45)];

/** PRNG determinista (mulberry32) para que la misma planilla salga igual al regenerarla. */
function prng(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 3432918353) << 13 | h >>> 19;
  let a = h >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (lo: number, hi: number) => lo + next() * (hi - lo);
  const pick = <T>(arr: readonly T[]) => arr[Math.floor(next() * arr.length)];
  return { next, between, pick };
}
type Rng = ReturnType<typeof prng>;

interface Ctx {
  doc: PDFDocument;
  fonts: Record<(typeof FUENTES)[number], PDFFont>;
  sans: PDFFont;
  sansBold: PDFFont;
  logo: Awaited<ReturnType<PDFDocument["embedPng"]>> | null;
  rng: Rng;
}

/** Fuentes que no tienen todos los caracteres (ñ, tildes) se reemplazan carácter a carácter por seguridad. */
function safeChar(font: PDFFont, ch: string): string {
  try {
    font.widthOfTextAtSize(ch, 10);
    return ch;
  } catch {
    return ch.normalize("NFD").replace(/[̀-ͯ]/g, "") || "?";
  }
}

interface Pluma {
  font: PDFFont;
  size: number;
  color: ReturnType<typeof rgb>;
  /** inclinación base en grados (negativa = hacia la derecha) */
  slant: number;
  /** cuánto "tiembla" el trazo (1 = normal) */
  temblor: number;
}

function nuevaPluma(ctx: Ctx, size: number, fuente?: (typeof FUENTES)[number]): Pluma {
  const { rng } = ctx;
  return {
    font: ctx.fonts[fuente ?? rng.pick(FUENTES.slice(0, 4))],
    size: size * rng.between(0.9, 1.1),
    color: rng.pick(TINTAS),
    slant: rng.between(-4, 2),
    temblor: rng.between(0.7, 1.5),
  };
}

function ancho(p: Pluma, text: string) {
  return [...text].reduce((s, ch) => s + p.font.widthOfTextAtSize(safeChar(p.font, ch), p.size), 0);
}

/** Escribe `text` carácter por carácter con tamaño, altura, giro y separación distintos; se achica para caber en `maxW`. */
function escribir(ctx: Ctx, page: PDFPage, text: string, x: number, y: number, maxW: number, base: Pluma, align: "left" | "center" = "left") {
  if (!text) return;
  const p = { ...base };
  const w0 = ancho(p, text);
  if (w0 > maxW) p.size *= maxW / w0;
  const { rng } = ctx;
  let cx = align === "center" ? x + (maxW - Math.min(w0, maxW)) / 2 : x;
  let deriva = rng.between(-0.6, 0.6); // la línea sube o baja suavemente, como al escribir a mano
  const pendiente = rng.between(-0.08, 0.08) * p.size * 0.1;
  for (const raw of text) {
    const ch = safeChar(p.font, raw);
    const t = p.temblor;
    const size = p.size * rng.between(0.92, 1.08);
    deriva += rng.between(-0.12, 0.12) * t;
    const dy = deriva + rng.between(-0.35, 0.35) * t;
    if (ch !== " ") {
      page.drawText(ch, {
        x: cx,
        y: y + dy,
        size,
        font: p.font,
        color: p.color,
        opacity: rng.between(0.82, 1),
        rotate: degrees(p.slant * -0.5 + rng.between(-2.5, 2.5) * t),
      });
    }
    cx += p.font.widthOfTextAtSize(ch, size) * rng.between(0.94, 1.08);
    deriva += pendiente;
  }
}

function linea(page: PDFPage, x0: number, y0: number, x1: number, y1: number, th = 0.8) {
  page.drawLine({ start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness: th, color: rgb(0, 0, 0) });
}

function sans(page: PDFPage, font: PDFFont, text: string, x: number, y: number, size: number, opts: { center?: number } = {}) {
  const dx = opts.center != null ? (opts.center - font.widthOfTextAtSize(text, size)) / 2 : 0;
  page.drawText(text, { x: x + dx, y, size, font, color: rgb(0, 0, 0) });
}

/** Rúbrica: iniciales + apellido, nombre con inicial, o garabato; imita las firmas de la planilla real. */
function firmar(ctx: Ctx, page: PDFPage, nombre: string, x: number, y: number, w: number, h: number) {
  const { rng } = ctx;
  const partes = titleCase(nombre).split(/\s+/).filter(Boolean);
  const primero = partes[0] ?? "";
  const apellido = partes.length > 2 ? partes[partes.length - 2] : partes[1] ?? "";
  const modo = rng.next();
  if (modo < 0.45) {
    const texto = `${primero} ${apellido ? apellido[0] + "." : ""}`.trim();
    escribir(ctx, page, texto, x + 6, y + 3, w - 12, nuevaPluma(ctx, 11));
  } else if (modo < 0.62) {
    escribir(ctx, page, `${primero} ${apellido}`.trim(), x + 4, y + 3, w - 8, nuevaPluma(ctx, 10.5));
  } else {
    garabato(ctx, page, x + 4, y + 2, w - 8, h - 5, primero);
  }
}

/** Trazo continuo con curvas: empieza con la letra inicial y termina en un rasgo largo. */
function garabato(ctx: Ctx, page: PDFPage, x: number, y: number, w: number, h: number, primero: string) {
  const { rng } = ctx;
  const color = rng.pick(TINTAS);
  if (primero) escribir(ctx, page, primero[0], x, y + 1, 10, nuevaPluma(ctx, 11), "left");
  const n = Math.round(rng.between(5, 9));
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) pts.push([x + 8 + (i / n) * (w - 12) * rng.between(0.8, 0.98), y + h * rng.between(0.1, 0.9)]);
  let d = `M ${pts[0][0]} ${-pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [px, py] = pts[i - 1];
    const [cx, cy] = pts[i];
    const qy = Math.min(y + h, Math.max(y, py + rng.between(-h, h) * 0.8));
    d += ` Q ${px + (cx - px) * 0.5} ${-qy} ${cx} ${-cy}`;
  }
  page.drawSvgPath(d, { x: 0, y: 0, borderColor: color, borderWidth: rng.between(0.6, 1.1), borderOpacity: 0.9 });
  if (rng.next() < 0.5) {
    const yl = y + h * rng.between(0.2, 0.45);
    page.drawSvgPath(`M ${x + w * 0.3} ${-yl} L ${x + w} ${-(yl + rng.between(-2, 2))}`, { x: 0, y: 0, borderColor: color, borderWidth: 0.6 });
  }
}

function fechaDMA(iso: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function encabezado(ctx: Ctx, page: PDFPage, i: ManuscritoInput) {
  const { sans: f, sansBold: fb, rng } = ctx;
  // Caja superior: logo + título
  const top = 570;
  const bot = 524;
  page.drawRectangle({ x: TABLE_X0, y: bot, width: TABLE_X1 - TABLE_X0, height: top - bot, borderColor: rgb(0, 0, 0), borderWidth: 0.9 });
  linea(page, 392, bot, 392, top, 0.9);
  if (ctx.logo) {
    const h = 34;
    const w = (ctx.logo.width / ctx.logo.height) * h;
    page.drawImage(ctx.logo, { x: 217 - w / 2, y: bot + 6, width: w, height: h });
  }
  sans(page, fb, "FORMATO DE REGISTRO DE PERSONAL LOGÍSTICO", 392, 551, 8.5, { center: TABLE_X1 - 392 });
  sans(page, fb, "TEATRO GABRIEL OBREGÓN BOTERO", 392, 539, 8.5, { center: TABLE_X1 - 392 });

  // Datos del evento (rótulos impresos + subrayado + texto a mano)
  const campos: Array<[string, number, number, number, string]> = [
    ["NOMBRE DEL EVENTO:", 42, 500, 300, titleCase(i.evento)],
    ["FECHA:", 42, 478, 80, fechaDMA(i.fecha)],
    ["HORA CITACIÓN:", 152, 478, 74, hora12(i.horaCitacion, true)],
    ["HORA EVENTO:", 322, 478, 74, hora12(i.horaEvento, true)],
    ["HORA FINALIZACIÓN:", 484, 478, 74, hora12(i.salida, true)],
    ["FIRMA COORDINADOR GENERAL:", 42, 456, 150, i.coordinadorGeneral],
    ["FIRMA COORDINADOR EVENTO:", 400, 456, 150, i.coordinadorEvento],
  ];
  for (const [rotulo, x, y, wCampo, valor] of campos) {
    sans(page, fb, rotulo, x, y, 7);
    const x0 = x + fb.widthOfTextAtSize(rotulo, 7) + 3;
    linea(page, x0, y - 1.5, x0 + wCampo, y - 1.5, 0.6);
    if (!valor) continue;
    const esFirma = rotulo.startsWith("FIRMA");
    const pluma = nuevaPluma(ctx, esFirma ? 13 : 11, esFirma ? "Caveat" : rng.pick(["PatrickHand", "Kalam", "Caveat"] as const));
    escribir(ctx, page, esFirma ? titleCase(valor) : valor, x0 + 4, y + 0.5, wCampo - 8, pluma, "center");
  }
}

function tablaVacia(ctx: Ctx, page: PDFPage) {
  const { sansBold: fb } = ctx;
  const yBot = HEAD_Y - HEAD_H - FILAS * ROW_H;
  page.drawRectangle({ x: TABLE_X0, y: HEAD_Y - HEAD_H, width: TABLE_X1 - TABLE_X0, height: HEAD_H, color: rgb(0.62, 0.62, 0.62), borderColor: rgb(0, 0, 0), borderWidth: 0.9 });
  const rotulos: Record<string, string[]> = {
    n: ["N°"],
    nombre: ["NOMBRE COMPLETO"],
    cedula: ["CEDULA"],
    telefono: ["TELÉFONO"],
    cargo: ["CARGO"],
    llegada: ["LLEGADA"],
    salida: ["SALIDA"],
    horas: ["TOTAL,", "HORAS"],
    valor: ["VALOR", "PAGADO"],
    firma: ["FIRMA"],
  };
  for (const c of COLS) {
    const r = rotulos[c.k];
    r.forEach((t, idx) => sans(page, fb, t, c.x, HEAD_Y - 10 - idx * 8 - (r.length === 1 ? 4 : 0), 6.5, { center: c.w }));
    if (c.x > TABLE_X0) linea(page, c.x, HEAD_Y, c.x, yBot, 0.8);
  }
  linea(page, TABLE_X0, HEAD_Y, TABLE_X1, HEAD_Y, 0.9);
  linea(page, TABLE_X0, yBot, TABLE_X1, yBot, 0.9);
  linea(page, TABLE_X0, HEAD_Y, TABLE_X0, yBot, 0.9);
  linea(page, TABLE_X1, HEAD_Y, TABLE_X1, yBot, 0.9);
  for (let r = 0; r < FILAS; r++) {
    const y = HEAD_Y - HEAD_H - r * ROW_H;
    linea(page, TABLE_X0, y, TABLE_X1, y, 0.8);
    sans(page, ctx.sans, String(r + 1), COLS[0].x, y - 12, 6.5, { center: COLS[0].w });
  }
}

function filaY(r: number) {
  return HEAD_Y - HEAD_H - r * ROW_H - ROW_H; // borde inferior de la fila
}

function escribirFila(ctx: Ctx, page: PDFPage, r: number, p: RegistroPersona) {
  const { rng } = ctx;
  const yb = filaY(r) + 4.5;
  const col = (k: string) => COLS.find((c) => c.k === k)!;
  // Cada persona copió su fila con "su" pulso: una pluma para texto largo y otra más pequeña para números.
  const texto = nuevaPluma(ctx, 10.5);
  const numeros = { ...texto, size: texto.size * rng.between(0.78, 0.92) };
  const put = (k: string, v: string, pl: Pluma, center = false) => {
    const c = col(k);
    escribir(ctx, page, v, c.x + 3, yb, c.w - 6, pl, center ? "center" : "left");
  };
  put("nombre", titleCase(p.nombre), texto);
  put("cedula", p.cedula ?? "", numeros);
  put("telefono", p.telefono ?? "", numeros);
  put("cargo", p.cargo, { ...texto, size: 11 }, true);
  put("llegada", hora12(p.llegada, true), texto, true);
  put("salida", hora12(p.salida, true), texto, true);
  put("horas", p.horas == null ? "" : String(p.horas).replace(".", ","), texto, true);
  put("valor", p.valor == null ? "" : formatCOP(p.valor).replace("$", ""), texto, true);
  const f = col("firma");
  firmar(ctx, page, p.nombre, f.x, filaY(r), f.w, ROW_H);
}

/** Genera el PDF (una página por cada 20 personas; el total va en la fila siguiente a la última persona). */
export async function renderRegistroManuscrito(input: ManuscritoInput): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const fonts = {} as Ctx["fonts"];
  for (const n of FUENTES) fonts[n] = await doc.embedFont(fs.readFileSync(path.join(DIR, `${n}.ttf`)), { subset: false });
  const logoPath = path.join(process.cwd(), "public", "logo-teatro-udem.png");
  const ctx: Ctx = {
    doc,
    fonts,
    sans: await doc.embedFont(StandardFonts.Helvetica),
    sansBold: await doc.embedFont(StandardFonts.HelveticaBold),
    logo: fs.existsSync(logoPath) ? await doc.embedPng(fs.readFileSync(logoPath)) : null,
    rng: prng(input.semilla ?? `${input.evento}|${input.fecha}`),
  };

  const filas: Array<RegistroPersona | "total"> = [...input.personas, "total"];
  const paginas = Math.max(1, Math.ceil(filas.length / FILAS));
  for (let pg = 0; pg < paginas; pg++) {
    const page = doc.addPage([PAGE.w, PAGE.h]);
    encabezado(ctx, page, input);
    tablaVacia(ctx, page);
    filas.slice(pg * FILAS, (pg + 1) * FILAS).forEach((f, r) => {
      if (f !== "total") return escribirFila(ctx, page, r, f);
      const yb = filaY(r) + 4.5;
      const pluma = nuevaPluma(ctx, 11, "Caveat");
      const h = COLS.find((c) => c.k === "horas")!;
      const v = COLS.find((c) => c.k === "valor")!;
      escribir(ctx, page, "Total", h.x + 3, yb, h.w - 6, pluma, "center");
      escribir(ctx, page, formatCOP(input.totals.valor).replace("$", ""), v.x + 2, yb, v.w - 4, pluma, "center");
    });
  }
  return Buffer.from(await doc.save());
}
