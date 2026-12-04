import { NextResponse } from "next/server";
import { handleError, HttpError, rateLimit, requireSeccion, requireUser } from "@/lib/api";
import { enviarCvSchema, esPdfBase64, nombrePdfSeguro } from "@/lib/hojas-de-vida";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const RESEND_URL = "https://api.resend.com/emails";

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await requireSeccion(user, "hojas");
    const body = await req.json().catch(() => null);
    if (!body) throw new HttpError(400, "Cuerpo inválido.");
    const datos = enviarCvSchema.parse(body);
    if (!esPdfBase64(datos.pdfBase64)) throw new HttpError(415, "El archivo debe ser un PDF válido.");

    const apiKey = process.env.RESEND_API_KEY?.trim();
    const from = (process.env.CV_MAIL_FROM || process.env.ERROR_ALERT_FROM)?.trim();
    if (!apiKey || !from) throw new HttpError(503, "El envío de correos no está configurado en el servidor.", "SIN_CORREO");

    await rateLimit(user.uid, "hojas-de-vida", 20, 60 * 60 * 1000);

    // Un correo por destinatario: nadie ve las direcciones de los demás.
    const adjunto = { filename: nombrePdfSeguro(datos.nombreArchivo), content: datos.pdfBase64 };
    const resultados = await Promise.all(
      datos.destinatarios.map(async (to) => {
        try {
          const r = await fetch(RESEND_URL, {
            method: "POST",
            headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              from,
              to: [to],
              ...(user.email ? { reply_to: user.email } : {}),
              subject: datos.asunto,
              text: datos.mensaje,
              attachments: [adjunto],
            }),
            signal: AbortSignal.timeout(20_000),
          });
          return { to, ok: r.ok };
        } catch {
          return { to, ok: false };
        }
      }),
    );

    const enviados = resultados.filter((r) => r.ok).map((r) => r.to);
    const fallidos = resultados.filter((r) => !r.ok).map((r) => r.to);
    if (!enviados.length) throw new HttpError(502, "No se pudo enviar el correo. Intenta de nuevo.", "ENVIO_FALLIDO");
    return NextResponse.json({ enviados, fallidos });
  } catch (err) {
    return handleError(err, "/api/hojas-de-vida");
  }
}
