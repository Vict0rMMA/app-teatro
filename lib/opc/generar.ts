/**
 * Planilla OPC: llena, como escritas a mano, las dos plantillas de Operación de evento.
 *  - OPC  (personal logístico): un evento, 6 personas por página; la FIRMA queda en blanco.
 *  - SLYA (personal coordinador): los eventos del coordinador en una dependencia, 12 por página.
 * Se carga la plantilla y se dibuja encima; no se cambia nada más del PDF. Nada se guarda.
 */
import { PDFDocument, rgb, StandardFonts, type PDFPage, type PDFFont } from "pdf-lib";
import type { PaginaGeo, Trazo } from "@/lib/general/completar";
import { escribirPdf } from "@/lib/general/escribir";
import { fechaOpc, horaOpc, horasOpc, totalValor, valorOpc } from "./formato";
import { ALTO_PAGINA, OPC, SLYA, type Columna, type Linea } from "./plantillas";

export { fechaOpc, horaOpc, horasOpc, totalValor, valorOpc };

export interface FilaOpc {
  nombre: string;
  cedula: string;
  telefono: string;
  /** "HH:mm" o "" */
  llegada: string;
  salida: string;
  horas: number | null;
  valor: number | null;
  firma?: Uint8Array | null;
}

export interface DatosOpc {
  evento: string;
  area: string;
  dependencia: string;
  proyecto: string;
  /** "aaaa-mm-dd" */
  fecha: string;
  centroCostos: string;
  horaCitacion: string;
  horaEvento: string;
  horaFin: string;
  /** nombre del coordinador (solo para saber de quién es la firma) */
  coordinador: string;
  personal: FilaOpc[];
  /** firma propia (PNG) para "FIRMA COORDINADOR EVENTO"; sin ella la línea queda en blanco */
  firma?: Uint8Array | null;
}

export interface FilaSlya {
  evento: string;
  fecha: string;
  llegada: string;
  salida: string;
  horas: number | null;
  valor: number | null;
}

export interface DatosSlya {
  dependencia: string;
  area: string;
  proyecto: string;
  centroCostos: string;
  cuenta: string;
  coordinador: string;
  cedulaCoordinador: string;
  eventos: FilaSlya[];
  /** firma propia (PNG) para "FIRMA COORDINADOR"; sin ella la línea queda en blanco */
  firma?: Uint8Array | null;
}

// ---- Armado ----

/** Coordenadas en puntos desde arriba: pxPorPt = 1 y se voltea el eje y. */
const GEO: PaginaGeo = { pxPorPt: 1, aPdf: (x, y) => [x, ALTO_PAGINA - y] };

/** Texto sobre una línea "____": empieza a la izquierda y se apoya en la línea. */
const sobreLinea = (pagina: number, l: Linea, texto: string, pluma: number): Trazo => ({
  pagina,
  celda: { x0: l.x0 + 3, x1: l.x1 - 3, y0: l.linea - 13, y1: l.linea + 1.5 },
  texto,
  pluma,
  izquierda: true,
  escala: 1,
});

/** Firma propia (imagen) apoyada sobre la línea de firma, desde la izquierda. */
export const firmaSobreLinea = (pagina: number, l: Linea, png: Uint8Array): Trazo => ({
  pagina,
  celda: { x0: l.x0 + 4, x1: Math.min(l.x1 - 4, l.x0 + 190), y0: l.linea - 28, y1: l.linea + 3 },
  texto: "",
  pluma: 9000 + pagina,
  imagen: png,
});

/** Texto centrado en una celda, con margen para no tocar las líneas. */
const enCelda = (pagina: number, c: Columna, f: { y0: number; y1: number }, texto: string, pluma: number): Trazo => ({
  pagina,
  celda: { x0: c.x0 + 2, x1: c.x1 - 2, y0: f.y0 + 1, y1: f.y1 - 1 },
  texto,
  pluma,
  escala: 0.72,
});

/**
 * Amplía la tabla de la OPC de 6 a 10 filas, como la llena la coordinación: tapa la fila Total original,
 * dibuja las filas 7 a 10 con el mismo trazo (rectángulos de 0,48 pt) y numeración (Arial 8 pt), y pone
 * la fila Total debajo. El resto de la plantilla no se toca.
 */
function ampliarOpc(page: PDFPage, arial: PDFFont) {
  const negro = rgb(0, 0, 0);
  const g = 0.48;
  const rect = (x0: number, y0: number, x1: number, y1: number, color = negro) =>
    page.drawRectangle({ x: x0, y: ALTO_PAGINA - y1, width: x1 - x0, height: y1 - y0, color });
  const t = OPC.totalOriginal;
  rect(t.x0, t.y0, t.x1, t.y1, rgb(1, 1, 1));
  const xs = OPC.bordesX;
  const nuevas = OPC.filas.slice(OPC.filasPlantilla);
  nuevas.forEach((f, i) => {
    for (const x of xs) rect(x, f.y0, x + g, f.y1);
    rect(xs[0], f.y1, xs[xs.length - 1] + g, f.y1 + g);
    const n = String(OPC.filasPlantilla + i + 1);
    page.drawText(n, { x: n.length > 1 ? 47.8 : 50.04, y: ALTO_PAGINA - (f.y0 + 12.4), size: 8.04, font: arial, color: negro });
  });
  // Fila Total: solo las dos celdas de horas y valor, como en la plantilla.
  const tot = OPC.total;
  for (const x of [xs[6], xs[7], xs[8]]) rect(x, tot.y0, x + g, tot.y1);
  rect(xs[6], tot.y1, xs[8] + g, tot.y1 + g);
  page.drawText("Total", { x: 458.11, y: ALTO_PAGINA - (tot.y0 + 12.1), size: 8.04, font: arial, color: negro });
}

/** Documento con `n` copias de la página de la plantilla (en la OPC, con la tabla ampliada). */
async function copias(plantilla: Uint8Array, n: number, ampliar = false): Promise<Uint8Array> {
  const origen = await PDFDocument.load(plantilla);
  const doc = await PDFDocument.create();
  const arial = ampliar ? await doc.embedFont(StandardFonts.Helvetica) : null;
  for (let i = 0; i < n; i++) {
    const [p] = await doc.copyPages(origen, [0]);
    doc.addPage(p);
    if (arial) ampliarOpc(p, arial);
  }
  return doc.save();
}

const paginasPara = (filas: number, porPagina: number) => Math.max(1, Math.ceil(filas / porPagina));

/** Qué se escribe y dónde en la OPC (sin dibujar): páginas y trazos. */
export function trazosOpc(d: DatosOpc): { paginas: number; trazos: Trazo[] } {
  const porPagina = OPC.filas.length;
  const n = paginasPara(d.personal.length, porPagina);
  const trazos: Trazo[] = [];
  const encabezado: Record<keyof typeof OPC.campos, string> = {
    evento: d.evento,
    area: d.area,
    dependencia: d.dependencia,
    proyecto: d.proyecto,
    fecha: fechaOpc(d.fecha),
    centroCostos: d.centroCostos,
    horaCitacion: horaOpc(d.horaCitacion),
    horaEvento: horaOpc(d.horaEvento),
    horaFin: horaOpc(d.horaFin),
    firmaCoordinador: "",
  };
  for (let p = 0; p < n; p++)
    for (const [campo, texto] of Object.entries(encabezado)) if (texto.trim()) trazos.push(sobreLinea(p, OPC.campos[campo as keyof typeof OPC.campos], texto.trim(), 1000 + p));
  if (d.firma) for (let p = 0; p < n; p++) trazos.push(firmaSobreLinea(p, OPC.campos.firmaCoordinador, d.firma));

  d.personal.forEach((f, i) => {
    const p = Math.floor(i / porPagina);
    const fila = OPC.filas[i % porPagina];
    const c = OPC.columnas;
    const valores: Array<[Columna, string]> = [
      [c.nombre, f.nombre.trim()],
      [c.cedula, f.cedula.trim()],
      [c.telefono, f.telefono.trim()],
      [c.llegada, horaOpc(f.llegada)],
      [c.salida, horaOpc(f.salida)],
      [c.horas, horasOpc(f.horas)],
      [c.valor, valorOpc(f.valor)],
    ];
    for (const [col, texto] of valores) if (texto) trazos.push(enCelda(p, col, fila, texto, i));
    if (f.firma) trazos.push({ pagina: p, celda: { x0: c.valor.x1 + 4, x1: OPC.bordesX[OPC.bordesX.length - 1] - 5, y0: fila.y0 + 1, y1: fila.y1 - 1 }, texto: "", pluma: 7000 + i, imagen: f.firma, firmaPersonal: true });
  });
  // Total en la última página.
  const total = valorOpc(totalValor(d.personal));
  if (d.personal.length) trazos.push(enCelda(n - 1, OPC.total, OPC.total, total, 5000));
  return { paginas: n, trazos };
}

export async function generarOpc(d: DatosOpc, plantilla: Uint8Array, fuentes: Uint8Array[], semilla: number): Promise<Uint8Array> {
  const { paginas, trazos } = trazosOpc(d);
  return escribirPdf(await copias(plantilla, paginas, true), trazos, Array.from({ length: paginas }, () => GEO), fuentes, semilla);
}

/** Qué se escribe y dónde en la SLYA (sin dibujar): páginas y trazos. */
export function trazosSlya(d: DatosSlya): { paginas: number; trazos: Trazo[] } {
  const porPagina = SLYA.filas.length;
  const n = paginasPara(d.eventos.length, porPagina);
  const trazos: Trazo[] = [];
  const encabezado: Record<keyof typeof SLYA.campos, string> = {
    dependencia: d.dependencia,
    area: d.area,
    proyecto: d.proyecto,
    centroCostos: d.centroCostos,
    cuenta: d.cuenta,
    nombreCoordinador: d.coordinador,
    cedulaCoordinador: d.cedulaCoordinador,
    firmaCoordinador: "",
  };
  for (let p = 0; p < n; p++)
    for (const [campo, texto] of Object.entries(encabezado)) if (texto.trim()) trazos.push(sobreLinea(p, SLYA.campos[campo as keyof typeof SLYA.campos], texto.trim(), 1000 + p));
  if (d.firma) for (let p = 0; p < n; p++) trazos.push(firmaSobreLinea(p, SLYA.campos.firmaCoordinador, d.firma));

  d.eventos.forEach((f, i) => {
    const p = Math.floor(i / porPagina);
    const fila = SLYA.filas[i % porPagina];
    const c = SLYA.columnas;
    const valores: Array<[Columna, string]> = [
      [c.fecha, fechaOpc(f.fecha)],
      [c.llegada, horaOpc(f.llegada)],
      [c.salida, horaOpc(f.salida)],
      [c.horas, horasOpc(f.horas)],
      [c.valor, valorOpc(f.valor)],
    ];
    // El nombre del evento va a la izquierda (la celda es muy ancha).
    if (f.evento.trim()) trazos.push({ ...enCelda(p, c.evento, fila, f.evento.trim(), i), izquierda: true, celda: { x0: c.evento.x0 + 5, x1: c.evento.x1 - 5, y0: fila.y0 + 1, y1: fila.y1 - 1 } });
    for (const [col, texto] of valores) if (texto) trazos.push(enCelda(p, col, fila, texto, i));
  });
  if (d.eventos.length) trazos.push(enCelda(n - 1, SLYA.total, SLYA.total, valorOpc(totalValor(d.eventos)), 5000));
  return { paginas: n, trazos };
}

export async function generarSlya(d: DatosSlya, plantilla: Uint8Array, fuentes: Uint8Array[], semilla: number): Promise<Uint8Array> {
  const { paginas, trazos } = trazosSlya(d);
  return escribirPdf(await copias(plantilla, paginas), trazos, Array.from({ length: paginas }, () => GEO), fuentes, semilla);
}
