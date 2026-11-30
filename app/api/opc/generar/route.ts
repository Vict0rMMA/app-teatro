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
import { isPngBytes, nombreNorm } from "@/lib/personal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
const MAX_BODY = 1_000_000;
const FUENTES = ["PatrickHand-Regular.ttf", "GochiHand-Regular.ttf"];
const leer = (...p: string[]) => readFile(path.join(process.cwd(), ...p)).then((b) => new Uint8Array(b));
const archivo = (prefijo: string, nombre: string) => `${prefijo} ${nombre.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim()}`.slice(0, 90).trim() + ".pdf";

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "opc"), rateLimit(user.uid, "opc-generar", 120, 60 * 60 * 1000)]);
    const crudo = await req.text();
    if (crudo.length > MAX_BODY) throw new HttpError(413, "Demasiados datos en la planilla.", "MUY_GRANDE");
    let json: unknown;
    try { json = JSON.parse(crudo); } catch { throw new HttpError(400, "No se recibieron los datos de la planilla."); }
    const r = generarOpcSchema.safeParse(json);
    if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? "Datos inválidos.", "VALIDACION");
    const d = r.data;
    const completarFirmas = !!d.opc?.completarFirmas;
    const completarDatosBase = !!d.opc?.completarDatosBase;
    const idsElegidos = d.opc?.personal.map((p) => p.firmaPersonaId).filter((x): x is string => !!x) ?? [];
    if (idsElegidos.length || completarFirmas || completarDatosBase) await requireSeccion(user, "personal");

    if (d.opc && (idsElegidos.length || completarFirmas || completarDatosBase)) {
      const base = await adminDb().collection("personal").where("uid", "==", user.uid).get();
      const ids = new Set(idsElegidos);
      if (completarFirmas || completarDatosBase) for (const row of d.opc.personal) {
        const matches = base.docs.filter((p) => p.data().nombreNorm === nombreNorm(row.nombre));
        if (matches.length === 1 && ((completarFirmas && !row.firmaPersonaId) || (completarDatosBase && (!row.cedula || !row.telefono)))) ids.add(matches[0].id);
      }
      const porId = new Map<string, { nombreNorm: string; firma: Uint8Array; cedula: string; telefono: string }>();
      await Promise.all([...ids].map(async (id) => {
        const snap = await adminDb().collection("personal").doc(id).get();
        const p = snap.data();
        if (!p || p.uid !== user.uid || p.consentimiento?.otorgado !== true) throw new HttpError(403, "La firma elegida no tiene autorización vigente.", "SIN_CONSENTIMIENTO");
        const bytes = Buffer.from(String(p.firma ?? ""), "base64");
        if (bytes.length > 150 * 1024 || !isPngBytes(bytes)) throw new HttpError(400, "La firma guardada no es un PNG válido.");
        porId.set(id, { nombreNorm: String(p.nombreNorm), firma: new Uint8Array(bytes), cedula: String(p.cedula ?? ""), telefono: String(p.telefono ?? "") });
      }));
      const usados = new Set<string>();
      for (const row of d.opc.personal) {
        const idsFila = row.firmaPersonaId ? [row.firmaPersonaId] : base.docs.filter((p) => p.data().nombreNorm === nombreNorm(row.nombre)).map((p) => p.id);
        if (idsFila.length !== 1) continue;
        const id = idsFila[0];
        const persona = porId.get(id);
        if (!persona) continue;
        if (persona.nombreNorm !== nombreNorm(row.nombre)) throw new HttpError(400, "La persona elegida no coincide con el nombre de la fila.", "NOMBRE_NO_COINCIDE");
        if (completarFirmas) { (row as typeof row & { firma?: Uint8Array }).firma = persona.firma; usados.add(id); }
        if (completarDatosBase) {
          if (!row.cedula && persona.cedula) row.cedula = persona.cedula;
          if (!row.telefono && persona.telefono) row.telefono = persona.telefono;
        }
      }
      await Promise.all([...usados].map((personaId) => adminDb().collection("auditoria").add({ uid: user.uid, accion: "firma_usada", personaId, eventoNombre: d.opc?.evento ?? "", fecha: Date.now() })));
    }

    const fuentes = await Promise.all(FUENTES.map((f) => leer("public", "fonts", "manuscrita", f)));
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
    await recordarDependencia(user.uid, d.comun).catch(() => undefined);
    if (pdfs.length === 1) return new NextResponse(Buffer.from(pdfs[0].bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(pdfs[0].nombre)}`, "Cache-Control": "private, no-store" } });
    const { default: PizZip } = await import("pizzip");
    const zip = new PizZip();
    for (const p of pdfs) zip.file(p.nombre, p.bytes);
    const nombreZip = archivo("Planillas OPC", d.comun.dependencia).replace(/\.pdf$/, ".zip");
    return new NextResponse(new Uint8Array(zip.generate({ type: "uint8array" })), { headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(nombreZip)}`, "Cache-Control": "private, no-store" } });
  } catch (err) { return handleError(err, new URL(req.url).pathname); }
}
