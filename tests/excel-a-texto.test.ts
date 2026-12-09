import { describe, expect, it } from "vitest";
import { excelATexto } from "@/lib/excel-a-texto";
import { leerConsolidadoTexto } from "@/lib/consolidado-texto";
import { validar } from "@/lib/cuenta-cobro";

// Datos ficticios: un consolidado como el del Excel real (fechas y horas como fechas de Excel, valores con formato $).
async function libroDePrueba() {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Resumen").addRow(["Hoja sin datos de personas"]);
  const ws = wb.addWorksheet("NOVIEMBRE");
  ws.addRow(["NOVIEMBRE"]);
  ws.addRow(["NOMBRE", "CÉDULA", "FACULTAD/DEPENDENCIA", "FECHA", "EVENTO", "LABOR REALIZADA", "HORA INICIO", "HORA FINAL", "HORAS TOTALES TRABAJADAS", "VALOR HORA", "TOTAL A PAGAR POR EVENTO", "CENTRO DE COSTOS", "CUENTA", "PROYECTO"]);
  const fila = (nombre: string, cedula: string, dia: number, evento: string, ini: [number, number], fin: [number, number]) => {
    const h = fin[0] + fin[1] / 60 - (ini[0] + ini[1] / 60);
    const r = ws.addRow([
      nombre, cedula, "Teatro", new Date(Date.UTC(2026, 10, dia)), evento, "Logístico",
      new Date(Date.UTC(1899, 11, 30, ini[0], ini[1])), new Date(Date.UTC(1899, 11, 30, fin[0], fin[1])),
      h, 10000, { formula: `I${ws.rowCount + 1}*J${ws.rowCount + 1}`, result: h * 10000 }, "29150002 - 202001", "51119001", "99999999",
    ]);
    r.getCell(10).numFmt = '"$"#,##0';
    r.getCell(11).numFmt = '"$"#,##0';
  };
  fila("Ana Prueba Ficticia", "1000000001", 2, "SEMANA CULTURAL", [8, 0], [12, 0]);
  fila("Otra Persona Inventada", "1000000002", 3, "Concierto", [14, 0], [18, 0]);
  fila("Ana Prueba Ficticia", "1000000001", 4, "Concierto", [16, 30], [22, 30]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("subir el Excel del consolidado", () => {
  it("lo convierte al mismo texto de copiar y pegar y se leen las filas de la persona", async () => {
    const buf = await libroDePrueba();
    const { texto, hoja, hojas } = await excelATexto(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, "Ana Prueba Ficticia");
    expect(hojas).toBe(2);
    expect(hoja).toBe("NOVIEMBRE");
    expect(texto).toContain("02/11/2026");
    expect(texto).toContain("16:30");
    const d = leerConsolidadoTexto(texto, "Ana Prueba Ficticia");
    expect(d).not.toBeNull();
    expect(d!.filas).toHaveLength(2);
    expect(d!.mes).toBe(11);
    expect(d!.filas.map((f) => [f.fecha, f.hora_inicio, f.hora_fin, f.horas, f.total])).toEqual([
      ["02/11/2026", "08:00", "12:00", 4, 40000],
      ["04/11/2026", "16:30", "22:30", 6, 60000],
    ]);
    expect(validar(d!).ok).toBe(true);
  });
});
