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
    // El nombre va en NOMBRE COORDINADOR; en FIRMA nunca se escribe el nombre.
    expect(trazos.filter((t) => t.texto === "Coordinadora Prueba")).toHaveLength(1);
    expect(trazos.some((t) => t.imagen)).toBe(false);
    // Con firma propia, la línea de firma lleva la imagen.
    const conFirma = trazosSlya({ ...slya, firma: new Uint8Array([1, 2, 3]) }).trazos.filter((t) => t.imagen);
    expect(conFirma).toHaveLength(1);
    expect(conFirma[0].celda.y1 > SLYA.campos.firmaCoordinador.linea).toBe(true);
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

describe("Planilla OPC firmada", () => {
  it("encuentra las filas (hoja de 10), quién tiene nombre y firma, cuáles ya traen horas y el total", async () => {
    const { detectarHojaOpc, trazosHojaOpc } = await import("@/lib/opc/hoja");
    const k = 2;
    const w = 792 * k;
    const h = 612 * k;
    const gris = new Uint8Array(w * h).fill(255);
    const pinta = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = Math.round(y0 * k); y <= Math.round(y1 * k); y++) for (let x = Math.round(x0 * k); x <= Math.round(x1 * k); x++) gris[y * w + x] = 0;
    };
    // Tabla de 10 filas de 19 pt (como la hoja ampliada) y recuadro del total.
    const bordes = Array.from({ length: 11 }, (_, i) => 364.2 + i * 19);
    for (const y of [336.9, ...bordes]) pinta(41.4, y, 760.1, y + 0.5);
    for (const x of OPC.bordesX) pinta(x, 336.9, x + 0.5, bordes[10]);
    pinta(445.4, 573.2, 539, 573.7);
    // Tinta: nombre en filas 1-3, firma en 1-2, horas ya escritas en la 3; encabezado: evento escrito.
    const garabato = (x0: number, x1: number, y: number) => {
      for (let x = x0; x < x1; x += 3) pinta(x, y + 6, x + 1, y + 13);
    };
    for (const i of [0, 1, 2]) garabato(70, 200, bordes[i]);
    for (const i of [0, 1]) garabato(560, 700, bordes[i]);
    garabato(450, 480, bordes[2]);
    garabato(180, 400, OPC.campos.evento.linea - 12);

    const d = detectarHojaOpc({ w, h, gris, k })!;
    expect(d.filas).toHaveLength(10);
    expect(d.filas.map((f) => f.conNombre)).toEqual([true, true, true, false, false, false, false, false, false, false]);
    expect(d.filas.map((f) => f.conFirma).slice(0, 3)).toEqual([true, true, false]);
    expect(d.filas.map((f) => f.yaLlena).slice(0, 3)).toEqual([false, false, true]);
    expect(Math.round(d.total!.y0)).toBe(554);
    expect(d.encabezadoEscrito).toEqual(["evento"]);

    // Solo se escribe LLEGADA…VALOR, el total y el encabezado que falta; nunca NOMBRE, CÉDULA, TELÉFONO ni FIRMA.
    const filas = d.filas.filter((f) => f.conNombre && !f.yaLlena).map((f) => ({ pagina: 0, y0: f.y0, y1: f.y1, llegada: "08:00", salida: "12:00", horas: 4, valor: 40000 }));
    const t = trazosHojaOpc(filas, { pagina: 0, celda: d.total!, valor: 80000 }, [{ pagina: 0, campo: "centroCostos", texto: "35010001" }]);
    const tabla = t.filter((x) => x.celda.y0 > 360);
    expect(tabla.every((x) => x.celda.x0 >= OPC.columnas.llegada.x0 && x.celda.x1 <= OPC.columnas.valor.x1)).toBe(true);
    expect(t.find((x) => x.texto === "80.000")).toBeTruthy();
    expect(t.some((x) => x.texto === "35010001")).toBe(true);
  });

  it("reemplaza solo los campos corregidos y permite borrar una lectura", async () => {
    const { trazosHojaOpc } = await import("@/lib/opc/hoja");
    const filas = trazosHojaOpc(
      [
        {
          pagina: 0,
          y0: OPC.filas[0].y0,
          y1: OPC.filas[0].y1,
          nombre: "Nombre corregido",
          llegada: "08:00",
          salida: "",
          horas: 4,
          valor: 40000,
          camposCorregidos: ["nombre", "salida"],
        },
      ],
      { pagina: 0, celda: OPC.total, valor: 0, tapar: true },
      [],
    );
    const nombre = filas.find((t) => t.texto === "Nombre corregido")!;
    const salida = filas.find((t) => t.celda.x0 === OPC.columnas.salida.x0 + 2)!;

    expect(nombre.celda.x0).toBe(OPC.columnas.nombre.x0 + 2);
    expect(nombre.tapar).toBeDefined();
    expect(salida.texto).toBe("");
    expect(salida.tapar).toBeDefined();
    expect(filas.some((t) => t.celda.x0 === OPC.columnas.llegada.x0 + 2)).toBe(false);
    expect(filas.some((t) => t.celda.x0 === OPC.columnas.horas.x0 + 2)).toBe(false);

    const { escribirPdf } = await import("@/lib/general/escribir");
    const corregido = await escribirPdf(
      plantilla("Plantilla_OPC.pdf"),
      [nombre],
      [{ pxPorPt: 1, aPdf: (x, y) => [x, 612 - y] }],
      fuentes,
      1,
    );
    expect((await texto(corregido)).replace(/\s/g, "")).toContain(
      "Nombrecorregido",
    );

    const original = await PDFDocument.create();
    original.addPage([792, 612]);
    const salidaPdf = await escribirPdf(
      new Uint8Array(await original.save()),
      [salida],
      [{ pxPorPt: 1, aPdf: (x, y) => [x, y] }],
      [],
      1,
    );
    expect((await PDFDocument.load(salidaPdf)).getPageCount()).toBe(1);
  });
});

describe("Corregir el encabezado de la hoja", () => {
  it("tapa lo escrito encima de la línea (sin borrar la línea) y nunca la firma", async () => {
    const { trazosHojaOpc } = await import("@/lib/opc/hoja");
    const t = trazosHojaOpc([], null, [
      { pagina: 0, campo: "horaFin", texto: "4:00 PM", corregir: true },
      { pagina: 0, campo: "firmaCoordinador", texto: "Otra persona", corregir: true },
      { pagina: 0, campo: "area", texto: "206001" },
    ]);
    const fin = t.find((x) => x.texto === "4:00 PM")!;
    expect(!!fin.tapar).toBe(true);
    expect(fin.tapar!.y1 < OPC.campos.horaFin.linea).toBe(true);
    expect(t.find((x) => x.texto === "Otra persona")!.tapar).toBe(undefined);
    expect(t.find((x) => x.texto === "206001")!.tapar).toBe(undefined);
  });
});

describe("Lectura del encabezado (texto de Goodnotes)", () => {
  it("une los trozos de una hora sin las lecturas repetidas", async () => {
    const { unir } = await import("@/lib/opc/hoja-navegador");
    const { parseHora } = await import("@/lib/format");
    // Trozos reales de una hoja: "8" y "8:" en el mismo sitio, luego "00" y "AM".
    const cita = unir([
      { x0: 136.1, x1: 144.9, t: "8", alto: 11.7 },
      { x0: 136.1, x1: 153.2, t: "8:", alto: 11.7 },
      { x0: 155.7, x1: 172.0, t: "00", alto: 11.4 },
      { x0: 174.6, x1: 197.9, t: "AM", alto: 11.7 },
    ]);
    expect(parseHora(cita.replace(/(\d)\s*[:.]\s*(\d)/, "$1:$2"))).toBe("08:00");
    const fin = unir([
      { x0: 607.0, x1: 615.9, t: "4", alto: 10.6 },
      { x0: 619.8, x1: 624.2, t: ":", alto: 7.7 },
      { x0: 624.2, x1: 661.5, t: "00PM", alto: 11.6 },
    ]);
    expect(parseHora(fin.replace(/(\d)\s*[:.]\s*(\d)/, "$1:$2"))).toBe("16:00");
  });
});

describe("nombre del evento leído", () => {
  it("usa el nombre del archivo cuando Goodnotes cambió letras", async () => {
    const { eventoLeido } = await import("@/lib/opc/formato");
    expect(eventoLeido("Montage vire to futuro Fest", "5a748ee8-Montaje Vive Tu Futuro Fest.pdf")).toBe("Montaje Vive Tu Futuro Fest");
    expect(eventoLeido("Concierto de Gala", "Montaje Vive Tu Futuro Fest.pdf")).toBe("Concierto de Gala");
    expect(eventoLeido("Muestra de diseño", "IMG_2041.pdf")).toBe("Muestra de diseño");
    expect(eventoLeido("", "Montaje Vive Tu Futuro Fest.pdf")).toBe("");
    expect(eventoLeido("Conversatorio", "Conversatorio (2).pdf")).toBe("Conversatorio");
  });
});
