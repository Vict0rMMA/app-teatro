/**
 * Planilla OPC: llena, como escritas a mano, las dos plantillas de Operación de evento.
 *  - OPC  (personal logístico): un evento, 6 personas por página; la FIRMA queda en blanco.
 *  - SLYA (personal coordinador): los eventos del coordinador en una dependencia, 12 por página.
 * Se carga la plantilla y se dibuja encima; no se cambia nada más del PDF. Nada se guarda.
 */
import { PDFDocument } from "pdf-lib";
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
  /** nombre del coordinador, escrito a mano en "FIRMA COORDINADOR EVENTO" */
  coordinador: string;
  personal: FilaOpc[];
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

/** Texto centrado en una celda, con margen para no tocar las líneas. */
const enCelda = (pagina: number, c: Columna, f: { y0: number; y1: number }, texto: string, pluma: number): Trazo => ({
  pagina,
  celda: { x0: c.x0 + 2, x1: c.x1 - 2, y0: f.y0 + 1, y1: f.y1 - 1 },
  texto,
  pluma,
  escala: 0.72,
});

/** Documento con `n` copias de la página de la plantilla (sin tocar su contenido). */
async function copias(plantilla: Uint8Array, n: number): Promise<Uint8Array> {
  const origen = await PDFDocument.load(plantilla);
  const doc = await PDFDocument.create();
  for (let i = 0; i < n; i++) {
    const [p] = await doc.copyPages(origen, [0]);
    doc.addPage(p);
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
    firmaCoordinador: d.coordinador,
  };
  for (let p = 0; p < n; p++)
    for (const [campo, texto] of Object.entries(encabezado)) if (texto.trim()) trazos.push(sobreLinea(p, OPC.campos[campo as keyof typeof OPC.campos], texto.trim(), 1000 + p));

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
  });
  // Total en la última página.
  const total = valorOpc(totalValor(d.personal));
  if (d.personal.length) trazos.push(enCelda(n - 1, OPC.total, OPC.total, total, 5000));
  return { paginas: n, trazos };
}

export async function generarOpc(d: DatosOpc, plantilla: Uint8Array, fuentes: Uint8Array[], semilla: number): Promise<Uint8Array> {
  const { paginas, trazos } = trazosOpc(d);
  return escribirPdf(await copias(plantilla, paginas), trazos, Array.from({ length: paginas }, () => GEO), fuentes, semilla);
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
    firmaCoordinador: d.coordinador,
  };
  for (let p = 0; p < n; p++)
    for (const [campo, texto] of Object.entries(encabezado)) if (texto.trim()) trazos.push(sobreLinea(p, SLYA.campos[campo as keyof typeof SLYA.campos], texto.trim(), 1000 + p));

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
