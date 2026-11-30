import { NextResponse } from "next/server";
import { handleError, HttpError, rateLimit, requireSeccion, requireUser } from "@/lib/api";
import { prepararPersonal } from "@/lib/registro/calculo";
import { MAX_UPLOAD_BYTES, parseRegistro, RegistroError } from "@/lib/registro";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Planilla OPC: lee el registro de personal (.docx/.pdf) y devuelve el personal CON cédula y teléfono,
 * porque la planilla OPC los lleva escritos. Solo vuelven a la pantalla de quien subió su propio
 * archivo: no se guardan en ningún lado ni se escriben en los registros del servidor.
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "opc"), rateLimit(user.uid, "opc-leer", 60, 60 * 60 * 1000)]);

    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "No se recibió ningún archivo.", "SIN_ARCHIVO");
    if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(413, "El archivo supera el máximo de 10 MB.", "MUY_GRANDE");
    if (!/\.(docx|pdf)$/i.test(file.name)) throw new HttpError(415, "Solo se aceptan archivos .docx o .pdf.", "TIPO_NO_PERMITIDO");

    try {
      const r = await parseRegistro(file.name, Buffer.from(await file.arrayBuffer()));
      const { rows, salida } = prepararPersonal(r.staff, r.horaCitacion);
      return NextResponse.json(
        {
          evento: r.evento,
          fecha: r.fecha,
          horaCitacion: r.horaCitacion,
          horaEvento: r.horaEvento,
          salida,
          personal: rows.map((p) => ({
            nombre: p.nombre,
            cedula: p.cedula,
            telefono: p.telefono,
            cargo: p.cargo,
            llegada: p.llegada,
            salida: p.salida,
            horas: p.horas,
          })),
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch (err) {
      if (err instanceof RegistroError) throw new HttpError(422, err.message, err.code);
      throw err;
    }
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}
