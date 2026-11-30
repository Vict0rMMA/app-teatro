import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { fechaOpc, generarOpc, generarSlya, horaOpc, horasOpc, trazosOpc, trazosSlya, valorOpc, type DatosOpc, type DatosSlya } from "@/lib/opc/generar";
import { OPC, SLYA } from "@/lib/opc/plantillas";
import { generarOpcSchema } from "@/lib/opc/schema";

// Datos inventados.
const raiz = path.join(__dirname, "..");
const plantilla = (f: string) => new Uint8Array(readFileSync(path.join(raiz, "templates", "opc", f)));
const fuentes = ["PatrickHand-Regular.ttf", "GochiHand-Regular.ttf"].map((f) => new Uint8Array(readFileSync(path.join(raiz, "public", "fonts", "manuscrita", f))));
const texto = async (bytes: Uint8Array) => (await pdfParse(Buffer.from(bytes))).text as string;

const NOMBRES = ["Lucía Ruiz Valencia", "Mateo Gil Arango", "Sara Toro Mejía", "Juan Pablo Ochoa", "Camila Ríos Vélez", "Andrés Mora Díaz", "Paula Henao Cano", "Tomás Vélez Ruiz", "Elena Cano Gil", "Diego Arango Ríos", "Marta Gil Toro", "Pedro Ochoa Mora"];

const opc: DatosOpc = {
  evento: "Muestra de diseño",
  area: "201001",
  dependencia: "Facultad de Diseño",
  proyecto: "99999999",
  fecha: "2026-10-17",
  centroCostos: "35010001",
  horaCitacion: "09:00",
  horaEvento: "10:00",
  horaFin: "17:00",
  coordinador: "Coordinadora Prueba",
  personal: NOMBRES.map((nombre, i) => ({ nombre, cedula: String(1000000000 + i), telefono: `300000000${i}`, llegada: "09:00", salida: "17:00", horas: 8, valor: 80000 })),
};

const slya: DatosSlya = {
  dependencia: "Facultad de Diseño",
  area: "201001",
  proyecto: "99999999",
  centroCostos: "35010001",
  cuenta: "720802046 1",
  coordinador: "Coordinadora Prueba",
  cedulaCoordinador: "1000000000",
  eventos: [
    { evento: "Servicios logísticos y administrativos", fecha: "2026-10-23", llegada: "10:00", salida: "12:00", horas: 2, valor: 22000 },
    { evento: "Muestra de diseño", fecha: "2026-10-17", llegada: "09:00", salida: "17:00", horas: 8, valor: 88000 },
    { evento: "Conversatorio", fecha: "2026-10-30", llegada: "14:00", salida: "16:30", horas: 2.5, valor: 27500 },
  ],
};

describe("Planilla OPC y SLYA", () => {
  it("formatos escritos a mano", () => {
    expect(horaOpc("08:00")).toBe("8:00 AM");
    expect(horaOpc("12:00")).toBe("12:00 PM");
    expect(horaOpc("17:30")).toBe("5:30 PM");
    expect(horaOpc("00:15")).toBe("12:15 AM");
    expect(fechaOpc("2026-10-17")).toBe("17/10/2026");
    expect(valorOpc(80000)).toBe("80.000");
    expect(valorOpc(1250000)).toBe("1.250.000");
    expect(horasOpc(8)).toBe("8");
    expect(horasOpc(2.5)).toBe("2,5");
  });

  it("OPC con 12 personas: 10 en la primera hoja y 2 en la segunda, FIRMA en blanco y total en la última", async () => {
    const { paginas, trazos } = trazosOpc(opc);
    expect(paginas).toBe(2);
    // En la tabla nada se escribe en la columna FIRMA (desde x = 539).
    expect(trazos.filter((t) => t.celda.y0 >= OPC.filas[0].y0).every((t) => t.celda.x1 <= 539)).toBe(true);
    // Todo cae dentro de la página y de su celda o línea.
    expect(trazos.every((t) => t.celda.x0 >= 36 && t.celda.x1 <= 760 && t.celda.y0 > 140 && t.celda.y1 < 575)).toBe(true);
    // Encabezado repetido en las dos hojas.
    expect(trazos.filter((t) => t.texto === "Facultad de Diseño").map((t) => t.pagina)).toEqual([0, 1]);
    // 6 personas en la hoja 1 y 2 en la 2.
    const nombres = trazos.filter((t) => NOMBRES.includes(t.texto));
    expect(nombres.filter((t) => t.pagina === 0)).toHaveLength(10);
    expect(nombres.filter((t) => t.pagina === 1)).toHaveLength(2);
    // Total = 12 × 80.000, solo en la última hoja, en su celda (debajo de la fila 10).
    const total = trazos.filter((t) => t.celda.y0 === OPC.total.y0 + 1);
    expect(total).toHaveLength(1);
    expect(total[0]).toMatchObject({ pagina: 1, texto: "960.000" });

    const pdf = await generarOpc(opc, plantilla("Plantilla_OPC.pdf"), fuentes, 7);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(2);
    // El texto impreso de la plantilla se conserva en cada hoja.
    const t = await texto(pdf);
    expect(t.match(/FORMATO DE REGISTRO DE/g)?.length).toBe(2);
    expect(t.match(/HORA FINALIZACI/g)?.length).toBe(2);
    expect(t).toContain("FIRMA");
    // La tabla ampliada lleva las filas 7 a 10 y su fila Total.
    expect(t).toMatch(/10/);
    // Por hoja: el "Total" nuevo y el original (tapado, sigue en la capa de texto como en los formatos reales).
    expect(t.match(/Total/g)?.length).toBe(4);
  });

  it("SLYA con 3 eventos: una hoja y total correcto", async () => {
    const { paginas, trazos } = trazosSlya(slya);
    expect(paginas).toBe(1);
    const total = trazos.find((t) => t.celda.y0 === SLYA.total.y0 + 1);
    expect(total?.texto).toBe("137.500");
    expect(trazos.some((t) => t.texto === "12:00 PM")).toBe(true);
    expect(trazos.some((t) => t.texto === "2,5")).toBe(true);
    // El nombre del coordinador va arriba y en la firma.
    expect(trazos.filter((t) => t.texto === "Coordinadora Prueba")).toHaveLength(2);
    // Filas dentro de la tabla, en su orden.
    const ev = trazos.filter((t) => slya.eventos.some((e) => e.evento === t.texto));
    expect(ev.map((t) => t.celda.y0)).toEqual(SLYA.filas.slice(0, 3).map((f) => f.y0 + 1));

    const pdf = await generarSlya(slya, plantilla("Plantilla_SLYA.pdf"), fuentes, 9);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
    const t = await texto(pdf);
    expect(t).toContain("COORDINADOR");
    expect(t).toContain("CENTRO DE COSTOS");
  });

  it("más de 12 eventos pasan a otra hoja", () => {
    const muchos = { ...slya, eventos: Array.from({ length: 13 }, (_, i) => ({ ...slya.eventos[0], evento: `Evento ${i + 1}` })) };
    expect(trazosSlya(muchos).paginas).toBe(2);
  });

  it("el centro de costos es obligatorio", () => {
    const base = { documento: "slya" as const, comun: { dependencia: "Facultad de Diseño", centroCostos: "", area: "", proyecto: "", cuenta: "" }, slya: { ...slya } };
    const r = generarOpcSchema.safeParse(base);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toMatch(/centro de costos/i);
    expect(generarOpcSchema.safeParse({ ...base, comun: { ...base.comun, centroCostos: "35010001" } }).success).toBe(true);
  });
});
