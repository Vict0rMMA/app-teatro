import { z } from "zod";

export const MAX_PDF_BYTES = 3 * 1024 * 1024; // el límite de cuerpo en Vercel es ~4.5 MB (base64 +33 %)
export const MAX_DESTINATARIOS = 10;

const correo = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** Separa por coma, punto y coma, espacios o saltos de línea; quita repetidos. */
export function parsearCorreos(texto: string): string[] {
  return [...new Set(texto.split(/[\s,;]+/).map((c) => c.trim()).filter(Boolean))];
}

export const enviarCvSchema = z.object({
  destinatarios: z.array(correo).min(1, "Agrega al menos un destinatario.").max(MAX_DESTINATARIOS, `Máximo ${MAX_DESTINATARIOS} destinatarios.`),
  asunto: z.string().trim().min(3, "Escribe un asunto.").max(150).refine((s) => !/[\r\n]/.test(s), "Asunto inválido."),
  mensaje: z.string().trim().min(1, "Escribe un mensaje.").max(5000),
  nombreArchivo: z.string().trim().max(100).default("hoja-de-vida.pdf"),
  pdfBase64: z.string().min(100, "Adjunta tu hoja de vida en PDF.").max(Math.ceil((MAX_PDF_BYTES * 4) / 3) + 8),
});

export type EnviarCv = z.infer<typeof enviarCvSchema>;

/** Nombre seguro para el adjunto: solo letras, números, guiones y .pdf. */
export function nombrePdfSeguro(nombre: string): string {
  const base = nombre.replace(/\.pdf$/i, "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "");
  return `${base.slice(0, 60) || "hoja-de-vida"}.pdf`;
}

/** Un PDF real empieza por "%PDF-". */
export function esPdfBase64(b64: string): boolean {
  return /^[A-Za-z0-9+/]+={0,2}$/.test(b64) && Buffer.from(b64.slice(0, 16), "base64").toString("latin1").startsWith("%PDF-");
}
