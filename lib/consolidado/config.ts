/**
 * Lo único que se guarda del consolidado (consolidado/{uid}, solo lo lee y escribe el servidor):
 * catálogo de dependencias, tarifas por labor y el mapa evento → dependencia. Nada de personas.
 */
import { z } from "zod";
import { TARIFAS_POR_DEFECTO, type ConfigConsolidado } from "./tipos";

const texto = (max: number) => z.string().trim().max(max);

const combinacionSchema = z.object({
  centroCostos: z.string().regex(/^\d{8}-\d{6}$/, "El centro de costos debe ser ########-###### (sin espacios)."),
  cuenta: z.string().regex(/^\d{0,15}$/, "La cuenta lleva solo dígitos."),
  proyecto: z.string().regex(/^\d{0,15}$/, "El proyecto lleva solo dígitos."),
});

export const dependenciaSchema = combinacionSchema.extend({
  nombre: texto(120).min(1, "La dependencia necesita un nombre."),
  alias: z.array(texto(120)).max(15).default([]),
  variantes: z.array(combinacionSchema).max(10).default([]),
});

const tarifa = z.number().int().min(0).max(1_000_000);

export const configSchema = z.object({
  dependencias: z.array(dependenciaSchema).max(300),
  tarifas: z.object({ Coordinador: tarifa, Logístico: tarifa }),
  eventoDependencia: z.record(texto(200), texto(120)).refine((m) => Object.keys(m).length <= 3000, "Demasiados eventos guardados."),
  formato: z.object({ hora: z.enum(["a.m.", "AM"]), dinero: z.enum(["coma", "punto", "simple"]) }).optional(),
  directorio: z.object({ activo: z.boolean(), aceptadoEn: z.number().int().positive() }).optional(),
});

export const CONFIG_VACIA: ConfigConsolidado = { dependencias: [], tarifas: TARIFAS_POR_DEFECTO, eventoDependencia: {} };

/** Lo guardado → config válida (lo que no cuadre se descarta). */
export function leerConfig(data: unknown): ConfigConsolidado {
  const r = configSchema.safeParse(data);
  if (r.success) return r.data;
  const d = (data ?? {}) as Partial<ConfigConsolidado>;
  const tarifas = configSchema.shape.tarifas.safeParse(d.tarifas);
  const mapa = configSchema.shape.eventoDependencia.safeParse(d.eventoDependencia);
  return {
    dependencias: Array.isArray(d.dependencias)
      ? d.dependencias.flatMap((x) => {
          const v = dependenciaSchema.safeParse(x);
          return v.success ? [v.data] : [];
        })
      : [],
    tarifas: tarifas.success ? tarifas.data : TARIFAS_POR_DEFECTO,
    eventoDependencia: mapa.success ? mapa.data : {},
    ...(configSchema.shape.formato.safeParse(d.formato).success && d.formato ? { formato: d.formato } : {}),
    ...(configSchema.shape.directorio.safeParse(d.directorio).success && d.directorio ? { directorio: d.directorio } : {}),
  };
}
