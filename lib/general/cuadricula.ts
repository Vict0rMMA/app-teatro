/**
 * Detecta la tabla del "FORMATO DE REGISTRO DE PERSONAL LOGÍSTICO" en una imagen de la página,
 * sin leer texto (la planilla viene escrita a mano: es tinta). Se buscan las líneas largas de la
 * cuadrícula por proyección de píxeles oscuros. Todo en coordenadas de píxeles de la imagen.
 */

export interface Raster {
  w: number;
  h: number;
  /** gris 0 (negro) … 255 (blanco), fila por fila */
  gris: Uint8Array;
}

export const COLUMNAS = ["n", "nombre", "cedula", "telefono", "cargo", "llegada", "salida", "horas", "valor", "firma"] as const;
export type Columna = (typeof COLUMNAS)[number];

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface FilaDetectada {
  /** celdas por columna */
  celdas: Record<Columna, Rect>;
  /** la celda NOMBRE tiene tinta */
  conNombre: boolean;
  conCedula: boolean;
  conTelefono: boolean;
  /** la celda FIRMA tiene tinta */
  conFirma: boolean;
  /** ya hay algo escrito en CARGO…VALOR (no se escribe encima) */
  yaLlena: boolean;
}

export interface Tabla {
  /** bordes verticales de las 10 columnas (11 valores) */
  xs: number[];
  encabezado: Rect;
  filas: FilaDetectada[];
}

/** Posiciones de los bordes en el formato oficial, como fracción del ancho de la tabla. */
const PLANTILLA = [65, 97, 353, 430, 518, 585, 662, 728, 795, 873, 1148].map((x) => (x - 65) / (1148 - 65));

const OSCURO = 130;

function oscuro(r: Raster, x: number, y: number) {
  return r.gris[y * r.w + x] < OSCURO;
}

/** Tramo oscuro más largo de una fila (tolera huecos de hasta `hueco` píxeles). */
function tramoFila(r: Raster, y: number, hueco: number): { largo: number; ini: number; fin: number } {
  let mejor = { largo: 0, ini: 0, fin: 0 };
  let ini = -1;
  let ultimo = -1;
  for (let x = 0; x < r.w; x++) {
    if (oscuro(r, x, y)) {
      if (ini < 0 || x - ultimo > hueco + 1) ini = x;
      ultimo = x;
      if (ultimo - ini + 1 > mejor.largo) mejor = { largo: ultimo - ini + 1, ini, fin: ultimo };
    }
  }
  return mejor;
}

/** Tramo oscuro más largo de una columna entre y0 e y1. */
function tramoColumna(r: Raster, x: number, y0: number, y1: number, hueco: number): number {
  let mejor = 0;
  let ini = -1;
  let ultimo = -1;
  for (let y = y0; y <= y1; y++) {
    if (oscuro(r, x, y)) {
      if (ini < 0 || y - ultimo > hueco + 1) ini = y;
      ultimo = y;
      mejor = Math.max(mejor, ultimo - ini + 1);
    }
  }
  return mejor;
}

/** Agrupa posiciones consecutivas (una línea gruesa ocupa varios píxeles) y devuelve su centro. */
function agrupar(pos: number[], dist: number): number[] {
  const out: number[][] = [];
  for (const p of pos) {
    const g = out[out.length - 1];
    if (g && p - g[g.length - 1] <= dist) g.push(p);
    else out.push([p]);
  }
  return out.map((g) => Math.round((g[0] + g[g.length - 1]) / 2));
}

const mediana = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];

/** Fracción de píxeles oscuros dentro del rectángulo, dejando un margen para no contar los bordes. */
export function tinta(r: Raster, c: Rect, margenX = 0.12, margenY = 0.2): number {
  const x0 = Math.round(c.x0 + (c.x1 - c.x0) * margenX);
  const x1 = Math.round(c.x1 - (c.x1 - c.x0) * margenX);
  const y0 = Math.round(c.y0 + (c.y1 - c.y0) * margenY);
  const y1 = Math.round(c.y1 - (c.y1 - c.y0) * margenY);
  let n = 0;
  let total = 0;
  for (let y = Math.max(0, y0); y <= Math.min(r.h - 1, y1); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(r.w - 1, x1); x++) {
      total++;
      if (oscuro(r, x, y)) n++;
    }
  }
  return total ? n / total : 0;
}

const HAY_TINTA = 0.006;

export function detectarTabla(r: Raster): Tabla | null {
  // 1. Líneas horizontales largas (≥ 45 % del ancho de la página).
  const hueco = Math.max(2, Math.round(r.w * 0.002));
  const candidatas: Array<{ y: number; ini: number; fin: number }> = [];
  for (let y = 0; y < r.h; y++) {
    const t = tramoFila(r, y, hueco);
    if (t.largo >= r.w * 0.45) candidatas.push({ y, ini: t.ini, fin: t.fin });
  }
  if (candidatas.length < 4) return null;

  // 2. La tabla de personal: el grupo más grande de líneas con el mismo inicio y fin.
  const tol = r.w * 0.02;
  let grupo: typeof candidatas = [];
  for (const c of candidatas) {
    const g = candidatas.filter((o) => Math.abs(o.ini - c.ini) <= tol && Math.abs(o.fin - c.fin) <= tol);
    if (g.length > grupo.length) grupo = g;
  }
  const todas = agrupar(
    grupo.map((g) => g.y),
    Math.max(3, Math.round(r.h * 0.003)),
  );
  if (todas.length < 3) return null;
  // Las filas de personas son la secuencia más larga de líneas igual de separadas (el recuadro del
  // logo también tiene líneas largas, pero no forma esa secuencia). El encabezado es la franja de arriba.
  const gaps = todas.slice(1).map((y, i) => y - todas[i]);
  const tipico = mediana(gaps.filter((g) => g > r.h * 0.01));
  let mejor = { ini: 0, fin: -1 };
  for (let i = 0; i < gaps.length; ) {
    if (gaps[i] < tipico * 0.75 || gaps[i] > tipico * 1.3) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < gaps.length && gaps[j + 1] >= tipico * 0.75 && gaps[j + 1] <= tipico * 1.3) j++;
    if (j - i > mejor.fin - mejor.ini) mejor = { ini: i, fin: j };
    i = j + 1;
  }
  if (mejor.fin < mejor.ini) return null;
  // Líneas de la tabla: la del borde superior del encabezado (si existe) + las de las filas.
  const ys = [...(mejor.ini >= 1 ? [todas[mejor.ini - 1]] : []), ...todas.slice(mejor.ini, mejor.fin + 2)];
  const sinEncabezado = mejor.ini < 1;
  const enTabla = grupo.filter((g) => g.y >= ys[0] - 3 && g.y <= ys[ys.length - 1] + 3);
  const left = mediana(enTabla.map((g) => g.ini));
  const right = mediana(enTabla.map((g) => g.fin));
  const top = ys[0];
  const bottom = ys[ys.length - 1];
  if (right - left < r.w * 0.45 || bottom - top < r.h * 0.15) return null;

  // 3. Líneas verticales que cruzan casi toda la tabla.
  const verticales: number[] = [];
  for (let x = Math.max(0, left - 4); x <= Math.min(r.w - 1, right + 4); x++) {
    if (tramoColumna(r, x, top, bottom, hueco) >= (bottom - top) * 0.6) verticales.push(x);
  }
  const vs = agrupar(verticales, Math.max(3, Math.round(r.w * 0.003)));

  // 4. Bordes de las 10 columnas: los detectados que calzan con el formato; si falta alguno, el del formato.
  const ancho = right - left;
  const xs = PLANTILLA.map((f) => {
    const esperado = left + f * ancho;
    const cerca = vs.filter((v) => Math.abs(v - esperado) <= ancho * 0.025).sort((a, b) => Math.abs(a - esperado) - Math.abs(b - esperado))[0];
    return cerca ?? Math.round(esperado);
  });
  // Si casi ningún borde calza, no es el formato esperado.
  const calzan = PLANTILLA.filter((f) => vs.some((v) => Math.abs(v - (left + f * ancho)) <= ancho * 0.025)).length;
  if (calzan < 7) return null;

  // 5. Filas: la primera franja es el encabezado (N°, NOMBRE COMPLETO…); las demás son de personas.
  const franjas: Rect[] = [];
  for (let i = 0; i + 1 < ys.length; i++) franjas.push({ x0: xs[0], y0: ys[i], x1: xs[10], y1: ys[i + 1] });
  const encabezado = sinEncabezado ? { x0: xs[0], y0: top, x1: xs[10], y1: top } : franjas[0];
  const deFilas = sinEncabezado ? franjas : franjas.slice(1);
  const altoTipico = mediana(deFilas.map((f) => f.y1 - f.y0));
  const filas = deFilas
    .filter((f) => f.y1 - f.y0 >= altoTipico * 0.55 && f.y1 - f.y0 <= altoTipico * 1.8)
    .map((f) => {
      const celdas = Object.fromEntries(COLUMNAS.map((c, i) => [c, { x0: xs[i], y0: f.y0, x1: xs[i + 1], y1: f.y1 }])) as Record<Columna, Rect>;
      const llenas = (["cargo", "llegada", "salida", "horas", "valor"] as const).filter((c) => tinta(r, celdas[c]) > HAY_TINTA).length;
      return {
        celdas,
        conNombre: tinta(r, celdas.nombre, 0.04) > HAY_TINTA,
        conCedula: tinta(r, celdas.cedula, 0.04) > HAY_TINTA,
        conTelefono: tinta(r, celdas.telefono, 0.04) > HAY_TINTA,
        conFirma: tinta(r, celdas.firma, 0.04) > HAY_TINTA,
        yaLlena: llenas >= 3,
      };
    });
  if (!filas.length) return null;
  return { xs, encabezado, filas };
}

/** ImageData del navegador (RGBA) → gris. */
export function aGris(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Raster {
  const gris = new Uint8Array(w * h);
  for (let i = 0, j = 0; j < gris.length; i += 4, j++) {
    // Fondo transparente = blanco.
    const a = rgba[i + 3] / 255;
    const v = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    gris[j] = Math.round(v * a + 255 * (1 - a));
  }
  return { w, h, gris };
}

// ---------------------------------------------------------------------------
// Encabezado del formato (arriba de la tabla)

export const CAMPOS_ENCABEZADO = ["evento", "fecha", "citacion", "horaEvento", "finalizacion"] as const;
export type CampoEncabezado = (typeof CAMPOS_ENCABEZADO)[number];

export interface LineaEncabezado {
  /** espacio donde se escribe: encima de la línea */
  caja: Rect;
  /** ya tiene algo escrito (no se escribe encima) */
  conTinta: boolean;
}

/**
 * Líneas para escribir del encabezado: "NOMBRE DEL EVENTO: ____" y, debajo, los cuatro "____" de
 * FECHA, HORA CITACIÓN, HORA EVENTO y HORA FINALIZACIÓN. Las de las firmas de los coordinadores
 * (más abajo) se ignoran: esas las firma cada quien.
 */
export function detectarEncabezado(r: Raster, t: Tabla): Partial<Record<CampoEncabezado, LineaEncabezado>> {
  const ancho = t.xs[10] - t.xs[0];
  const y1 = Math.max(0, t.encabezado.y0 - 3);
  const y0 = Math.max(0, Math.round(t.encabezado.y0 - ancho * 0.2));
  const hueco = Math.max(2, Math.round(r.w * 0.002));
  // Tramos horizontales de largo medio (las líneas para escribir; no los bordes de recuadros).
  const tramos: Array<{ y: number; ini: number; fin: number }> = [];
  for (let y = y0; y <= y1; y++) {
    let ini = -1;
    let ultimo = -1;
    const cerrar = () => {
      const largo = ultimo - ini + 1;
      if (ini >= 0 && largo >= ancho * 0.07 && largo <= ancho * 0.6) tramos.push({ y, ini, fin: ultimo });
    };
    for (let x = Math.max(0, t.xs[0] - 10); x <= Math.min(r.w - 1, t.xs[10] + 10); x++) {
      if (r.gris[y * r.w + x] < 130) {
        if (ini < 0 || x - ultimo > hueco + 1) {
          cerrar();
          ini = x;
        }
        ultimo = x;
      }
    }
    cerrar();
  }
  // Una línea gruesa ocupa varias filas de píxeles: se juntan por posición.
  const lineas: Array<{ y: number; ini: number; fin: number }> = [];
  for (const s of tramos) {
    const l = lineas.find((o) => s.y - o.y <= 4 && Math.abs(s.ini - o.ini) <= ancho * 0.01 && Math.abs(s.fin - o.fin) <= ancho * 0.01);
    if (l) l.y = s.y;
    else lineas.push({ ...s });
  }
  // Renglones: líneas a la misma altura.
  const renglones: Array<typeof lineas> = [];
  for (const l of [...lineas].sort((a, b) => a.y - b.y)) {
    const g = renglones.find((x) => Math.abs(x[0].y - l.y) <= 6);
    if (g) g.push(l);
    else renglones.push([l]);
  }
  const iHoras = renglones.findIndex((g) => g.length === 4);
  if (iHoras < 0) return {};
  const altoFila = t.filas[0] ? t.filas[0].celdas.nombre.y1 - t.filas[0].celdas.nombre.y0 : ancho * 0.027;
  const linea = (l: { y: number; ini: number; fin: number }): LineaEncabezado => {
    const caja = { x0: l.ini, x1: l.fin, y0: l.y - altoFila * 1.05, y1: l.y - 2 };
    // Se mira solo justo encima de la línea (donde se escribe), para no tomar bordes o letreros de arriba.
    const zona = { x0: l.ini, x1: l.fin, y0: l.y - altoFila * 0.75, y1: l.y - 3 };
    return { caja, conTinta: tinta(r, zona, 0.03, 0.05) > 0.004 };
  };
  const horas = [...renglones[iHoras]].sort((a, b) => a.ini - b.ini);
  const out: Partial<Record<CampoEncabezado, LineaEncabezado>> = {
    fecha: linea(horas[0]),
    citacion: linea(horas[1]),
    horaEvento: linea(horas[2]),
    finalizacion: linea(horas[3]),
  };
  const arriba = renglones[iHoras - 1];
  if (arriba?.length) out.evento = linea(arriba.reduce((a, b) => (b.fin - b.ini > a.fin - a.ini ? b : a)));
  return out;
}
