/**
 * Posiciones de cada campo y celda de las plantillas en blanco (templates/opc), en puntos desde la
 * esquina SUPERIOR izquierda (carta horizontal 792 × 612). Medidas del PDF real: los campos con línea
 * salen del texto "____" (x0, x1 y su base) y las celdas de las líneas vectoriales de la tabla.
 */

export const ALTO_PAGINA = 612;

/** Campo escrito sobre una línea "____": desde x0 hasta x1, apoyado en `linea` (y de la base). */
export interface Linea {
  x0: number;
  x1: number;
  linea: number;
}

export interface Columna {
  x0: number;
  x1: number;
}

/** Filas de la tabla: bordes superior e inferior de cada una. */
const filas = (bordes: number[]) => bordes.slice(0, -1).map((y0, i) => ({ y0, y1: bordes[i + 1] }));

export const OPC = {
  archivo: "Plantilla_OPC.pdf",
  campos: {
    evento: { x0: 165.0, x1: 520.1, linea: 171.2 },
    area: { x0: 561.0, x1: 732.4, linea: 171.2 },
    dependencia: { x0: 197.2, x1: 503.5, linea: 196.6 },
    proyecto: { x0: 575.1, x1: 734.2, linea: 196.6 },
    fecha: { x0: 80.5, x1: 264.3, linea: 221.9 },
    centroCostos: { x0: 571.9, x1: 737.0, linea: 221.9 },
    horaCitacion: { x0: 131.3, x1: 253.7, linea: 247.2 },
    horaEvento: { x0: 344.1, x1: 478.7, linea: 247.2 },
    horaFin: { x0: 601.6, x1: 736.2, linea: 247.2 },
    firmaCoordinador: { x0: 213.2, x1: 513.2, linea: 285.1 },
  } satisfies Record<string, Linea>,
  // La plantilla trae 6 filas; se amplía a 10 como la usa la coordinación (ver ampliarOpc), con el mismo
  // paso de 18,84 pt, y la fila Total baja debajo de la 10.
  filas: filas([363.8, 382.6, 401.5, 420.3, 439.1, 458.0, 477.0, 495.84, 514.68, 533.52, 552.36]),
  columnas: {
    nombre: { x0: 62.8, x1: 229.9 },
    cedula: { x0: 229.9, x1: 286.7 },
    telefono: { x0: 286.7, x1: 343.4 },
    llegada: { x0: 343.4, x1: 394.4 },
    salida: { x0: 394.4, x1: 445.4 },
    horas: { x0: 445.4, x1: 488.0 },
    valor: { x0: 488.0, x1: 539.0 },
    // FIRMA (539.0–760.1) siempre queda en blanco: la firma cada persona.
  } satisfies Record<string, Columna>,
  /** Celda del valor total, ya ampliada (la de las horas lleva "Total"). */
  total: { x0: 488.0, x1: 539.0, y0: 552.36, y1: 570.36 },
  /** Para ampliar la tabla: bordes de columna (con FIRMA) y la fila Total original que se tapa. */
  bordesX: [41.4, 62.76, 229.94, 286.73, 343.37, 394.37, 445.39, 487.99, 538.99, 760.08],
  totalOriginal: { x0: 444.9, x1: 540.0, y0: 477.6, y1: 496.0 },
  filasPlantilla: 6,
} as const;

export const SLYA = {
  archivo: "Plantilla_SLYA.pdf",
  campos: {
    dependencia: { x0: 197.6, x1: 521.7, linea: 181.0 },
    area: { x0: 562.7, x1: 734.0, linea: 181.0 },
    proyecto: { x0: 104.5, x1: 245.3, linea: 205.5 },
    centroCostos: { x0: 369.0, x1: 540.4, linea: 205.5 },
    cuenta: { x0: 596.4, x1: 736.8, linea: 205.5 },
    nombreCoordinador: { x0: 178.9, x1: 423.2, linea: 230.0 },
    cedulaCoordinador: { x0: 566.5, x1: 737.7, linea: 230.0 },
    firmaCoordinador: { x0: 164.9, x1: 464.9, linea: 560.6 },
  } satisfies Record<string, Linea>,
  filas: filas([282.6, 301.1, 319.6, 338.1, 356.6, 375.4, 393.9, 412.4, 430.9, 449.7, 468.2, 486.7, 505.2]),
  columnas: {
    evento: { x0: 58.5, x1: 492.1 },
    fecha: { x0: 492.1, x1: 560.4 },
    llegada: { x0: 560.4, x1: 611.5 },
    salida: { x0: 611.5, x1: 662.5 },
    horas: { x0: 662.5, x1: 705.0 },
    valor: { x0: 705.0, x1: 764.5 },
  } satisfies Record<string, Columna>,
  total: { x0: 705.0, x1: 764.5, y0: 505.2, y1: 523.2 },
} as const;
