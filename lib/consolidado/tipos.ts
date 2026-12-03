/**
 * Consolidado del mes: una fila por persona por evento, con las 14 columnas oficiales.
 * En Consolidado, cédulas y teléfonos solo viven en memoria o en los archivos que la persona sube o descarga.
 */

export const COLUMNAS = [
  "NOMBRE",
  "CÉDULA",
  "FACULTAD/DEPENDENCIA",
  "FECHA",
  "EVENTO",
  "LABOR REALIZADA",
  "HORA INICIO",
  "HORA FINAL",
  "HORAS TOTALES TRABAJADAS",
  "VALOR HORA",
  "TOTAL A PAGAR POR EVENTO",
  "CENTRO DE COSTOS",
  "CUENTA",
  "PROYECTO",
] as const;

export const LABORES = ["Coordinador", "Logístico"] as const;
export type Labor = (typeof LABORES)[number];
export type Tarifas = Record<Labor, number>;
export const TARIFAS_POR_DEFECTO: Tarifas = { Coordinador: 11_000, Logístico: 10_000 };

export type Campo =
  | "nombre"
  | "cedula"
  | "dependencia"
  | "fecha"
  | "evento"
  | "labor"
  | "inicio"
  | "final"
  | "horas"
  | "valorHora"
  | "total"
  | "centroCostos"
  | "cuenta"
  | "proyecto";

export const CAMPOS: Campo[] = ["nombre", "cedula", "dependencia", "fecha", "evento", "labor", "inicio", "final", "horas", "valorHora", "total", "centroCostos", "cuenta", "proyecto"];

export interface Fila {
  nombre: string;
  cedula: string;
  dependencia: string;
  /** "aaaa-mm-dd" o "" si no se pudo leer (el texto original queda en `crudo.fecha`) */
  fecha: string;
  evento: string;
  labor: string;
  /** "HH:mm" (24 h) o "" */
  inicio: string;
  final: string;
  horas: number | null;
  valorHora: number | null;
  total: number | null;
  centroCostos: string;
  cuenta: string;
  proyecto: string;
  /** de dónde salió (archivo y fila del Excel, 1 = primera fila) */
  origen: { archivo: string; fila: number };
  /** texto original de las celdas que hubo que interpretar (para el informe) */
  crudo?: Partial<Record<Campo, string>>;
  /** la hora final era "12:00 a. m." escrita así: medianoche explícita */
  medianoche?: boolean;
  /** la fecha venía como texto, no como fecha de Excel */
  fechaTexto?: boolean;
  /** fila agregada en esta fusión (se resalta al exportar) */
  nueva?: boolean;
  /** fila con alguna corrección aplicada (se resalta al exportar) */
  corregida?: boolean;
  /** venía separada del resto por filas vacías al final del archivo */
  aparte?: boolean;
  /** la hora se escribió sin AM/PM */
  sinMeridiano?: boolean;
  /** al leer una planilla escrita a mano algo no se leyó claro (se dice qué) */
  lecturaDudosa?: string;
  /** nombre/cédula corregidos con esta fuente ("Personas" o el nombre del archivo) y lo que se había leído */
  corregidaCon?: { fuente: string; nombre: string; cedula: string };
}

export type Gravedad = "error" | "aviso";

export interface Hallazgo {
  id: string;
  /** índice de la fila en la lista (0…) */
  indice: number;
  /** fila en el archivo de origen (para mostrar) */
  fila: number;
  archivo: string;
  columnas: Campo[];
  valor: string;
  problema: string;
  /** corrección sugerida (si la hay) */
  sugerencia?: Partial<Fila>;
  /** la corrección es segura (formato, espacios, tildes, totales): se aplica con "Aplicar correcciones seguras" */
  segura: boolean;
  gravedad: Gravedad;
  regla: string;
}

/** Centro de costos, cuenta y proyecto con que se paga. */
export interface Combinacion {
  /** "########-######" */
  centroCostos: string;
  cuenta: string;
  proyecto: string;
}

export interface Dependencia extends Combinacion {
  nombre: string;
  alias: string[];
  /** otras combinaciones válidas de la misma dependencia (p. ej. un segundo proyecto) */
  variantes?: Combinacion[];
}

export interface ConfigConsolidado {
  dependencias: Dependencia[];
  tarifas: Tarifas;
  /** evento normalizado → nombre de la dependencia */
  eventoDependencia: Record<string, string>;
  /** directorio de personas (nombre + cédula): encendido y fecha en que se aceptó */
  directorio?: { activo: boolean; aceptadoEn: number };
  /** versión del catálogo común que se leyó (para juntar cambios de dos personas a la vez) */
  versionCatalogo?: number;
  /** cómo se copian horas y plata para pegar en el Excel (solo el estilo) */
  formato?: { hora: "a.m." | "AM"; dinero: "coma" | "punto" | "simple" };
}
