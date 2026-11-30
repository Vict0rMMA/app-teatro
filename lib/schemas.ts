import { z } from "zod";

const hora = z.string().regex(/^\d{2}:\d{2}$/, "usa el formato HH:mm");
const horaOpt = hora.nullable();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "usa el formato AAAA-MM-DD");
const texto = (max: number) => z.string().trim().max(max);
const entero = (max: number) => z.number().int().min(0).max(max);

/** Persona de la tabla editable. Llegada, salida y valor los recalcula el servidor. */
export const personaSchema = z.object({
  nombre: texto(120).min(1, "falta el nombre"),
  cargo: z.enum(["C", "AC", "A", ""]),
  horas: z.number().min(0).max(24).nullable(),
  pp: texto(10),
  desempeno: texto(10),
  observacion: texto(200),
  ubi: texto(20),
  cc: texto(20),
  /** salida propia; null = la común */
  salida: horaOpt.optional(),
  /** solo para personas agregadas a mano: van al REGISTRO que se descarga y no se guardan */
  cedula: z.string().regex(/^\d{0,15}$/, "cédula inválida").optional(),
  telefono: z.string().regex(/^\+?\d{0,15}$/, "celular inválido").optional(),
});

export const workLogInputSchema = z.object({
  placeId: z.string().min(1).max(64),
  /** índice de la persona en la tabla; null = horas escritas a mano */
  fila: z.number().int().min(0).nullable(),
  llegada: horaOpt,
  salida: horaOpt,
  horas: z.number().min(0).max(24).nullable(),
  valor: entero(10_000_000).nullable(),
});

const localidad = z.object({ boletas: entero(100_000).nullable(), valor: entero(10_000_000).nullable(), observacion: texto(120) });

export const generateSchema = z.object({
  evento: texto(160).min(1, "falta el nombre del evento"),
  fecha,
  horaCitacion: hora,
  horaEvento: hora,
  salida: hora,
  aforo: entero(100_000).nullable(),
  notaLlaves: texto(500),
  evaluacion: z.object({
    reclamos: texto(1000),
    aspectosMejorar: texto(1000),
    aspectosPermanecer: texto(1000),
    sugerencias: texto(1000),
    notas: z.array(texto(500)).max(20),
  }),
  localidades: z.object({ lc: localidad, ll: localidad, bc: localidad, bl: localidad }).partial(),
  observaciones: texto(1000),
  objetosPerdidos: texto(500),
  personal: z.array(personaSchema).max(300),
  workLog: workLogInputSchema.nullable(),
  /** Si ya hay una planilla del mismo evento y fecha: preguntar (409), reemplazarla u otra aparte. */
  siExiste: z.enum(["preguntar", "reemplazar", "otra"]).default("preguntar"),
  /** Editar: id de la planilla que esta reemplaza (se borra con sus horas después de guardar). */
  reemplazaId: z.string().regex(/^[A-Za-z0-9]{1,64}$/).nullable().optional(),
});

export type GenerateInput = z.infer<typeof generateSchema>;
export type PersonaInput = z.infer<typeof personaSchema>;

export interface Defaults {
  nota: string;
  observaciones: string;
  objetosPerdidos: string;
  reclamos: string;
  sugerencias: string;
  valorHora: number;
  /** horas extra sobre la base: AC = base + extraAC, C = base + extraC */
  extraAC: number;
  extraC: number;
  /** significado de la columna UBI (letra → nombre). Solo informativo. */
  ubicaciones: Record<string, string>;
  /** coordinadores por grupo, para elegir "¿a quién le trabajaste?" en Mis horas */
  coordinadores: Record<string, string[]>;
  /** invitación del grupo de WhatsApp (https://chat.whatsapp.com/…); se guarda en el perfil, nunca en el código */
  grupoWhatsapp: string;
}

export const DEFAULTS: Defaults = {
  nota: "La llave del vidrio de balcón izquierdo está mala.",
  observaciones: "El evento transcurrió con normalidad",
  objetosPerdidos: "ninguno",
  reclamos: "El público asistente no presentó ninguna queja ni sugerencias.",
  sugerencias: "No hay sugerencias por parte de los coordinadores.",
  valorHora: 10_000,
  extraAC: 1,
  extraC: 2,
  ubicaciones: { S: "Seguidores" },
  grupoWhatsapp: "",
  coordinadores: {
    OPC: ["Valeria Areiza", "Valentina Maya", "Laura Petro", "Sara Ríos"],
    TEATRO: ["Sara Ríos", "Laura Petro"],
  },
};

/** Cambios de personal en las listas ya guardadas por cada cuenta: [grupo, sale, entra]. */
const REEMPLAZOS: Array<[string, string, string]> = [["TEATRO", "Ana", "Laura Petro"]];

function actualizarCoordinadores(c: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [grupo, nombres] of Object.entries(c)) {
    const cambiados = nombres.map((n) => REEMPLAZOS.find(([g, sale]) => g === grupo && n.trim() === sale)?.[2] ?? n);
    out[grupo] = cambiados.filter((n, i) => cambiados.indexOf(n) === i);
  }
  return out;
}

export function withDefaults(d?: Partial<Defaults> | null): Defaults {
  return {
    ...DEFAULTS,
    ...(d ?? {}),
    ubicaciones: { ...DEFAULTS.ubicaciones, ...(d?.ubicaciones ?? {}) },
    coordinadores: actualizarCoordinadores(d?.coordinadores ?? DEFAULTS.coordinadores),
  };
}

export const LUGARES_INICIALES = ["Teatro Universidad de Medellín", "OPC", "Mercadeo", "Favor a coordinadores"];
/** Lugares que se agregan una vez a las cuentas que ya existían (si los borran, no vuelven). */
export const LUGARES_NUEVOS = ["Mercadeo"];
/** Dependencias para "¿A quién le trabajaste?" (la dependencia, sin nombres de personas). */
export const DEPENDENCIAS = ["Mercadeo"];
export const LUGAR_TEATRO = LUGARES_INICIALES[0];

/** Firma en base64 dentro de users/{uid}.firma: máximo 150 KB. */
export const FIRMA_MAX_BYTES = 150 * 1024;
