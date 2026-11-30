import { NextResponse } from "next/server";
import { degrees, PDFDocument } from "pdf-lib";
import { z } from "zod";
import { handleError, HttpError, rateLimit, requireSeccion, requireUser } from "@/lib/api";
import { adminDb } from "@/lib/firebase/admin";
import { isPngBytes, nombreNorm } from "@/lib/personal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const bodySchema = z.object({
  origen: z.enum(["general", "opc"]),
  eventoNombre: z.string().trim().max(120),
  pdf: z.string().min(1).max(20_000_000),
  firmas: z.array(z.object({
    id: z.string().regex(/^[A-Za-z0-9]{10,40}$/),
    nombre: z.string().trim().min(1).max(120),
    pagina: z.number().int().min(0).max(100),
    x0: z.number().finite().min(0), y0: z.number().finite().min(0), x1: z.number().finite().positive(), y1: z.number().finite().positive(),
    rotacion: z.number().finite().min(-180).max(180),
  })).max(200),
});

/** Inserta en el servidor solo firmas seleccionadas de la cuenta dueña. El PDF y las firmas son efímeros. */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await Promise.all([
      requireSeccion(user, "personal"),
      rateLimit(user.uid, "personal-insertar", 120, 60 * 60 * 1000),
    ]);
    const raw = await req.text();
    if (raw.length > 20_500_000) throw new HttpError(413, "La planilla supera el tamaño permitido.", "MUY_GRANDE");
    let json: unknown;
    try { json = JSON.parse(raw); } catch { throw new HttpError(400, "La solicitud de la planilla no es válida."); }
    const parsed = bodySchema.safeParse(json);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Datos inválidos.", "VALIDACION");
    const d = parsed.data;
    await requireSeccion(user, d.origen);
    const pdfBytes = Buffer.from(d.pdf, "base64");
    if (pdfBytes.length > 15 * 1024 * 1024) throw new HttpError(413, "La planilla supera el tamaño permitido.", "MUY_GRANDE");
    let pdf: PDFDocument;
    try { pdf = await PDFDocument.load(pdfBytes, { ignoreEncryption: true }); }
    catch { throw new HttpError(400, "No se pudo abrir el PDF de la planilla.", "PDF_INVALIDO"); }
    const db = adminDb();
    const ids = [...new Set(d.firmas.map((f) => f.id))];
    const personas = new Map<string, { nombreNorm: string; firma: Uint8Array }>();
    await Promise.all(ids.map(async (id) => {
      const snap = await db.collection("personal").doc(id).get();
      const p = snap.data();
      if (!p || p.uid !== user.uid || p.consentimiento?.otorgado !== true) throw new HttpError(403, "La firma elegida no tiene autorización vigente.", "SIN_CONSENTIMIENTO");
      const bytes = Buffer.from(String(p.firma ?? ""), "base64");
      if (bytes.length > 150 * 1024 || !isPngBytes(bytes)) throw new HttpError(400, "La firma guardada no es un PNG válido.");
      personas.set(id, { nombreNorm: String(p.nombreNorm), firma: new Uint8Array(bytes) });
    }));
    const paginas = pdf.getPages();
    const imagenes = new Map<string, Awaited<ReturnType<typeof pdf.embedPng>>>();
    for (const fila of d.firmas) {
      const persona = personas.get(fila.id);
      const page = paginas[fila.pagina];
      if (!persona || persona.nombreNorm !== nombreNorm(fila.nombre)) throw new HttpError(400, "La persona elegida no coincide con el nombre de la fila.", "NOMBRE_NO_COINCIDE");
      if (!page) throw new HttpError(400, "La hoja seleccionada no existe en el PDF.");
      let img = imagenes.get(fila.id);
      if (!img) { img = await pdf.embedPng(persona.firma); imagenes.set(fila.id, img); }
      const x0 = Math.min(fila.x0, fila.x1), x1 = Math.max(fila.x0, fila.x1);
      const y0 = Math.min(fila.y0, fila.y1), y1 = Math.max(fila.y0, fila.y1);
      const W = x1 - x0, H = y1 - y0;
      if (W <= 0 || H <= 0 || x1 > page.getWidth() + 2 || y1 > page.getHeight() + 2) throw new HttpError(400, "La casilla de firma no es válida.");
      const scale = Math.min(W * 0.84 / img.width, H * 0.84 / img.height);
      const width = img.width * scale, height = img.height * scale;
      page.drawImage(img, { x: x0 + (W - width) / 2 + (Math.random() - 0.5) * 0.5, y: y0 + (H - height) / 2 + (Math.random() - 0.5) * 0.5, width, height, rotate: degrees(fila.rotacion + (Math.random() - 0.5) * 3) });
    }
    const now = Date.now();
    const usadas = new Set(d.firmas.map((f) => f.id));
    await Promise.all([...usadas].map((personaId) => db.collection("auditoria").add({ uid: user.uid, accion: "firma_usada", personaId, eventoNombre: d.eventoNombre, fecha: now })));
    return new NextResponse(Buffer.from(await pdf.save()), { headers: { "Content-Type": "application/pdf", "Cache-Control": "private, no-store" } });
  } catch (e) { return handleError(e, new URL(req.url).pathname); }
}
