/**
 * Pruebas de caracterización: fijan la salida de cada generador para que una limpieza u optimización no
 * cambie nada. Se guarda solo una huella (sha256) del contenido, nunca el contenido: así los datos de
 * los samples no quedan copiados en las instantáneas. Si una huella cambia sin querer, algo cambió.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import PizZip from "pizzip";
import { describe, expect, it, vi } from "vitest";
import type { Fila } from "@/lib/consolidado/tipos";
import { generarPlanillas, type PlanillaInput } from "@/lib/docx/planillas";
import { paragraphsText } from "@/lib/docx/xml";
import { trazosHojaOpc } from "@/lib/opc/hoja";
import { trazosOpc, trazosSlya, type DatosOpc, type DatosSlya } from "@/lib/opc/generar";
import { parseRegistro } from "@/lib/registro";
import { calcularRegistro, prepararPersonal } from "@/lib/registro/calculo";
import { fillRegistroDocx, type RegistroPersona } from "@/lib/registro/docx";

vi.mock("server-only", () => ({}));

const huella = (x: unknown) => createHash("sha256").update(typeof x === "string" ? x : JSON.stringify(x)).digest("hex").slice(0, 16);
const fx = (n: string) => readFileSync(path.join(__dirname, "..", "samples", n));
const texto = (buf: Buffer | Uint8Array) => paragraphsText(new PizZip(buf).file("word/document.xml")!.asText());
// Las imágenes (firmas) se cambian por su tamaño para que la huella no dependa del buffer.
const sinBytes = (o: unknown) => JSON.parse(JSON.stringify(o, (_k, v) => (v instanceof Uint8Array ? `png:${v.length}` : v)));

const firma = readFileSync(path.join(__dirname, "..", "public", "logo-udem.png"));
const base: PlanillaInput = {
  evento: "Evento de Prueba",
  fecha: "2026-11-18",
  horaEvento: "19:30",
  horaCitacion: "18:00",
  coordinador: "Coordinadora Prueba",
  notaLlaves: "Nota de prueba.",
  aforo: 500,
  evaluacion: { reclamos: "Sin reclamos.", aspectosMejorar: "", aspectosPermanecer: "", sugerencias: "Ninguna.", notas: ["Nota de prueba."] },
  localidades: {},
  firma,
};

describe("caracterización de generadores", () => {
  it("LLAVES, COLILLAS y EVALUACIÓN", () => {
    const files = generarPlanillas(base);
    expect(files.map((f) => [f.name, huella(texto(f.buffer))])).toMatchSnapshot();
  });

  it("REGISTRO completado desde los samples", async () => {
    const out: Array<[string, string]> = [];
    for (const n of ["registro-congreso.docx", "registro-red-de-escuelas.docx"]) {
      const r = await parseRegistro(n, fx(n));
      const prep = prepararPersonal(r.staff, r.horaCitacion);
      const calc = calcularRegistro(prep.rows, { salida: prep.salida, horaCitacion: r.horaCitacion });
      const personas: RegistroPersona[] = prep.rows.map((p, i) => ({ ...p, ...calc.filas[i] }));
      out.push([n, huella(texto(fillRegistroDocx(fx(n), personas, { horas: calc.totalHoras, valor: calc.totalValor })))]);
    }
    expect(out).toMatchSnapshot();
  });

  const nombres = Array.from({ length: 12 }, (_, i) => `Persona Prueba ${i + 1}`);
  const opc: DatosOpc = {
    evento: "Evento de Prueba",
    area: "201001",
    dependencia: "Dependencia de Prueba",
    proyecto: "99999999",
    fecha: "2026-10-17",
    centroCostos: "35010001",
    horaCitacion: "09:00",
    horaEvento: "10:00",
    horaFin: "17:00",
    coordinador: "Coordinadora Prueba",
    personal: nombres.map((nombre, i) => ({ nombre, cedula: String(1000000000 + i), telefono: `300000000${i % 10}`, llegada: "09:00", salida: i % 3 ? "17:00" : "13:30", horas: i % 3 ? 8 : 4.5, valor: i % 3 ? 80000 : 45000 })),
  };
  const slya: DatosSlya = {
    dependencia: "Dependencia de Prueba",
    area: "201001",
    proyecto: "99999999",
    centroCostos: "35010001",
    cuenta: "720802046 1",
    coordinador: "Coordinadora Prueba",
    cedulaCoordinador: "1000000000",
    eventos: [
      { evento: "Evento uno", fecha: "2026-10-23", llegada: "10:00", salida: "12:00", horas: 2, valor: 22000 },
      { evento: "Evento dos", fecha: "2026-10-30", llegada: "14:00", salida: "16:30", horas: 2.5, valor: 27500 },
    ],
  };

  it("OPC y SLYA en blanco: qué se escribe y dónde", () => {
    expect(huella(sinBytes(trazosOpc(opc)))).toMatchSnapshot();
    expect(huella(sinBytes(trazosOpc({ ...opc, firma: new Uint8Array([1, 2, 3]) })))).toMatchSnapshot();
    expect(huella(sinBytes(trazosSlya(slya)))).toMatchSnapshot();
  });

  it("OPC sobre la hoja firmada: filas nuevas, corregidas y total", () => {
    const t = trazosHojaOpc(
      [
        { pagina: 0, y0: 400, y1: 420, llegada: "08:00", salida: "12:00", horas: 4, valor: 40000 },
        { pagina: 0, y0: 420, y1: 440, llegada: "08:00", salida: "16:00", horas: 8, valor: 88000, nombre: "Persona Corregida", camposCorregidos: ["nombre", "salida"] },
      ],
      { pagina: 0, celda: { x0: 400, x1: 460, y0: 700, y1: 715 }, valor: 128000, tapar: true },
      [{ pagina: 0, campo: "evento", texto: "Evento de Prueba", corregir: true }],
    );
    expect(huella(sinBytes(t))).toMatchSnapshot();
  });

  it("exportaciones del consolidado", async () => {
    const { tsv, tablaHtml, excelGeneral, excelPorDependencia, celdasCopia } = await import("@/lib/consolidado/exportar");
    const fila = (p: Partial<Fila>, n: number): Fila => ({
      nombre: "Persona Prueba",
      cedula: "1000000001",
      dependencia: "Dependencia A",
      fecha: "2026-10-17",
      evento: "Evento de Prueba",
      labor: "Logístico",
      inicio: "14:00",
      final: "18:00",
      horas: 4,
      valorHora: 10_000,
      total: 40_000,
      centroCostos: "29150006-202001",
      cuenta: "72090204",
      proyecto: "202001",
      origen: { archivo: "prueba.xlsx", fila: n },
      ...p,
    });
    const filas = [
      fila({}, 1),
      fila({ nombre: "Otra Persona", cedula: "1000000002", labor: "Coordinador", valorHora: 11_000, total: 44_000 }, 2),
      fila({ nombre: "Tercera Persona", cedula: "1000000003", dependencia: "Dependencia B", inicio: "18:30", final: "23:00", horas: 4.5, total: 45_000 }, 3),
    ];
    expect(huella(filas.map((f) => celdasCopia(f)))).toMatchSnapshot();
    expect(huella(tsv(filas, undefined, true))).toMatchSnapshot();
    expect(huella(tsv(filas, { hora: "AM", dinero: "punto" }))).toMatchSnapshot();
    expect(huella(tablaHtml(filas))).toMatchSnapshot();
    const { default: Excel } = await import("exceljs");
    const leer = async (bytes: Uint8Array) => {
      const wb = new Excel.Workbook();
      await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
      return wb.worksheets.map((ws) => ({
        nombre: ws.name,
        anchos: ws.columns?.map((c) => c.width) ?? [],
        celdas: ws.getSheetValues().map((r) => r),
        formatos: Array.from({ length: ws.rowCount }, (_, i) => ws.getRow(i + 1).values && Array.from({ length: ws.columnCount }, (_, j) => ws.getCell(i + 1, j + 1).numFmt ?? "")),
      }));
    };
    expect(huella(await leer(await excelGeneral(filas)))).toMatchSnapshot();
    expect(huella(await leer(await excelPorDependencia(filas)))).toMatchSnapshot();
  });
});
