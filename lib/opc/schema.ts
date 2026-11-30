import { z } from "zod";

const texto = (max: number) => z.string().trim().max(max);
const hora = z.string().regex(/^(\d{2}:\d{2})?$/, "Hora inválida (HH:mm).");
const fecha = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, "Fecha inválida.");
const numero = z.number().finite().min(0).max(100_000_000).nullable();

/** Datos de la dependencia (se recuerdan por dependencia; el centro de costos siempre se confirma). */
export const dependenciaSchema = z.object({
  dependencia: texto(120).min(1, "Escribe la dependencia encargada."),
  centroCostos: texto(40).min(1, "El centro de costos es obligatorio: cada dependencia tiene uno distinto."),
  area: texto(40),
  proyecto: texto(40),
  cuenta: texto(40),
});

export const filaOpcSchema = z.object({
  nombre: texto(80).min(1, "Hay una persona sin nombre."),
  cedula: z.string().trim().regex(/^[\d.\s]{0,15}$/, "Cédula inválida."),
  telefono: z.string().trim().regex(/^[\d\s+()-]{0,20}$/, "Teléfono inválido."),
  llegada: hora,
  salida: hora,
  horas: numero,
  valor: numero,
  firmaPersonaId: z.string().regex(/^[A-Za-z0-9]{10,40}$/).optional(),
});

export const filaSlyaSchema = z.object({
  evento: texto(120).min(1, "Hay un evento sin nombre."),
  fecha,
  llegada: hora,
  salida: hora,
  horas: numero,
  valor: numero,
});

export const generarOpcSchema = z
  .object({
    documento: z.enum(["opc", "slya", "ambos"]),
    comun: dependenciaSchema,
    opc: z
      .object({
        evento: texto(120),
        fecha,
        horaCitacion: hora,
        horaEvento: hora,
        horaFin: hora,
        coordinador: texto(80),
        personal: z.array(filaOpcSchema).max(120),
        completarFirmas: z.boolean().optional(),
        completarDatosBase: z.boolean().optional(),
      })
      .optional(),
    slya: z
      .object({
        coordinador: texto(80),
        cedulaCoordinador: z.string().trim().regex(/^[\d.\s]{0,15}$/, "Cédula del coordinador inválida."),
        eventos: z.array(filaSlyaSchema).max(60),
      })
      .optional(),
  })
  .superRefine((d, ctx) => {
    if (d.documento !== "slya") {
      if (!d.opc) ctx.addIssue({ code: "custom", message: "Faltan los datos del evento." });
      else {
        if (!d.opc.evento) ctx.addIssue({ code: "custom", message: "Escribe el nombre del evento." });
        if (!d.opc.personal.length) ctx.addIssue({ code: "custom", message: "Agrega al menos una persona." });
      }
    }
    if (d.documento !== "opc") {
      if (!d.slya) ctx.addIssue({ code: "custom", message: "Faltan los datos del coordinador." });
      else {
        if (!d.slya.coordinador) ctx.addIssue({ code: "custom", message: "Escribe el nombre del coordinador." });
        if (!d.slya.eventos.length) ctx.addIssue({ code: "custom", message: "Agrega al menos un evento a la SLYA." });
      }
    }
  });

export type GenerarOpc = z.infer<typeof generarOpcSchema>;
export type Dependencia = z.infer<typeof dependenciaSchema>;
