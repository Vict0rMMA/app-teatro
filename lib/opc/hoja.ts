/**
 * Planilla OPC firmada (la que cada persona llena con su nombre, cédula, teléfono y firma, p. ej. en
 * Goodnotes): se encuentran las filas de la tabla mirando las líneas de la página (hay hojas de 6 y de
 * 10 filas, con alturas un poco distintas) y se sabe qué filas tienen persona, firma o ya traen horas.
 * Las columnas y las líneas del encabezado son las de la plantilla oficial. Todo en el navegador o en
 * pruebas: nada sale del equipo.
 */
import type { Rect } from "@/lib/general/cuadricula";
import type { Trazo } from "@/lib/general/completar";
import { horaOpc, horasOpc, valorOpc } from "./formato";
import { OPC } from "./plantillas";

/** Página en escala de grises con `k` píxeles por punto (coordenadas desde arriba a la izquierda). */
export interface RasterPt {
  w: number;
  h: number;
  gris: Uint8Array;
  k: number;
}

export interface FilaHoja {
  /** número de la fila en la hoja (1, 2, …) */
  n: number;
  y0: number;
  y1: number;
  conNombre: boolean;
  conFirma: boolean;
  /** ya trae algo en LLEGADA…VALOR: no se toca */
  yaLlena: boolean;
}

export type CampoOpc = keyof typeof OPC.campos;

export interface HojaDetectada {
  filas: FilaHoja[];
  /** celda del valor total (debajo de la última fila), si se encontró */
  total: Rect | null;
  /** campos del encabezado que ya vienen escritos a mano */
  encabezadoEscrito: CampoOpc[];
}

const OSCURO = 150;

/** Proporción de tinta dentro de un rectángulo en puntos, dejando un margen para no contar las líneas. */
export function tintaPt(r: RasterPt, c: Rect, mx = 0.12, my = 0.22): number {
  const ancho = c.x1 - c.x0;
  const alto = c.y1 - c.y0;
  const x0 = Math.max(0, Math.round((c.x0 + ancho * mx) * r.k));
  const x1 = Math.min(r.w, Math.round((c.x1 - ancho * mx) * r.k));
  const y0 = Math.max(0, Math.round((c.y0 + alto * my) * r.k));
  const y1 = Math.min(r.h, Math.round((c.y1 - alto * my) * r.k));
  if (x1 <= x0 || y1 <= y0) return 0;
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (r.gris[y * r.w + x] < OSCURO) n++;
  return n / ((x1 - x0) * (y1 - y0));
}

/** Líneas horizontales (en puntos) que cruzan casi todo el ancho entre x0 y x1, dentro de [desde, hasta]. */
function lineas(r: RasterPt, x0: number, x1: number, desde: number, hasta: number, minimo = 0.8): number[] {
  const px0 = Math.round(x0 * r.k);
  const px1 = Math.round(x1 * r.k);
  const filas: number[] = [];
  for (let y = Math.round(desde * r.k); y < Math.min(r.h, Math.round(hasta * r.k)); y++) {
    let n = 0;
    for (let x = px0; x < px1; x++) if (r.gris[y * r.w + x] < OSCURO) n++;
    if (n / (px1 - px0) >= minimo) filas.push(y / r.k);
  }
  // Líneas dobles o gruesas (a menos de 2 pt) cuentan como una.
  const out: number[] = [];
  for (const y of filas) if (!out.length || y - out[out.length - 1] > 2) out.push(y);
  return out;
}

export function detectarHojaOpc(r: RasterPt): HojaDetectada | null {
  const izq = OPC.bordesX[0];
  const der = OPC.bordesX[OPC.bordesX.length - 1];
  // Bordes de filas: desde la línea bajo el encabezado de la tabla (≈ 364 pt) hasta el final de la página.
  const bordes = lineas(r, izq + 4, der - 4, 352, 600);
  const filas: Array<{ y0: number; y1: number }> = [];
  for (let i = 0; i + 1 < bordes.length; i++) {
    const alto = bordes[i + 1] - bordes[i];
    if (alto < 12 || alto > 26) break;
    filas.push({ y0: bordes[i], y1: bordes[i + 1] });
  }
  if (filas.length < 3) return null;

  // Total: el recuadro corto (columnas TOTAL HORAS y VALOR) justo debajo de la última fila.
  const ultima = filas[filas.length - 1].y1;
  const v = OPC.columnas.valor;
  const fondo = lineas(r, OPC.columnas.horas.x0 + 3, v.x1 - 3, ultima + 8, ultima + 30, 0.7)[0];
  const total = fondo ? { x0: v.x0, x1: v.x1, y0: ultima, y1: fondo } : null;

  const c = OPC.columnas;
  const celda = (col: { x0: number; x1: number }, f: { y0: number; y1: number }) => ({ x0: col.x0, x1: col.x1, y0: f.y0, y1: f.y1 });
  const firma = { x0: c.valor.x1, x1: der };
  const resultado: FilaHoja[] = filas.map((f, i) => ({
    n: i + 1,
    y0: f.y0,
    y1: f.y1,
    conNombre: tintaPt(r, celda(c.nombre, f), 0.04) > 0.008,
    conFirma: tintaPt(r, celda(firma, f), 0.04) > 0.004,
    yaLlena: (["llegada", "salida", "horas", "valor"] as const).some((k) => tintaPt(r, celda(c[k], f)) > 0.02),
  }));

  // Encabezado: hay tinta justo encima de la línea del campo.
  const encabezadoEscrito = (Object.keys(OPC.campos) as CampoOpc[]).filter((k) => {
    const l = OPC.campos[k];
    return tintaPt(r, { x0: l.x0 + 2, x1: l.x1 - 2, y0: l.linea - 12, y1: l.linea - 2.5 }, 0, 0) > 0.006;
  });
  return { filas: resultado, total, encabezadoEscrito };
}

// ---- Qué escribir ----

export type CampoFilaOpc = "nombre" | "llegada" | "salida" | "horas" | "valor";

export interface FilaAEscribir {
  pagina: number;
  y0: number;
  y1: number;
  llegada: string;
  salida: string;
  horas: number | null;
  valor: number | null;
  nombre?: string;
  /** Si se define, solo se reemplazan estos campos; vacío permite borrar un dato mal leído. */
  camposCorregidos?: CampoFilaOpc[];
}

/** Celdas de cada persona, el total y los campos vacíos del encabezado. */
export function trazosHojaOpc(
  filas: FilaAEscribir[],
  total: { pagina: number; celda: Rect; valor: number; tapar?: boolean } | null,
  encabezado: Array<{ pagina: number; campo: CampoOpc; texto: string; corregir?: boolean; imagen?: Uint8Array }>,
): Trazo[] {
  const c = OPC.columnas;
  const trazos: Trazo[] = [];
  filas.forEach((f, i) => {
    const celdas: Array<[Exclude<CampoFilaOpc, "nombre">, { x0: number; x1: number }, string]> = [
      ["llegada", c.llegada, horaOpc(f.llegada)],
      ["salida", c.salida, horaOpc(f.salida)],
      ["horas", c.horas, horasOpc(f.horas)],
      ["valor", c.valor, valorOpc(f.valor)],
    ];
    for (const [campo, col, texto] of celdas) {
      const corregido = f.camposCorregidos?.includes(campo) ?? false;
      if ((!f.camposCorregidos && !texto) || (f.camposCorregidos && !corregido)) continue;
      const celda = { x0: col.x0 + 2, x1: col.x1 - 2, y0: f.y0 + 1, y1: f.y1 - 1 };
      trazos.push({
        pagina: f.pagina,
        celda,
        texto,
        pluma: i,
        escala: 0.72,
        tapar: corregido
          ? { x0: col.x0 + 0.6, x1: col.x1 - 0.6, y0: f.y0 + 0.6, y1: f.y1 - 0.6 }
          : undefined,
      });
    }
    if (f.camposCorregidos?.includes("nombre")) {
      trazos.push({
        pagina: f.pagina,
        celda: { x0: c.nombre.x0 + 2, x1: c.nombre.x1 - 2, y0: f.y0 + 1, y1: f.y1 - 1 },
        texto: f.nombre ?? "",
        pluma: i,
        izquierda: true,
        escala: 0.72,
        tapar: { x0: c.nombre.x0 + 0.6, x1: c.nombre.x1 - 0.6, y0: f.y0 + 0.6, y1: f.y1 - 0.6 },
      });
    }
  });
  if (total && (total.valor > 0 || total.tapar)) {
    trazos.push({
      pagina: total.pagina,
      celda: { x0: total.celda.x0 + 2, x1: total.celda.x1 - 2, y0: total.celda.y0 + 1, y1: total.celda.y1 - 1 },
      texto: total.valor > 0 ? valorOpc(total.valor) : "",
      pluma: 5000,
      escala: 0.72,
      tapar: total.tapar
        ? { x0: total.celda.x0 + 0.6, x1: total.celda.x1 - 0.6, y0: total.celda.y0 + 0.6, y1: total.celda.y1 - 0.6 }
        : undefined,
    });
  }
  for (const e of encabezado) {
    const l = OPC.campos[e.campo];
    if (e.imagen) {
      trazos.push({ pagina: e.pagina, celda: { x0: l.x0 + 4, x1: Math.min(l.x1 - 4, l.x0 + 190), y0: l.linea - 28, y1: l.linea + 3 }, texto: "", pluma: 9000 + e.pagina, imagen: e.imagen });
      continue;
    }
    if (!e.texto.trim()) continue;
    // Corregir: se tapa lo escrito encima de la línea (sin borrar la línea). La firma nunca se tapa.
    const tapar = e.corregir && e.campo !== "firmaCoordinador" ? { x0: l.x0 + 0.5, x1: l.x1 - 0.5, y0: l.linea - 17, y1: l.linea - 1 } : undefined;
    trazos.push({ pagina: e.pagina, celda: { x0: l.x0 + 3, x1: l.x1 - 3, y0: l.linea - 13, y1: l.linea + 1.5 }, texto: e.texto.trim(), pluma: 1000 + e.pagina, izquierda: true, escala: 1, tapar });
  }
  return trazos;
}
