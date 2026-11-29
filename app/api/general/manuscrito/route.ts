import { handleError, HttpError, rateLimit, requireSeccion, requireUser } from "@/lib/api";
import { moda } from "@/lib/registro/calculo";
import { MAX_UPLOAD_BYTES, parseRegistro, RegistroError } from "@/lib/registro";
import { renderRegistroManuscrito } from "@/lib/registro/manuscrito";
import { COORDINADORAS_GENERALES } from "@/lib/permisos";
import { eventoArchivo } from "@/lib/format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Coordinación general: recibe el registro (.docx/.pdf) y devuelve el PDF "a mano" con su firma.
 * Todo en memoria: ni el archivo ni el PDF (con cédulas y teléfonos) se guardan.
 * Multipart: file, general (una de COORDINADORAS_GENERALES), coordinador (opcional), semilla (opcional).
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "general"), rateLimit(user.uid, "manuscrito", 40, 60 * 60 * 1000)]);

    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    const general = String(form?.get("general") ?? "");
    const coordinador = String(form?.get("coordinador") ?? "").trim().slice(0, 80);
    const semilla = String(form?.get("semilla") ?? "").slice(0, 40) || undefined;
    if (!(file instanceof File)) throw new HttpError(400, "No se recibió ningún archivo.", "SIN_ARCHIVO");
    if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(413, "El archivo supera el máximo de 10 MB.", "MUY_GRANDE");
    if (!(COORDINADORAS_GENERALES as readonly string[]).includes(general)) throw new HttpError(400, "Elige la coordinadora general.", "GENERAL_INVALIDA");

    try {
      const r = await parseRegistro(file.name, Buffer.from(await file.arrayBuffer()));
      const personas = r.staff.map((s) => ({ ...s, cargo: s.cargo as string }));
      const pdf = await renderRegistroManuscrito({
        evento: r.evento,
        fecha: r.fecha ?? r.fechaTexto,
        horaCitacion: r.horaCitacion ?? "",
        horaEvento: r.horaEvento ?? "",
        salida: moda(personas.map((p) => p.salida).filter((x): x is string => !!x)) ?? "",
        coordinadorGeneral: general,
        coordinadorEvento: coordinador,
        personas,
        totals: { horas: personas.reduce((a, p) => a + (p.horas ?? 0), 0), valor: personas.reduce((a, p) => a + (p.valor ?? 0), 0) },
        semilla,
      });
      const name = `REGISTRO_${eventoArchivo(r.evento) || "EVENTO"}_A_MANO.pdf`;
      return new Response(new Uint8Array(pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="REGISTRO_A_MANO.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`,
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
