import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument, rgb } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { detectarEncabezado, detectarTabla, type Raster } from "@/lib/general/cuadricula";
import { planificar, valoresDeRegistro, valoresFila, type FilaElegida, type Opciones } from "@/lib/general/completar";
import { emparejar, similitud } from "@/lib/general/emparejar";
import { escribirPdf } from "@/lib/general/escribir";

// Formato oficial (píxeles de una página de 1240 × 940): bordes de columnas y filas.
const XS = [65, 97, 353, 430, 518, 585, 662, 728, 795, 873, 1148];
const ENCABEZADO = [240, 282];
const FILA = 29.5;
const W = 1240;
const H = 940;
const filaY = (i: number) => Math.round(ENCABEZADO[1] + i * FILA);

/**
 * Planilla sintética "escrita a mano": cuadrícula, recuadro del logo, encabezado gris y trazos de tinta
 * en NOMBRE/CÉDULA/TELÉFONO/FIRMA (sin texto). Se arma igual como imagen (para detectar) y como PDF.
 */
function planilla(personas: number, sinFirma: number[]) {
  const gris = new Uint8Array(W * H).fill(255);
  const pinta = (x0: number, y0: number, x1: number, y1: number, v = 0) => {
    for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) gris[y * W + x] = v;
  };
  const lineas: Array<[number, number, number, number]> = [];
  const linea = (x0: number, y0: number, x1: number, y1: number) => {
    lineas.push([x0, y0, x1, y1]);
    pinta(x0, y0, x1, y1);
  };
  // Recuadro del logo (líneas largas que NO son la tabla).
  linea(65, 57, 1153, 58);
  linea(65, 122, 1153, 123);
  // Encabezado gris de la tabla.
  pinta(XS[0], ENCABEZADO[0], XS[10], ENCABEZADO[1], 166);
  // Horizontales de la tabla.
  linea(XS[0], ENCABEZADO[0], XS[10], ENCABEZADO[0] + 1);
  for (let i = 0; i <= 20; i++) linea(XS[0], filaY(i), XS[10], filaY(i) + 1);
  // Verticales.
  for (const x of XS) linea(x, ENCABEZADO[0], x + 1, filaY(20));
  // Tinta: zigzags dentro de las celdas (nombre, cédula, teléfono, firma).
  const trazos: Array<[number, number, number, number]> = [];
  const garabato = (c0: number, c1: number, fila: number) => {
    const y0 = filaY(fila) + 9;
    const y1 = filaY(fila + 1) - 9;
    for (let x = XS[c0] + 8; x < XS[c1] - 10; x += 6) {
      const y = (x / 6) % 2 ? y0 : y1;
      pinta(x, Math.min(y, y0 + 4), x + 2, Math.max(y, y1 - 4));
      trazos.push([x, y0, x + 2, y1]);
    }
  };
  for (let i = 0; i < personas; i++) {
    garabato(1, 2, i);
    garabato(2, 3, i);
    garabato(3, 4, i);
    if (!sinFirma.includes(i)) garabato(9, 10, i);
  }
  return { raster: { w: W, h: H, gris } as Raster, lineas, trazos };
}

async function comoPdf(lineas: Array<[number, number, number, number]>, trazos: Array<[number, number, number, number]>) {
  const pdf = await PDFDocument.create();
  const k = 0.6; // pt por px
  const page = pdf.addPage([W * k, H * k]);
  for (const [x0, y0, x1, y1] of [...lineas, ...trazos]) {
    page.drawRectangle({ x: x0 * k, y: (H - y1) * k, width: Math.max(1, x1 - x0) * k, height: Math.max(1, y1 - y0) * k, color: rgb(0, 0, 0) });
  }
  return { bytes: await pdf.save(), k };
}

const fuentes = ["PatrickHand-Regular.ttf", "GochiHand-Regular.ttf"].map((f) =>
  new Uint8Array(readFileSync(path.join(__dirname, "..", "public", "fonts", "manuscrita", f))),
);

const opciones: Opciones = { citacion: "18:30", salida: "22:30", valorHora: 10000, extras: { ac: 1, c: 2 } };

describe("Coordinación general: completar la planilla escrita a mano", () => {
  it("calcula como la planilla: A = 4 h, AC = 5 h, C y coordinadora general = 6 h", () => {
    expect(valoresFila("A", opciones)).toMatchObject({ cargo: "A", llegada: "6:30 pm", salida: "10:30 pm", horas: "4", valor: "40.000" });
    expect(valoresFila("AC", opciones)).toMatchObject({ cargo: "AC", llegada: "5:30 pm", horas: "5", valor: "50.000" });
    expect(valoresFila("C", opciones)).toMatchObject({ cargo: "C", llegada: "4:30 pm", horas: "6", valor: "60.000" });
    // La coordinadora general se anota "A" pero con las horas del coordinador.
    expect(valoresFila("G", opciones)).toMatchObject({ cargo: "A", llegada: "4:30 pm", horas: "6", valor: "60.000" });
  });

  it("detecta la tabla (no el recuadro del logo), las 20 filas y quién tiene nombre y firma", () => {
    const { raster } = planilla(18, [6]);
    const t = detectarTabla(raster)!;
    expect(t).not.toBeNull();
    expect(t.filas).toHaveLength(20);
    t.xs.forEach((x, i) => expect(Math.abs(x - XS[i])).toBeLessThanOrEqual(2));
    expect(t.filas.filter((f) => f.conNombre)).toHaveLength(18);
    expect(t.filas.findIndex((f) => !f.conNombre)).toBe(18);
    expect(t.filas[6].conFirma).toBe(false);
    expect(t.filas.filter((f) => f.conNombre && !f.conFirma)).toHaveLength(1);
    expect(t.filas.every((f) => !f.yaLlena)).toBe(true);
  });

  it("encuentra las líneas del encabezado y sabe cuáles ya vienen escritas", () => {
    const { raster } = planilla(4, []);
    const linea = (x0: number, x1: number, y: number) => {
      for (let yy = y; yy <= y + 1; yy++) for (let x = x0; x <= x1; x++) raster.gris[yy * W + x] = 0;
    };
    // Formato oficial: evento; fecha, citación, hora evento, finalización; firmas de coordinadores.
    linea(228, 656, 152);
    linea(112, 237, 186);
    linea(360, 510, 186);
    linea(633, 788, 186);
    linea(945, 1120, 186);
    linea(296, 538, 215);
    linea(876, 1126, 215);
    // La fecha ya viene escrita (trazos encima de su línea).
    for (let x = 130; x < 220; x += 5) for (let y = 172; y < 183; y++) raster.gris[y * W + x] = 20;
    const t = detectarTabla(raster)!;
    const e = detectarEncabezado(raster, t);
    expect(Object.keys(e).sort()).toEqual(["citacion", "evento", "fecha", "finalizacion", "horaEvento"]);
    expect(Math.abs(e.evento!.caja.x0 - 228)).toBeLessThanOrEqual(3);
    expect(Math.abs(e.finalizacion!.caja.x1 - 1120)).toBeLessThanOrEqual(3);
    expect(e.fecha!.conTinta).toBe(true);
    expect(e.evento!.conTinta).toBe(false);
    expect(e.horaEvento!.conTinta).toBe(false);
  });

  it("no reconoce una página sin la tabla", () => {
    expect(detectarTabla({ w: 400, h: 300, gris: new Uint8Array(400 * 300).fill(255) })).toBeNull();
  });

  it("escribe solo CARGO…VALOR y la fila Total, sin perder el contenido original", async () => {
    const { raster, lineas, trazos } = planilla(4, []);
    const t = detectarTabla(raster)!;
    const personas = t.filas.filter((f) => f.conNombre);
    const filas: FilaElegida[] = personas.map((f, i) => ({ pagina: 0, celdas: f.celdas, rol: i === 0 ? "C" : i === 3 ? "G" : "A" }));
    const tot = t.filas[personas.length];
    const plan = planificar(filas, { pagina: 0, horas: tot.celdas.horas, valor: tot.celdas.valor }, opciones);
    expect(plan.totalHoras).toBe(6 + 4 + 4 + 6);
    expect(plan.totalValor).toBe(200000);
    // Solo columnas CARGO…VALOR (x entre el borde de CARGO y el de FIRMA).
    for (const tr of plan.trazos) {
      expect(tr.celda.x0).toBeGreaterThanOrEqual(XS[4] - 2);
      expect(tr.celda.x1).toBeLessThanOrEqual(XS[9] + 2);
    }

    const { bytes, k } = await comoPdf(lineas, trazos);
    const geo = { aPdf: (x: number, y: number): [number, number] => [x * k, (H - y) * k], pxPorPt: 1 / k };
    const out = await escribirPdf(bytes, plan.trazos, [geo], fuentes, 42);
    const original = await PDFDocument.load(bytes);
    const completo = await PDFDocument.load(out);
    expect(completo.getPageCount()).toBe(original.getPageCount());
    expect(completo.getPage(0).getSize()).toEqual(original.getPage(0).getSize());
    const texto = (await pdfParse(Buffer.from(out))).text.replace(/\s+/g, "");
    for (const v of ["6:30pm", "10:30pm", "4:30pm", "40.000", "60.000", "Total", "200.000"]) expect(texto).toContain(v);
    // Otra semilla, otra "mano": el resultado cambia pero dice lo mismo.
    const otro = await escribirPdf(bytes, plan.trazos, [geo], fuentes, 7);
    expect(Buffer.from(otro).equals(Buffer.from(out))).toBe(false);
  });
});

describe("pdf.js", () => {
  it("el worker servido en /public es el de la versión instalada", () => {
    const version = JSON.parse(readFileSync(path.join(__dirname, "..", "node_modules", "pdfjs-dist", "package.json"), "utf8")).version as string;
    const worker = readFileSync(path.join(__dirname, "..", "public", "pdfjs", "pdf.worker.min.mjs"), "utf8");
    expect(worker).toContain(version);
  });
});

describe("Coordinación general: emparejar la hoja firmada con el REGISTRO", () => {
  // Nombres inventados, escritos con errores como los del reconocimiento de escritura.
  const registro = ["Laura Gómez Restrepo", "Andrés Felipe Ríos", "Camila Zapata Mejía", "Juan Pablo Arango", "Valentina Henao Ruiz", "Dairo Andrés Soto Parra"];

  it("cada fila encuentra a su persona aunque el orden y la escritura cambien", () => {
    const hoja = ["Andres Feliqe Rios 1012345678", "Lavra Gomaz Rastrepo", null, "Juon Pabla Aranqo", "Dairu Ankez Sato Forro", "Camla Zapota Mejia", "Lucía Ruiz Valencia"];
    expect(emparejar(hoja, registro)).toEqual([1, 0, -1, 3, 5, 2, -1]);
  });

  it("no confunde a alguien que solo comparte apellidos", () => {
    expect(similitud("Lucía Ruiz Valencia", "Valentina Henao Ruiz")).toBeLessThanOrEqual(0.62);
    expect(emparejar(["Lucía Ruiz Valencia"], ["Valentina Henao Ruiz"])).toEqual([-1]);
  });

  it("usa los datos exactos del REGISTRO (cargo, horas y valor)", () => {
    const v = valoresDeRegistro({ nombre: "X", cargo: "AC", llegada: "17:30", salida: "22:30", horas: 5, valor: 50000 }, opciones);
    expect(v).toMatchObject({ cargo: "AC", llegada: "5:30 pm", salida: "10:30 pm", horas: "5", valor: "50.000" });
    // Lo que falte se completa con la regla.
    expect(valoresDeRegistro({ nombre: "Y", cargo: "A", llegada: null, salida: null, horas: null, valor: null }, opciones)).toMatchObject({ llegada: "6:30 pm", horas: "4", valor: "40.000" });
  });
});

describe("Word editable", () => {
  it("nombre, cédula y teléfono van en cuadros aparte (con la letra original o vacíos) y el XML es válido", async () => {
    const { hojaEditableAWord } = await import("@/lib/general/word");
    const { DOMParser } = await import("@xmldom/xmldom");
    const PizZip = (await import("pizzip")).default;
    const fuente = new Uint8Array(readFileSync(path.join(process.cwd(), "public/fonts/manuscrita/PatrickHand-Regular.ttf")));
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const blob = await hojaEditableAWord(
      [{ jpeg, anchoPt: 842, altoPt: 595 }],
      [{ pagina: 0, x: 300, y: 200, ancho: 40, alto: 14, texto: "A", pluma: 1 }],
      [{ nombre: "Patrick Hand", bytes: fuente }],
      7,
      [
        { pagina: 0, x: 20, y: 200, ancho: 150, alto: 12, jpeg },
        { pagina: 0, x: 175, y: 200, ancho: 50, alto: 12, jpeg: null },
      ],
    );
    const zip = new PizZip(new Uint8Array(await blob.arrayBuffer()));
    const doc = zip.file("word/document.xml")!.asText();
    const errores: string[] = [];
    new DOMParser({ onError: (_n: string, m: string) => errores.push(m) } as never).parseFromString(doc, "text/xml");
    expect(errores).toEqual([]);
    expect(doc.match(/txBox="1"/g)).toHaveLength(3); // 2 celdas originales + el dato "A"
    expect(doc).toContain('r:embed="rIdC1"');
    expect(doc).not.toContain("rIdC2");
    expect(zip.file("word/media/celda1.jpeg")).toBeTruthy();
    expect(zip.file("word/_rels/document.xml.rels")!.asText()).toContain('Id="rIdC1"');
    // Las ids de dibujo no se repiten (Word se queja si sí).
    const ids = [...doc.matchAll(/docPr id="(\d+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
