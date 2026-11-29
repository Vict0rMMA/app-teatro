import { handleError, HttpError, rateLimit, requireSeccion, requireUser } from "@/lib/api";
import { adminDb } from "@/lib/firebase/admin";
import { eventoArchivo } from "@/lib/format";
import { MAX_UPLOAD_BYTES, RegistroError } from "@/lib/registro";
import { rellenarRegistroPdf } from "@/lib/registro/relleno-pdf";
import { withDefaults } from "@/lib/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const hora = (v: FormDataEntryValue | null) => (/^\d{2}:\d{2}$/.test(String(v ?? "")) ? String(v) : null);
const fecha = (v: FormDataEntryValue | null) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) ? String(v) : null);

/**
 * Coordinación general: recibe el registro en PDF y lo devuelve con lo que venía vacío escrito a mano
 * (encabezado, firmas de coordinadores, llegada, salida, horas, valores, totales). No toca nombres, cédulas, teléfonos ni firmas.
 * Todo en memoria: nada se guarda. Multipart: file, evento, general (por defecto tu nombre), coordinador, fecha, horaCitacion, horaEvento, horaFin, salida, semilla.
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "general"), rateLimit(user.uid, "manuscrito", 40, 60 * 60 * 1000)]);

    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "No se recibió ningún archivo.", "SIN_ARCHIVO");
    if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(413, "El archivo supera el máximo de 10 MB.", "MUY_GRANDE");
    if (!/\.pdf$/i.test(file.name)) throw new HttpError(415, "Sube el registro en PDF.", "TIPO_NO_PERMITIDO");

    const perfil = (await adminDb().collection("users").doc(user.uid).get()).data();
    const d = withDefaults(perfil?.defaults);
    try {
      const r = await rellenarRegistroPdf(Buffer.from(await file.arrayBuffer()), {
        evento: String(form?.get("evento") ?? "").trim().slice(0, 160),
        general: String(form?.get("general") ?? "").trim().slice(0, 80) || String(perfil?.nombre ?? ""),
        coordinador: String(form?.get("coordinador") ?? "").trim().slice(0, 80),
        fecha: fecha(form?.get("fecha") ?? null),
        horaCitacion: hora(form?.get("horaCitacion") ?? null),
        horaEvento: hora(form?.get("horaEvento") ?? null),
        horaFin: hora(form?.get("horaFin") ?? null),
        salida: hora(form?.get("salida") ?? null),
        valorHora: d.valorHora,
        extras: { ac: d.extraAC, c: d.extraC },
        semilla: String(form?.get("semilla") ?? "").slice(0, 40) || undefined,
      });
      const name = `${eventoArchivo(file.name.replace(/\.pdf$/i, "")) || "REGISTRO"}_COMPLETO.pdf`;
      return new Response(new Uint8Array(r.pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="REGISTRO_COMPLETO.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`,
          "X-Rellenadas": String(r.rellenadas),
          "Cache-Control": "private, no-store",
        },
      });
    } catch (err) {
      if (err instanceof RegistroError) throw new HttpError(422, err.message, err.code);
      throw err;
    }
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}
