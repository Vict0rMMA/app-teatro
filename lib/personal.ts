import { z } from "zod";
import { normalize } from "./format";
const FIRMA_MAX_BYTES = 150 * 1024;

const texto = (max: number) => z.string().trim().max(max);
const base64 = z.string().min(1, "Agrega la firma de la persona.").max(Math.ceil(FIRMA_MAX_BYTES * 4 / 3) + 8, "La firma supera 150 KB.");

export const guardarPersonaSchema = z.object({
  nombre: texto(120).min(1, "Escribe el nombre de la persona."),
  firma: base64,
  consentimiento: z.object({
    otorgado: z.literal(true, { message: "Confirma que la persona autorizó el uso de su firma." }),
    nota: texto(240).optional(),
  }),
  eventoNombre: texto(120).optional(),
  guardarCedula: z.boolean().default(false),
  cedula: z.string().trim().regex(/^\d{5,15}$/, "La cédula debe tener entre 5 y 15 dígitos.").optional(),
  guardarTelefono: z.boolean().default(false),
  telefono: z.string().trim().regex(/^[\d+()\s-]{7,20}$/, "El teléfono no es válido.").optional(),
}).superRefine((d, ctx) => {
  const png = Buffer.from(d.firma, "base64");
  if (png.length > FIRMA_MAX_BYTES) ctx.addIssue({ code: "custom", path: ["firma"], message: "La firma supera 150 KB." });
  if (!isPngBytes(png)) ctx.addIssue({ code: "custom", path: ["firma"], message: "La firma debe ser un archivo PNG válido." });
});

export const idPersonaSchema = z.string().regex(/^[A-Za-z0-9]{10,40}$/, "Persona no válida.");
export const usoFirmasSchema = z.object({
  firmas: z.boolean().default(true),
  personas: z.array(z.object({ id: idPersonaSchema, nombre: texto(120).min(1), eventoNombre: texto(120) })).max(200),
});

/** Comparación exacta de nombres: no intenta aproximaciones ni elimina partes del nombre. */
export function nombreNorm(nombre: string): string {
  return normalize(nombre);
}

export function isPngBytes(bytes: Buffer): boolean {
  return bytes.length > 24 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && bytes.subarray(-8, -4).toString("ascii") === "IEND";
}
