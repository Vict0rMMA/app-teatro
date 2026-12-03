import { readFileSync } from "node:fs";
import { join } from "node:path";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { asignarEvento, completarConCatalogo, eventosDe, eventosIncompletos, filasDeRegistro, resumen } from "@/lib/consolidado/armar";
import { excelGeneral, excelPorDependencia, excelRevisado, nombreHoja, tsv, zipPorDependencia } from "@/lib/consolidado/exportar";
import { fusionar } from "@/lib/consolidado/fusionar";
import { filasDeTabla, leerArchivoTabla, leerCsv } from "@/lib/consolidado/leer";
import { formatoCentro, hora12, huella, leerFecha, leerHora, leerNumero, mapearColumnas } from "@/lib/consolidado/normalizar";
import { excelPlantilla } from "@/lib/consolidado/plantilla";
import { COLUMNAS, TARIFAS_POR_DEFECTO, type ConfigConsolidado, type Fila } from "@/lib/consolidado/tipos";
import { aplicar, seguras, sugerirMeridiano, validar } from "@/lib/consolidado/validar";
import { parseRegistro } from "@/lib/registro";

const ctx = { tarifas: TARIFAS_POR_DEFECTO, dependencias: [] };
const NBSP = " ";

/** Fila de prueba (nombres inventados). */
function fila(p: Partial<Fila> = {}, n = 1): Fila {
  return {
    nombre: "Laura Gómez Ríos",
    cedula: "1027660476",
    dependencia: "Facultad de Diseño",
    fecha: "2026-10-17",
    evento: "Congreso de Prueba",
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
  };
}
const reglas = (filas: Fila[]) => validar(filas, ctx).map((h) => h.regla);

/** Tabla como la leería el Excel: encabezado en la fila 2 (título del mes en la 1). */
function tabla(filas: unknown[][], enc: string[] = [...COLUMNAS]) {
  return [["CONSOLIDADO OCTUBRE 2026"], enc, ...filas];
}

describe("normalizar", () => {
  it("lee las horas en todas sus formas", () => {
    expect(leerHora("8:00AM")?.hhmm).toBe("08:00");
    expect(leerHora("8:00 a.m.")?.hhmm).toBe("08:00");
    expect(leerHora("12.30PM")?.hhmm).toBe("12:30");
    expect(leerHora("11: 00 a. m.")?.hhmm).toBe("11:00");
    expect(leerHora(`4:30${NBSP}p.${NBSP}m.`)?.hhmm).toBe("16:30");
    expect(leerHora(new Date(Date.UTC(1899, 11, 30, 19, 15)))?.hhmm).toBe("19:15");
    expect(leerHora(0.75)?.hhmm).toBe("18:00");
    const m = leerHora("12:00 a.m.");
    expect(m?.hhmm).toBe("00:00");
    expect(m?.medianoche).toBe(true);
    expect(hora12("18:30")).toBe("6:30 PM");
  });

  it("lee fechas, dinero y centro de costos", () => {
    expect(leerFecha("17/10/2026")).toEqual({ iso: "2026-10-17", esTexto: true });
    expect(leerFecha(new Date(Date.UTC(2026, 9, 17)))).toEqual({ iso: "2026-10-17", esTexto: false });
    expect(leerNumero("$ 40.000")).toBe(40000);
    expect(leerNumero("40,000")).toBe(40000);
    expect(formatoCentro("29150006 - 202001")).toBe("29150006-202001");
  });

  it("mapea columnas renombradas y en otro orden", () => {
    expect(mapearColumnas(["Valor", "Facultad", "Nombre completo", "Horas", "Cédula", "Llegada", "Salida"])).toEqual([
      "total",
      "dependencia",
      "nombre",
      "horas",
      "cedula",
      "inicio",
      "final",
    ]);
  });
});

describe("motor de revisión: horas", () => {
  const caso = (inicio: string, final: string, horas: number) => {
    const t = filasDeTabla(tabla([["Ana Prueba", "1027660476", "Facultad de Diseño", "17/10/2026", "Evento", "Logístico", inicio, final, horas, 10000, horas * 10000, "29150006-202001", "72090204", "202001"]]), "x.xlsx");
    return validar(t.filas, ctx).find((h) => h.regla === "hora-final-antes");
  };

  it("8:00 AM–1:00 AM con 5 h → 1:00 PM", () => {
    expect(caso("8:00 AM", "1:00 AM", 5)?.sugerencia).toEqual({ inicio: "08:00", final: "13:00" });
  });
  it("2:00 p.m.–6:00 a.m. con 4 h → 6:00 PM", () => {
    expect(caso("2:00 p.m.", "6:00 a.m.", 4)?.sugerencia).toEqual({ inicio: "14:00", final: "18:00" });
  });
  it("8:00 p.m.–12:00 p.m. con 4 h → 8:00 AM", () => {
    expect(caso("8:00 p.m.", "12:00 p.m.", 4)?.sugerencia).toEqual({ inicio: "08:00", final: "12:00" });
  });
  it("11:00 PM–2:00 PM con 3 h → 11:00 AM", () => {
    expect(caso("11:00 PM", "2:00 PM", 3)?.sugerencia).toEqual({ inicio: "11:00", final: "14:00" });
  });
  it("lo ambiguo de AM/PM nunca es una corrección segura", () => {
    expect(caso("8:00 AM", "1:00 AM", 5)?.segura).toBe(false);
    expect(sugerirMeridiano("20:00", "02:00", 6)).toEqual({ inicio: "08:00", final: "14:00" });
  });
  it("1:00–7:00 p.m. con 3 h y $30.000: las horas no cuadran", () => {
    const f = fila({ inicio: "01:00", final: "19:00", horas: 3, total: 30_000, sinMeridiano: true });
    expect(reglas([f])).toContain("horas-no-cuadran");
    expect(reglas([f])).not.toContain("total");
  });
  it("12:00 a.m. solo como medianoche explícita (aviso)", () => {
    const f = fila({ inicio: "20:00", final: "00:00", horas: 4, medianoche: true });
    const h = validar([f], ctx);
    expect(h.find((x) => x.regla === "medianoche")?.gravedad).toBe("aviso");
    expect(h.some((x) => x.regla === "hora-final-antes")).toBe(false);
  });
  it("total ≠ horas × valor hora y valor hora ≠ tarifa", () => {
    expect(validar([fila({ total: 45_000 })], ctx).find((h) => h.regla === "total")?.sugerencia).toEqual({ total: 40_000 });
    expect(reglas([fila({ labor: "Coordinador" })])).toContain("tarifa");
  });
});

describe("motor de revisión: personas, dependencias y fechas", () => {
  it("fila duplicada", () => {
    expect(reglas([fila(), fila({}, 2)])).toContain("duplicado");
  });
  it("misma cédula en dos nombres", () => {
    expect(reglas([fila(), fila({ nombre: "Pedro Pérez Prueba", inicio: "08:00", final: "12:00" }, 2)])).toContain("cedula-varios-nombres");
  });
  it("cédula con un dígito distinto", () => {
    const h = validar([fila(), fila({ cedula: "1027660477", evento: "Otro" }, 2)], ctx).find((x) => x.regla === "cedula-un-digito");
    expect(h?.sugerencia).toEqual({ cedula: "1027660476" });
  });
  it("cédula que no corresponde al nombre (una entre muchas)", () => {
    const filas = [1, 2, 3, 4].map((n) => fila({ evento: `Evento ${n}` }, n));
    filas.push(fila({ cedula: "1037322040", evento: "Evento 5" }, 5));
    expect(validar(filas, ctx).find((h) => h.regla === "cedula-no-corresponde")?.indice).toBe(4);
  });
  it("NBSP y puntos en la cédula: corrección segura", () => {
    const t = filasDeTabla(tabla([["Ana Prueba", `1.027.660${NBSP}476`, "Facultad de Diseño", "17/10/2026", "Evento", "Logístico", "2:00 PM", "6:00 PM", 4, 10000, 40000, "29150006-202001", "72090204", "202001"]]), "x.xlsx");
    expect(t.filas[0].cedula).toBe("1027660476");
    const h = validar(t.filas, ctx).find((x) => x.regla === "cedula-formato");
    expect(h?.segura).toBe(true);
  });
  it('"Facultad de diseño" vs "Facultad de Diseño "', () => {
    const t = filasDeTabla(
      tabla([
        ["Ana Prueba", "1027660476", "Facultad de Diseño", "17/10/2026", "Evento", "Logístico", "2:00 PM", "6:00 PM", 4, 10000, 40000, "29150006-202001", "72090204", "202001"],
        ["Ana Prueba", "1027660476", "Facultad de Diseño", "18/10/2026", "Evento", "Logístico", "2:00 PM", "6:00 PM", 4, 10000, 40000, "29150006-202001", "72090204", "202001"],
        ["Beto Prueba", "1027660400", "Facultad de diseño", "17/10/2026", "Evento", "Logístico", "2:00 PM", "6:00 PM", 4, 10000, 40000, "29150006-202001", "72090204", "202001"],
        ["Caro Prueba", "1027660401", "Facultad de Diseño ", "17/10/2026", "Evento", "Logístico", "2:00 PM", "6:00 PM", 4, 10000, 40000, "29150006-202001", "72090204", "202001"],
      ]),
      "x.xlsx",
    );
    const h = validar(t.filas, ctx).filter((x) => x.regla === "dependencia-texto");
    expect(h.map((x) => x.indice)).toEqual([2, 3]);
    expect(h.every((x) => x.segura && x.sugerencia?.dependencia === "Facultad de Diseño")).toBe(true);
  });
  it("centro de costos con espacios y cuenta de 11 dígitos", () => {
    const filas = [
      fila({ centroCostos: "29150006 - 202001" }),
      fila({ nombre: "B Prueba", cedula: "1000001", cuenta: "12345678", dependencia: "D2" }, 2),
      fila({ nombre: "C Prueba", cedula: "1000002", cuenta: "1234567890", dependencia: "D3" }, 3),
      fila({ nombre: "D Prueba", cedula: "1000003", cuenta: "72090204001", dependencia: "D4" }, 4),
    ];
    const h = validar(filas, ctx);
    expect(h.find((x) => x.regla === "centro-formato")?.sugerencia).toEqual({ centroCostos: "29150006-202001" });
    expect(h.filter((x) => x.regla === "cuenta-longitud").map((x) => x.indice)).toEqual([3]);
  });
  it("una dependencia con dos centros de costos: señala la fila distinta", () => {
    const filas = [fila(), fila({ nombre: "B", cedula: "1000001" }, 2), fila({ nombre: "C", cedula: "1000002", centroCostos: "29150006-202002" }, 3)];
    expect(validar(filas, ctx).filter((h) => h.regla === "dependencia-varios").map((h) => h.indice)).toEqual([2]);
  });
  it("fecha como texto, fuera del mes y Día 2 con la fecha del Día 1", () => {
    const t = filasDeTabla(tabla([["Ana Prueba", "1027660476", "Facultad de Diseño", "17/10/2026", "Feria Día 1", "Logístico", "2:00 PM", "6:00 PM", 4, 10000, 40000, "29150006-202001", "72090204", "202001"]]), "x.xlsx");
    expect(reglas(t.filas)).toContain("fecha-texto");
    const filas = [fila({ evento: "Feria Día 1" }), fila({ evento: "Feria Día 2", inicio: "08:00", final: "12:00" }, 2), fila({ nombre: "B", cedula: "1000001" }, 3), fila({ nombre: "Z", cedula: "1000009", fecha: "2026-11-02" }, 4)];
    const r = validar(filas, ctx);
    expect(r.find((h) => h.regla === "fecha-dias")?.indice).toBe(1);
    expect(r.find((h) => h.regla === "fecha-mes")?.indice).toBe(3);
  });
  it("cruce de horarios de la misma persona: un aviso agrupado", () => {
    const filas = [fila(), fila({ evento: "Otro evento", inicio: "16:00", final: "20:00" }, 2)];
    const c = validar(filas, ctx).filter((h) => h.regla === "cruce");
    expect(c).toHaveLength(1);
    expect(c[0].gravedad).toBe("aviso");
  });
  it("labor fuera de la lista y obligatorios vacíos", () => {
    expect(reglas([fila({ labor: "Portero" })])).toContain("labor");
    expect(reglas([fila({ centroCostos: "" })])).toContain("obligatorio");
  });
  it("aplicar correcciones seguras no toca AM/PM ni cédulas", () => {
    const filas = [fila({ centroCostos: "29150006 - 202001", total: 45_000 }), fila({ nombre: "B", cedula: "1000001", inicio: "08:00", final: "01:00", horas: 5, total: 50000 }, 2)];
    const h = validar(filas, ctx);
    const out = aplicar(filas, seguras(h));
    expect(out[0].centroCostos).toBe("29150006-202001");
    expect(out[0].total).toBe(40_000);
    expect(out[0].corregida).toBe(true);
    expect(out[1].final).toBe("01:00");
  });
  it("fila suelta al final del archivo", () => {
    const r = (n: string, c: string) => [n, c, "Facultad de Diseño", "17/10/2026", "Evento", "Logístico", "2:00 PM", "6:00 PM", 4, 10000, 40000, "29150006-202001", "72090204", "202001"];
    const t = filasDeTabla(tabla([r("A", "1000001"), r("B", "1000002"), r("C", "1000003"), [], [], r("Suelta", "1000004"), ["TOTAL", "", "", "", "", "", "", "", 16, "", 160000]]), "x.xlsx");
    expect(t.filas).toHaveLength(4);
    expect(reglas(t.filas)).toContain("fuera-de-lugar");
  });
});

const tarifas = TARIFAS_POR_DEFECTO;
const muestra = (n: string) => readFileSync(join(__dirname, "..", "samples", n));

describe("armar e importar", () => {
  it("REGISTRO docx y pdf → filas con labor y tarifas", async () => {
    const docx = await parseRegistro("registro-congreso.docx", muestra("registro-congreso.docx"));
    const pdf = await parseRegistro("registro-red-de-escuelas.pdf", muestra("registro-red-de-escuelas.pdf"));
    const a = filasDeRegistro(docx, "registro-congreso.docx", tarifas);
    const b = filasDeRegistro(pdf, "registro-red-de-escuelas.pdf", tarifas);
    expect(a.length).toBeGreaterThan(0);
    expect(b.length).toBeGreaterThan(0);
    for (const f of [...a, ...b]) {
      expect(["Coordinador", "Logístico"]).toContain(f.labor);
      expect(f.valorHora).toBe(tarifas[f.labor as "Coordinador" | "Logístico"]);
      expect(f.total).toBe(Math.round((f.horas ?? 0) * (f.valorHora ?? 0)));
      expect(f.inicio).toMatch(/^\d{2}:\d{2}$/);
      expect(f.fecha).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const cargos = docx.staff.map((s) => s.cargo);
    a.forEach((f, i) => expect(f.labor).toBe(cargos[i] === "A" || !cargos[i] ? "Logístico" : "Coordinador"));
  });

  it("REGISTRO sin cargos: la coordinación se deduce por las horas y se marca", () => {
    const persona = (nombre: string, horas: number) => ({
      n: 0,
      nombre,
      cedula: "",
      telefono: "",
      ubi: "",
      llegada: null,
      salida: "22:30",
      horas,
      valor: null,
      cargo: "" as const,
      pp: "",
      desempeno: "",
      cc: "",
      observacion: "",
    });
    const reg = {
      evento: "Evento Prueba",
      fecha: "2026-10-06",
      fechaTexto: "",
      horaCitacion: "18:30",
      horaEvento: "19:00",
      staff: [persona("Ana Coordina", 6), persona("Beto Apoyo", 5), persona("Caro Uno", 4), persona("Dora Dos", 4), persona("Eva Tres", 4)],
      warnings: [],
    };
    const r = filasDeRegistro(reg, "r.docx", tarifas);
    expect(r.map((f) => [f.labor, f.valorHora, f.inicio])).toEqual([
      ["Coordinador", 11000, "16:30"],
      ["Coordinador", 11000, "17:30"],
      ["Logístico", 10000, "18:30"],
      ["Logístico", 10000, "18:30"],
      ["Logístico", 10000, "18:30"],
    ]);
    expect(r[0].lecturaDudosa).toContain("no trae el cargo");
    expect(r[2].lecturaDudosa).toBeUndefined();
  });

  it("el nombre mal leído se corrige con los apellidos de la persona guardada", async () => {
    const { corregirConConocidas } = await import("@/lib/consolidado/directorio");
    const base = [{ ...fila({ nombre: "Duvan Esteban Mora Quiroz", cedula: "1122334455" }), origen: { archivo: "Personas", fila: 0 } }];
    const r = corregirConConocidas([fila({ nombre: "Dahin Estebar Mora Quiroz", cedula: "" })], base);
    expect(r.filas[0]).toMatchObject({ nombre: "Duvan Esteban Mora Quiroz", cedula: "1122334455", corregidaCon: { fuente: "Personas" } });
  });

  it("importación mixta: paquetes, plantilla sin _meta, columnas renombradas y registros", async () => {
    const docx = filasDeRegistro(await parseRegistro("registro-congreso.docx", muestra("registro-congreso.docx")), "registro-congreso.docx", tarifas);
    const pdf = filasDeRegistro(await parseRegistro("registro-red-de-escuelas.pdf", muestra("registro-red-de-escuelas.pdf")), "registro-red-de-escuelas.pdf", tarifas);

    // paquete 1 y 2: el consolidado que exporta la app (se vuelve a leer)
    const paquete1 = await leerArchivoTabla("paquete1.xlsx", (await excelGeneral([fila(), fila({ nombre: "Beto Prueba", cedula: "1000001" }, 2)])).buffer as ArrayBuffer);
    const paquete2 = await leerArchivoTabla(
      "paquete2.xlsx",
      (await excelGeneral([fila({ dependencia: "Facultad de Derecho", evento: "Foro", centroCostos: "29150007-202002", nombre: "Caro Prueba", cedula: "1000002" })])).buffer as ArrayBuffer,
    );
    // plantilla llenada a mano (sin _meta): repite una fila del paquete 1 y trae otra hora para Beto
    const a_mano = filasDeTabla(
      [
        [...COLUMNAS],
        ["Laura Gómez Ríos", "1027660476", "Facultad de Diseño", "17/10/2026", "Congreso de Prueba", "Logístico", "2:00 PM", "6:00 PM", 4, 10000, 40000, "29150006-202001", "72090204", "202001"],
        ["Beto Prueba", "1000001", "Facultad de Diseño", "17/10/2026", "Congreso de Prueba", "Logístico", "2:00 PM", "7:00 PM", 5, 10000, 50000, "29150006-202001", "72090204", "202001"],
      ],
      "plantilla.xlsx",
    );
    // columnas renombradas, en otro orden y sin dependencia
    const renombrado = filasDeTabla(
      [
        ["Nombre completo", "Documento", "Evento", "Fecha", "Llegada", "Salida", "Horas", "Valor"],
        ["Dora Prueba", "1000003", "Taller", "20/10/2026", "8:00 AM", "12:00 PM", 4, 40000],
      ],
      "otro.xlsx",
    );
    expect(paquete1.meta).toBe(false);
    expect(huella(paquete1.filas.find((x) => x.nombre.startsWith("Laura"))!)).toBe(huella(a_mano.filas[0]));

    let f = fusionar([], paquete1.filas);
    for (const l of [paquete2.filas, a_mano.filas, renombrado.filas, docx, pdf]) f = fusionar(f.filas, l, { conflictos: f.conflictos });
    expect(f.repetidas).toBe(0); // la última fusión no repite nada; el conteo es por llamada
    const todo = fusionar(fusionar([], paquete1.filas).filas, a_mano.filas);
    expect(todo.repetidas).toBe(1); // Laura viene en el paquete y en la plantilla
    expect(todo.conflictos).toHaveLength(1); // Beto: 4 h en el paquete, 5 h en la plantilla
    expect(todo.conflictos[0].diferencias).toEqual(["horas"]);

    // datos faltantes: el renombrado y los registros no traen dependencia
    const ev = eventosDe(f.filas);
    const faltan = eventosIncompletos(ev);
    expect(faltan.map((e) => e.evento)).toEqual(expect.arrayContaining(["Taller"]));
    let filas = f.filas;
    for (const e of faltan) filas = asignarEvento(filas, e.id, { dependencia: "Bienestar", centroCostos: "29150009 - 202009", cuenta: "72090204", proyecto: "202009" });
    expect(eventosIncompletos(eventosDe(filas))).toHaveLength(0);
    expect(filas.find((x) => x.nombre === "Dora Prueba")?.centroCostos).toBe("29150009-202009");

    // por dependencia: Resumen + una hoja por dependencia (sin fila de subtotal)
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await excelPorDependencia(filas)).buffer as ArrayBuffer);
    expect(wb.worksheets[0].name).toBe("Resumen");
    const deps = resumen(filas).porDependencia.map((d) => d.dependencia);
    expect(wb.worksheets.slice(1).map((w) => w.name)).toEqual(deps.map((d) => d.slice(0, 31)));
    const hoja = wb.worksheets[1];
    expect(hoja.getRow(hoja.rowCount).getCell(1).value).not.toBe("SUBTOTAL");
    const zip = await JSZip.loadAsync(await zipPorDependencia(filas));
    expect(Object.keys(zip.files)).toHaveLength(deps.length);
  });

  it("exporta las 14 columnas en orden con formatos de fecha, hora y pesos", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await excelGeneral([fila({ nueva: true })])).buffer as ArrayBuffer);
    const ws = wb.getWorksheet("Consolidado")!;
    expect((ws.getRow(2).values as unknown[]).slice(1)).toEqual([...COLUMNAS]);
    expect(ws.getCell("D3").numFmt).toBe("dd/mm/yyyy");
    expect(ws.getCell("G3").numFmt).toBe("h:mm AM/PM");
    expect(ws.getCell("K3").numFmt).toContain("#,##0");
    expect(ws.getCell("K3").value).toBe(40000);
    expect(tsv([fila()]).split("\t")).toHaveLength(14);
    // por defecto, como el consolidado compartido: "2:00 p.m." y "$10,000"
    expect(tsv([fila()])).toContain("2:00 p.m.\t6:00 p.m.\t4\t$10,000\t$40,000");
    expect(tsv([fila()], { hora: "AM", dinero: "simple" })).toContain("2:00 PM\t6:00 PM\t4\t10000\t40000");
    // como tabla HTML, que Excel reparte en columnas
    const { tablaHtml } = await import("@/lib/consolidado/exportar");
    const html = tablaHtml([fila(), fila({ nombre: "B <Prueba>", cedula: "1000001" })]);
    expect(html.match(/<tr>/g)).toHaveLength(2);
    expect(html.match(/<td/g)).toHaveLength(28);
    expect(html).toContain("B &lt;Prueba&gt;");
    expect(html).toContain("mso-number-format");
    expect(html).toContain(`x:num="${46312}"`); // 17/10/2026 como fecha real
    expect(html).toContain("dd\\/mm\\/yyyy");
    expect(tsv([fila(), fila({ nombre: "B" })])).toContain("\r\n");
  });

  it("fusión con un consolidado existente: no duplica, conserva y marca las nuevas", () => {
    const existente = [fila(), fila({ nombre: "Beto Prueba", cedula: "1000001" }, 2)];
    const r = fusionar(existente, [fila(), fila({ nombre: "Eva Prueba", cedula: "1000005" })], { marcar: true });
    expect(r.filas).toHaveLength(3);
    expect(r.repetidas).toBe(1);
    expect(r.filas[0]).toBe(existente[0]);
    expect(r.filas[2].nueva).toBe(true);
  });

  it("dentro de un mismo archivo no une repetidas: las señala la revisión", () => {
    const r = fusionar([], [fila(), fila({}, 2)]);
    expect(r.filas).toHaveLength(2);
    expect(reglas(r.filas)).toContain("duplicado");
  });

  it("misma persona y evento con otra cédula: conflicto para elegir", () => {
    const r = fusionar([fila()], [fila({ cedula: "1027660477" })]);
    expect(r.conflictos[0].diferencias).toEqual(["cedula"]);
  });

  it("completa con el catálogo y el mapa evento→dependencia", () => {
    const cfg: ConfigConsolidado = {
      tarifas,
      dependencias: [{ nombre: "Facultad de Diseño", alias: ["Diseño"], centroCostos: "29150006-202001", cuenta: "72090204", proyecto: "202001" }],
      eventoDependencia: { "congreso de prueba": "Facultad de Diseño" },
    };
    const [f] = completarConCatalogo([fila({ dependencia: "", centroCostos: "", cuenta: "", proyecto: "" })], cfg);
    expect(f).toMatchObject({ dependencia: "Facultad de Diseño", centroCostos: "29150006-202001", cuenta: "72090204", proyecto: "202001" });
  });

  it("resumen agrupa la dependencia sin tildes ni mayúsculas", () => {
    const r = resumen([fila(), fila({ nombre: "B", cedula: "1000001", dependencia: "Facultad de diseño " })]);
    expect(r.porDependencia).toHaveLength(1);
    expect(r.porDependencia[0].dependencia).toBe("Facultad de Diseño");
  });

  it("una dependencia con dos proyectos válidos no marca error en ninguno", () => {
    const dep = { nombre: "Coordinación de Prueba Uno", alias: [], centroCostos: "23050003-206001", cuenta: "51119001", proyecto: "99999999", variantes: [{ centroCostos: "23050003-206001", cuenta: "51119001", proyecto: "80230001" }] };
    const c = { tarifas, dependencias: [dep] };
    const base = { dependencia: dep.nombre, centroCostos: "23050003-206001", cuenta: "51119001" };
    const h = validar([fila({ ...base, proyecto: "99999999" }), fila({ ...base, nombre: "B", cedula: "1000001", proyecto: "80230001" }, 2)], c);
    expect(h.filter((x) => x.regla === "dependencia-datos")).toHaveLength(0);
    // un proyecto que no es ninguno de los dos sí se marca, con la combinación más parecida
    const otra = validar([fila({ ...base, proyecto: "80230009" })], c).find((x) => x.regla === "dependencia-datos");
    expect(otra?.sugerencia).toEqual({ proyecto: "99999999" });
  });

  it("encuentra la dependencia aunque Goodnotes ponga comas o lea mal una letra", async () => {
    const { buscarDependencia } = await import("@/lib/consolidado/validar");
    const deps = [
      { nombre: "Coordinación de Prueba Uno", alias: [], centroCostos: "23050003-206001", cuenta: "51119001", proyecto: "99999999" },
      { nombre: "Facultad de Derecho", alias: [], centroCostos: "31010001-201001", cuenta: "7208020401", proyecto: "99999999" },
    ];
    expect(buscarDependencia("Coordinación de prueba, uno", deps)?.nombre).toBe(deps[0].nombre);
    expect(buscarDependencia("Coordinacion de pruebaa uno", deps)?.nombre).toBe(deps[0].nombre);
    expect(buscarDependencia("Facultad de Diseño", deps)).toBeNull();
  });

  it("nombres de hoja válidos", () => {
    const u = new Set<string>();
    expect(nombreHoja("Facultad de Ciencias Económicas y Administrativas", u)).toHaveLength(31);
    expect(nombreHoja("Comunicación: Radio / TV [UdeM]", u)).not.toMatch(/[:\\/?*[\]]/);
  });

  it("CSV con punto y coma y comillas", () => {
    expect(leerCsv('NOMBRE;CÉDULA\n"Gómez; Ana";123\n')).toEqual([["NOMBRE", "CÉDULA"], ["Gómez; Ana", "123"]]);
  });

  it("informe de revisión en el archivo corregido", async () => {
    const filas = [fila({ total: 45_000 })];
    const h = validar(filas, ctx).map((x) => ({ ...x, estado: "aplicado" as const }));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await excelRevisado(aplicar(filas, h), h)).buffer as ArrayBuffer);
    expect(wb.getWorksheet("Informe")!.getCell("A2").value).toBe("Aplicado");
  });
});

describe("planilla OPC leída (Goodnotes)", () => {
  const hoja = {
    filas: [{ conNombre: true }, { conNombre: true }, { conNombre: false }],
    nombres: ["laura Gil Arango", "Paula Toro Hernández", ""],
    celdas: [
      { cedula: "1000000123300000077", llegada: "8 :00 AM", salida: "4:00PM", horas: "8", valor: "88000" },
      { cedula: "1.000.000.555", llegada: "", salida: "", horas: "", valor: "" },
      {},
    ],
    textosEncabezado: {
      evento: "Montage ferya de prueva",
      dependencia: "Coordinación de prueba uno",
      fecha: "0710912026",
      centroCostos: "230 35000",
      proyecto: "9999999",
      horaCitacion: "8 :00 AM",
      horaFin: "4:00 PM",
      firmaCoordinador: "laura Gil Arang",
    },
  };
  it("arma una fila por persona con encabezado, horario y labor", async () => {
    const { filasDeHojaOpc, cedulaLeida, eventoDeArchivo } = await import("@/lib/consolidado/opc-hoja");
    const r = filasDeHojaOpc([hoja], "Montaje_Feria_de_Prueba_SIN_HORAS_NI_VALOR - completa (2).pdf", tarifas);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ evento: "Montaje Feria de Prueba", fecha: "2026-09-07", cedula: "1000000123", labor: "Coordinador", inicio: "08:00", final: "16:00", horas: 8, total: 88000 });
    expect(r[1]).toMatchObject({ cedula: "1000000555", labor: "Logístico", inicio: "08:00", final: "16:00", horas: 8, total: 80000 });
    // centro de costos mal leído: queda vacío para llenarlo
    expect(r[0].centroCostos).toBe("");
    expect(cedulaLeida("1000000123")).toBe("1000000123");
    expect(cedulaLeida("1 D 1511082")).toBe("101511082");
    expect(cedulaLeida("100000044631900008188")).toBe("1000000446");
    expect(eventoDeArchivo("Foro_Derecho - completa.pdf")).toBe("Foro Derecho");
  });
  it("cada persona con su horario: cruza hora, columna HORAS y valor pagado", async () => {
    const { filasDeHojaOpc, horaLeida } = await import("@/lib/consolidado/opc-hoja");
    expect(horaLeida("12 : 0OPM")?.hhmm).toBe("12:00");
    expect(horaLeida("/2:00PM")).toMatchObject({ hhmm: "12:00", dudosa: true });
    const h = {
      filas: Array.from({ length: 6 }, () => ({ conNombre: true })),
      nombres: ["Ana Uno", "Beto Dos", "Caro Tres", "Dora Cuatro", "Eva Cinco", "Fabio Seis"],
      celdas: [
        { llegada: ": 00 AM", salida: "12 : 00 PM", horas: "α", valor: "* 400" }, // 8–12, 4 h
        { llegada: "8 : 00 AM", salida: "10 : 00 Am", horas: "2", valor: "20000" }, // 2 h
        { llegada: "8 : 00 AM1", salida: ": 00Pm", horas: "5", valor: "50000" }, // sin hora de salida: 5 h → 1 PM
        { llegada: "8 : 00 AM", salida: "/1 : 00 PM", horas: "&", valor: "40000" }, // dudosa: de sus lecturas, la que cuadra con el valor (12 PM)
        { llegada: "8 : 00 AM", salida: "12 : 00 PM", horas: "θ", valor: "44000" }, // 4 h a tarifa de coordinador
        { llegada: "8 : 00 AM", salida: "4 : 00Pm", horas: "8", valor: "8 000" },
      ],
      textosEncabezado: { horaCitacion: "8:00 AM", horaFin: "4:00 PM", fecha: "07/09/2026" },
    };
    const r = filasDeHojaOpc([h], "Evento Prueba.pdf", tarifas);
    expect(r.map((f) => [f.inicio, f.final, f.horas])).toEqual([
      ["08:00", "12:00", 4],
      ["08:00", "10:00", 2],
      ["08:00", "13:00", 5],
      ["08:00", "12:00", 4],
      ["08:00", "12:00", 4],
      ["08:00", "16:00", 8],
    ]);
    expect(r[3].lecturaDudosa).toBeTruthy();
    expect(r[4].labor).toBe("Coordinador");
    expect(r[4].total).toBe(44000);
    expect(validar(r, ctx).some((x) => x.regla === "lectura-dudosa" && x.indice === 3)).toBe(true);
  });

  it("el total escrito decide las filas dudosas y avisa si no cuadra", async () => {
    const { filasDeHojaOpc } = await import("@/lib/consolidado/opc-hoja");
    const base = {
      filas: [{ conNombre: true }, { conNombre: true }],
      nombres: ["Elkin Prueba", "Camila Prueba"],
      celdas: [
        { llegada: "8:00 AM", salida: "/1:00 PM", horas: "&", valor: "40000" }, // de verdad 12 PM (4 h)
        { llegada: "8:00 AM", salida: "/2:00PM", horas: "∅", valor: "10000" }, // de verdad 12 PM (4 h)
      ],
      textosEncabezado: { horaCitacion: "8:00 AM", horaFin: "4:00 PM" },
    };
    const r = filasDeHojaOpc([{ ...base, totalEscrito: "80000" }], "x.pdf", tarifas);
    expect(r.map((f) => [f.final, f.horas])).toEqual([
      ["12:00", 4],
      ["12:00", 4],
    ]);
    const mal = filasDeHojaOpc([{ ...base, totalEscrito: "99000" }], "x.pdf", tarifas);
    expect(mal[0].lecturaDudosa).toContain("total escrito");
  });

  it("con la dependencia en el catálogo usa sus números", async () => {
    const { filasDeHojaOpc } = await import("@/lib/consolidado/opc-hoja");
    const dep = { nombre: "Coordinación de Prueba Uno", alias: [], centroCostos: "29150006-202001", cuenta: "72090204", proyecto: "99999999" };
    const [f] = filasDeHojaOpc([hoja], "x.pdf", tarifas, { dependencias: [dep] });
    expect(f).toMatchObject({ dependencia: "Coordinación de Prueba Uno", centroCostos: "29150006-202001", cuenta: "72090204", proyecto: "99999999" });
  });
});

describe("formato al copiar", () => {
  it("lo saca de una fila pegada del Excel", async () => {
    const { detectarFormato } = await import("@/lib/consolidado/formato");
    const fila = "Elkin Prueba Pérez\t1000000789\tTeatro\t11/11/2026\tFUNCION 1\tLogístico\t6:00 a.m.\t2:00 p.m.\t8\t$10,000 \t$80,000 \t29150002-202001\t51119001\t99999999";
    expect(detectarFormato(fila).formato).toEqual({ hora: "a.m.", dinero: "coma" });
    expect(detectarFormato("A\t6:00 AM\t2:00 PM\t8\t10.000\t80.000", { hora: "a.m.", dinero: "coma" }).formato).toEqual({ hora: "AM", dinero: "punto" });
  });
});

describe("nombres y cédulas de lo escrito a mano", () => {
  it("limpia el nombre reconocido", async () => {
    const { nombreLeido } = await import("@/lib/consolidado/directorio");
    expect(nombreLeido("SaraTobonCano")).toBe("Sara Tobon Cano");
    expect(nombreLeido("laura Gil Arango")).toBe("Laura Gil Arango");
    expect(nombreLeido("ana de la Cruz")).toBe("Ana de la Cruz");
  });
  it("toma nombre y cédula exactos del REGISTRO o Excel subido", async () => {
    const { corregirConConocidas } = await import("@/lib/consolidado/directorio");
    const leidas = [
      fila({ nombre: "Paula Toro Hermández", cedula: "000575" }),
      fila({ nombre: "Tomasa Mora Ceballos", cedula: "1000000446" }),
      fila({ nombre: "Elkin Ochoa Peren", cedula: "1000000789" }),
      fila({ nombre: "Persona Que No Está", cedula: "1234567" }),
    ];
    const conocidas = [
      fila({ nombre: "Paula Toro Hernández", cedula: "1000000575" }),
      fila({ nombre: "Tomás Mora Ceballos", cedula: "1000000446" }),
      fila({ nombre: "Elkin Ochoa Pérez", cedula: "1000000789" }),
    ];
    const r = corregirConConocidas(leidas, conocidas);
    expect(r.filas.map((f) => [f.nombre, f.cedula])).toEqual([
      ["Paula Toro Hernández", "1000000575"],
      ["Tomás Mora Ceballos", "1000000446"],
      ["Elkin Ochoa Pérez", "1000000789"],
      ["Persona Que No Está", "1234567"],
    ]);
    expect(r.corregidas).toBe(3);
    expect(r.filas[3].lecturaDudosa).toContain("No está en Personas");
  });
});

describe("borrador del equipo", () => {
  it("nunca lleva cédulas", async () => {
    const { sinCedula } = await import("@/lib/consolidado/normalizar");
    const f = sinCedula(fila({ cedula: "1000000001", crudo: { cedula: "1.000.000.001", fecha: "x" } }));
    expect(f.cedula).toBe("");
    expect(f.crudo?.cedula).toBeUndefined();
    expect(JSON.stringify(f)).not.toContain("1000000001");
  });
});

describe("lectura de planillas (Gemini)", () => {
  it("normaliza el JSON y arma la OPC con las mismas reglas", async () => {
    const { normalizarLectura, filasDeLectura } = await import("@/lib/consolidado/lectura");
    const l = normalizarLectura(
      "```json\n" +
        JSON.stringify({
          tipo: "opc",
          encabezado: { evento: "Feria de Prueba", dependencia: "Coordinación de Prueba Uno", fecha: "0710912026", horaCitacion: "8:00 AM", horaFin: "4:00 PM", coordinador: "Ana Prueba Uno" },
          filas: [
            { nombre: "Ana Prueba Uno", cedula: "1000000001", llegada: "8:00 AM", salida: "4:00 PM", horas: "8", valor: "88000" },
            { nombre: "Beto Prueba Dos", cedula: "1000000002", llegada: "8:00 AM", salida: "12:00 PM", horas: "4", valor: "40000" },
          ],
          total: "128000",
        }) +
        "\n```",
    )!;
    const r = filasDeLectura(l, "Feria de Prueba.pdf", tarifas);
    expect(r.map((f) => [f.nombre, f.cedula, f.labor, f.horas, f.total])).toEqual([
      ["Ana Prueba Uno", "1000000001", "Coordinador", 8, 88000],
      ["Beto Prueba Dos", "1000000002", "Logístico", 4, 40000],
    ]);
    expect(r[0].fecha).toBe("2026-09-07");
    expect(normalizarLectura("no es json")).toBeNull();
  });

  it("SLYA: una fila por evento del coordinador", async () => {
    const { filasDeLectura } = await import("@/lib/consolidado/lectura");
    const r = filasDeLectura(
      {
        tipo: "slya",
        encabezado: { dependencia: "Coordinación de Prueba Uno", proyecto: "9999999", centroCostos: "23035000", coordinador: "ana prueba uno", cedulaCoordinador: "" },
        filas: [{ evento: "Evento de prueba", fecha: "23/11/2026", llegada: "4:30 PM", salida: "11:30 PM", horas: "7", valor: "77.000" }],
      },
      "SLYA.pdf",
      tarifas,
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ nombre: "Ana Prueba Uno", labor: "Coordinador", fecha: "2026-11-23", inicio: "16:30", final: "23:30", horas: 7, total: 77000, evento: "Evento de prueba" });
    expect(r[0].lecturaDudosa).toContain("cédula del coordinador");
  });
});

describe("labor y cédulas con dos lecturas", () => {
  it("el total escrito corrige un valor mal leído que volvía coordinador a un logístico", async () => {
    const { filasDeHojaOpc } = await import("@/lib/consolidado/opc-hoja");
    const hoja = {
      filas: [{ conNombre: true }, { conNombre: true }, { conNombre: true }],
      nombres: ["Ana Prueba Uno", "Beto Prueba Dos", "Caro Prueba Tres"],
      celdas: [
        { llegada: "8:00 AM", salida: "12:00 PM", horas: "4", valor: "44000" }, // coordinadora de verdad
        { llegada: "8:00 AM", salida: "4:00 PM", horas: "8", valor: "88000" }, // dice 80.000: mal leído
        { llegada: "8:00 AM", salida: "4:00 PM", horas: "8", valor: "80000" },
      ],
      textosEncabezado: { horaCitacion: "8:00 AM", horaFin: "4:00 PM", fecha: "07/09/2026" },
      totalEscrito: "204000",
    };
    const r = filasDeHojaOpc([hoja], "x.pdf", tarifas);
    expect(r.map((f) => [f.labor, f.total])).toEqual([
      ["Coordinador", 44000],
      ["Logístico", 80000],
      ["Logístico", 80000],
    ]);
    expect(r[0].lecturaDudosa ?? "").not.toContain("total escrito");
  });

  it("reconoce a la persona guardada aunque el primer nombre o una cifra se lean mal", async () => {
    const { corregirConConocidas } = await import("@/lib/consolidado/directorio");
    const conocidas = [fila({ nombre: "Duvan Esteban Mora Quiroz", cedula: "1122334455" }), fila({ nombre: "Lina Mora Quiroz", cedula: "1000000222" })];
    const r = corregirConConocidas(
      [
        fila({ nombre: "Dobin Esteban Mora Quiroz", cedula: "112233445" }), // primer nombre y una cifra perdida
        fila({ nombre: "Duvan Estevan Mora Quiros", cedula: "" }), // sin cédula, letras cambiadas
      ],
      conocidas,
    );
    expect(r.filas.map((f) => [f.nombre, f.cedula])).toEqual([
      ["Duvan Esteban Mora Quiroz", "1122334455"],
      ["Duvan Esteban Mora Quiroz", "1122334455"],
    ]);
    // queda marcado de dónde salió y qué se había leído
    expect(r.filas[0].corregidaCon).toEqual({ fuente: "prueba.xlsx", nombre: "Dobin Esteban Mora Quiroz", cedula: "112233445" });
    // con los mismos apellidos pero otra persona (otro nombre y otra cédula) no se confunde
    const otra = corregirConConocidas([fila({ nombre: "Pedro Mora Quiroz", cedula: "1999999999" })], conocidas);
    expect(otra.filas[0].nombre).toBe("Pedro Mora Quiroz");
  });

  it("si dos lecturas dan otra cédula, la fila queda marcada con las dos", async () => {
    const { contrastarCedulas } = await import("@/lib/consolidado/directorio");
    const r = contrastarCedulas([fila({ nombre: "Ana Prueba Uno", cedula: "1000000741" }), fila({ nombre: "Beto Prueba Dos", cedula: "" })], [
      fila({ nombre: "Ana Prueba Uno", cedula: "1000000761" }),
      fila({ nombre: "Beto Prueba Dos", cedula: "1000000002" }),
    ]);
    expect(r[0].lecturaDudosa).toContain("1000000741 o 1000000761");
    expect(r[1].cedula).toBe("1000000002");
  });
});

describe("directorio de personas", () => {
  const personas = [
    { id: "a", nombre: "María Isabel Prueba Ríos", cedula: "1000001930" },
    { id: "b", nombre: "Elkin Ochoa Pérez", cedula: "1000000789" },
  ];
  it("busca exacto (sin tildes ni espacios invisibles) y por parecido alto", async () => {
    const { buscarPersona, enmascarar } = await import("@/lib/consolidado/personas");
    expect(buscarPersona(`maria isabel  prueba rios${NBSP}`, personas)?.tipo).toBe("exacta");
    expect(buscarPersona("Mana Isabel Prueba Ríos", personas)).toMatchObject({ tipo: "parecida", persona: { cedula: "1000001930" } });
    expect(buscarPersona("Otra Persona Distinta", personas)).toBeNull();
    expect(enmascarar("1000001930")).toBe("•••••1930");
  });
  it("aprender no sobrescribe: los nombres con otra cédula son conflicto", async () => {
    const { aprender } = await import("@/lib/consolidado/personas");
    const r = aprender(
      [fila({ nombre: "Elkin Ochoa Pérez", cedula: "1000000780" }), fila({ nombre: "Nueva Persona Uno", cedula: "1000000111" }), fila({ nombre: "Sin Cédula Válida", cedula: "12AB" })],
      personas,
    );
    expect(r.nuevas).toEqual([{ nombre: "Nueva Persona Uno", cedula: "1000000111" }]);
    expect(r.conflictos).toEqual([{ nombre: "Elkin Ochoa Pérez", guardada: "1000000789", nueva: "1000000780" }]);
  });
  it("autollena coincidencias exactas y la revisión ofrece la cédula guardada", async () => {
    const { autollenarExactas } = await import("@/lib/consolidado/personas");
    const filas = [fila({ nombre: "Elkin Ochoa Pérez", cedula: "" }), fila({ nombre: "Alguien Más", cedula: "" }, 2)];
    expect(autollenarExactas(filas, personas)).toEqual([{ indice: 0, nombre: "Elkin Ochoa Pérez", cedula: "1000000789" }]);
    const h = validar(filas, { ...ctx, personas });
    const g = h.find((x) => x.regla === "cedula-guardada");
    expect(g).toMatchObject({ indice: 0, gravedad: "error", segura: false, sugerencia: { cedula: "1000000789" } });
    expect(g?.problema).not.toContain("1000000789"); // enmascarada
    expect(seguras(h).some((x) => x.regla === "cedula-guardada")).toBe(false);
  });
  it("cédula distinta a la guardada: aviso para elegir; nombre parecido: sugerencia", () => {
    const h = validar([fila({ nombre: "Elkin Ochoa Pérez", cedula: "1000000780" }), fila({ nombre: "Mana Isabel Prueba Ríos", cedula: "1000001930" }, 2)], { ...ctx, personas });
    expect(h.find((x) => x.regla === "cedula-guardada")?.gravedad).toBe("aviso");
    expect(h.find((x) => x.regla === "nombre-guardado")?.sugerencia).toEqual({ nombre: "María Isabel Prueba Ríos" });
  });
});

describe("plantilla", () => {
  it("14 columnas, lista en LABOR y formatos", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      (await excelPlantilla([{ nombre: "Facultad de Diseño", alias: [], centroCostos: "29150006-202001", cuenta: "72090204", proyecto: "202001" }], tarifas)).buffer as ArrayBuffer,
    );
    const ws = wb.getWorksheet("Consolidado")!;
    expect((ws.getRow(1).values as unknown[]).slice(1)).toEqual([...COLUMNAS]);
    expect(ws.getCell("F3").dataValidation?.type).toBe("list");
    expect(ws.getCell("C3").dataValidation?.type).toBe("list");
    expect(ws.getCell("G3").numFmt).toBe("h:mm AM/PM");
    expect(ws.getCell("D3").numFmt).toBe("dd/mm/yyyy");
    // la plantilla se vuelve a leer sin perder la fila de ejemplo
    const r = await leerArchivoTabla("plantilla.xlsx", (await wb.xlsx.writeBuffer()) as ArrayBuffer);
    expect(r.filas[0].labor).toBe("Logístico");
  });
});
