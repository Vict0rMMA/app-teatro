import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { handleError, HttpError, rateLimit, requireSeccion, requireUser } from "@/lib/api";
import { similitud } from "@/lib/general/emparejar";
import { adminDb } from "@/lib/firebase/admin";
import { normalize } from "@/lib/format";
import { generarOpc, generarSlya } from "@/lib/opc/generar";
import { recordarDependencia } from "@/lib/opc/dependencias";
import { generarOpcSchema } from "@/lib/opc/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BODY = 1_000_000;
const FUENTES = ["PatrickHand-Regular.ttf", "GochiHand-Regular.ttf"];

const leer = (...p: string[]) => readFile(path.join(process.cwd(), ...p)).then((b) => new Uint8Array(b));

/** Nombre de archivo seguro: "OPC Énfasis II.pdf". */
const archivo = (prefijo: string, nombre: string) =>
  `${prefijo} ${nombre.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim()}`.slice(0, 90).trim() + ".pdf";

/**
 * Genera la planilla OPC y/o la SLYA escritas a mano sobre las plantillas. Devuelve un PDF (una sola)
 * o un .zip (ambas). Cédulas y teléfonos solo están en memoria mientras se arma el PDF.
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "opc"), rateLimit(user.uid, "opc-generar", 120, 60 * 60 * 1000)]);

    const crudo = await req.text();
    if (crudo.length > MAX_BODY) throw new HttpError(413, "Demasiados datos en la planilla.", "MUY_GRANDE");
    let json: unknown;
    try {
      json = JSON.parse(crudo);
    } catch {
      throw new HttpError(400, "No se recibieron los datos de la planilla.");
    }
    const r = generarOpcSchema.safeParse(json);
    if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? "Datos inválidos.", "VALIDACION");
    const d = r.data;

    const fuentes = await Promise.all(FUENTES.map((f) => leer("public", "fonts", "manuscrita", f)));
    // Firma propia (Ajustes): solo si el coordinador es la persona de esta cuenta. Nunca el nombre escrito.
    const perfil = (await adminDb().collection("users").doc(user.uid).get()).data();
    const miFirma = typeof perfil?.firma === "string" && perfil.firma ? new Uint8Array(Buffer.from(perfil.firma, "base64")) : null;
    const esMio = (n?: string) => !!n?.trim() && !!perfil?.nombre && (normalize(n) === normalize(perfil.nombre) || similitud(n, perfil.nombre) >= 0.8);
    const semilla = Math.floor(Math.random() * 2 ** 31);
    const pdfs: Array<{ nombre: string; bytes: Uint8Array }> = [];

    if (d.documento !== "slya" && d.opc) {
      const plantilla = await leer("templates", "opc", "Plantilla_OPC.pdf");
      pdfs.push({ nombre: archivo("OPC", d.opc.evento), bytes: await generarOpc({ ...d.comun, ...d.opc, firma: esMio(d.opc.coordinador) ? miFirma : null }, plantilla, fuentes, semilla) });
    }
    if (d.documento !== "opc" && d.slya) {
      const plantilla = await leer("templates", "opc", "Plantilla_SLYA.pdf");
      pdfs.push({ nombre: archivo("SLYA", d.comun.dependencia), bytes: await generarSlya({ ...d.comun, ...d.slya, firma: esMio(d.slya.coordinador) ? miFirma : null }, plantilla, fuentes, semilla + 1) });
    }

    // Si no se pudiera recordar, la descarga igual sale.
    await recordarDependencia(user.uid, d.comun).catch((e) => console.error("[opc] recordar dependencia", e));

    if (pdfs.length === 1) {
      return new NextResponse(Buffer.from(pdfs[0].bytes), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(pdfs[0].nombre)}`,
          "Cache-Control": "no-store",
        },
      });
    }
    const { default: PizZip } = await import("pizzip");
    const zip = new PizZip();
    for (const p of pdfs) zip.file(p.nombre, p.bytes);
    const nombreZip = archivo("Planillas OPC", d.comun.dependencia).replace(/\.pdf$/, ".zip");
    return new NextResponse(new Uint8Array(zip.generate({ type: "uint8array" })), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(nombreZip)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}
