import { deflateSync, inflateSync } from "node:zlib";
import { PDFDocument, PDFDict, PDFName, rgb } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { coincidirNombre } from "@/lib/personal/matching";
import { guardarPersonaSchema } from "@/lib/personal";
import { escribirPdf } from "@/lib/general/escribir";

function crc32(bytes: Buffer) {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngNegro() {
  const chunk = (type: string, data: Buffer) => {
    const tag = Buffer.from(type);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc32(Buffer.concat([tag, data])));
    return Buffer.concat([len, tag, data, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.from([0, 0, 0, 0, 255, 255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 0]);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

describe("Base de firmas", () => {
  it("normaliza tildes y espacios, y solo acepta coincidencia exacta", () => {
    const base = [{ id: "a", nombre: "Camila Zapata Mejía", nombreNorm: "camila zapata mejia" }];
    expect(coincidirNombre("  CAMILA   ZAPATA MEJIA ", base)).toMatchObject({ estado: "unica", persona: { id: "a" } });
    expect(coincidirNombre("Camila Zapata", base)).toEqual({ estado: "sin-firma" });
  });

  it("no elige automáticamente entre dos personas con el mismo nombre", () => {
    const base = ["a", "b"].map((id) => ({ id, nombre: "Juan Pérez", nombreNorm: "juan perez" }));
    expect(coincidirNombre("Juan Perez", base)).toMatchObject({ estado: "ambigua", personas: [{ id: "a" }, { id: "b" }] });
  });

  it("exige consentimiento y rechaza firmas no PNG o mayores a 150 KB con mensaje en español", () => {
    const common = { nombre: "Persona Inventada", firma: Buffer.from(pngNegro()).toString("base64"), consentimiento: { otorgado: true }, guardarCedula: false, guardarTelefono: false };
    expect(guardarPersonaSchema.safeParse({ ...common, consentimiento: { otorgado: false } }).success).toBe(false);
    const invalido = guardarPersonaSchema.safeParse({ ...common, firma: Buffer.from("esto no es png").toString("base64") });
    expect(invalido.success).toBe(false);
    if (!invalido.success) expect(invalido.error.issues[0].message).toMatch(/PNG válido/i);
    const pngGrande = Buffer.concat([Buffer.from(pngNegro()), Buffer.alloc(150 * 1024)]);
    const grande = guardarPersonaSchema.safeParse({ ...common, firma: pngGrande.toString("base64") });
    expect(grande.success).toBe(false);
    if (!grande.success) expect(grande.error.issues[0].message).toMatch(/150 KB/i);
  });

  it("inserta la imagen en la celda pedida, conserva el texto de plantilla y deja FIRMA vacía al apagar la opción", async () => {
    const original = await PDFDocument.create();
    const page = original.addPage([200, 100]);
    page.drawText("Plantilla sin cambios", { x: 10, y: 80, color: rgb(0, 0, 0) });
    const bytes = new Uint8Array(await original.save());
    const geo = { pxPorPt: 1, aPdf: (x: number, y: number): [number, number] => [x, 100 - y] };
    const png = pngNegro();
    const trazos = [{ pagina: 0, celda: { x0: 80, x1: 150, y0: 40, y1: 60 }, texto: "", pluma: 1, imagen: png, firmaPersonal: true }];
    const conFirma = await escribirPdf(bytes, trazos, [geo], [], 22);
    const sinFirma = await escribirPdf(bytes, [], [geo], [], 22);
    const con = await PDFDocument.load(conFirma);
    const sin = await PDFDocument.load(sinFirma);
    const xobj = (doc: PDFDocument) => doc.getPages()[0].node.Resources()?.lookup(PDFName.of("XObject"), PDFDict).values().length ?? 0;
    expect(xobj(con)).toBeGreaterThan(0);
    expect(xobj(sin)).toBe(0);
    const stringsDePagina = (doc: PDFDocument) => {
      const content = doc.getPages()[0].node.Contents() as unknown as { asArray?: () => unknown[]; getUnencodedContents?: () => Uint8Array; getContents?: () => Uint8Array };
      const streams = content.asArray?.() ?? [content];
      return streams.map((entry) => {
        const stream = (doc.context.lookup(entry as never) ?? entry) as typeof content;
        const bytes = stream.getUnencodedContents?.() ?? stream.getContents?.() ?? new Uint8Array();
        try { return inflateSync(Buffer.from(bytes)).toString("latin1"); }
        catch { return Buffer.from(bytes).toString("latin1"); }
      }).join("\n");
    };
    const textoPlantillaHex = Buffer.from("Plantilla sin cambios").toString("hex").toUpperCase();
    const contenido = stringsDePagina(con);
    expect(contenido).toContain(textoPlantillaHex);
    expect(stringsDePagina(sin)).toContain(textoPlantillaHex);
    const antesDeImagen = contenido.slice(0, contenido.lastIndexOf("/Image-"));
    const matrices = [...antesDeImagen.matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) cm/g)];
    const [x, y] = matrices.at(-2)!.slice(1).map(Number);
    expect(Math.abs(x - 106.5)).toBeLessThan(2);
    expect(Math.abs(y - 41.5)).toBeLessThan(2);
  });
});
