/**
 * Plantilla de Excel para llenar a mano: las 14 columnas, una fila de ejemplo, formatos de columna
 * (fecha, hora, pesos) y listas desplegables en LABOR REALIZADA y FACULTAD/DEPENDENCIA.
 */
import { COLUMNAS, LABORES, type Dependencia, type Tarifas } from "./tipos";

export const FILAS_PLANTILLA = 500;

export async function excelPlantilla(dependencias: Dependencia[], tarifas: Tarifas): Promise<Uint8Array> {
  const { default: Excel } = await import("exceljs");
  const wb = new Excel.Workbook();
  wb.creator = "Planillas Teatro";
  const ws = wb.addWorksheet("Consolidado", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [34, 15, 54, 13, 36, 18, 14, 14, 15, 13, 17, 19, 14, 13].map((width) => ({ width }));
  ws.getRow(1).values = [...COLUMNAS];
  ws.getRow(1).height = 44;
  ws.getRow(1).eachCell((c) => {
    c.font = { name: "Arial", size: 9, bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFC8201A" } };
    c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });

  // Listas (hoja oculta): dependencias del catálogo
  const listas = wb.addWorksheet("Listas", { state: "veryHidden" });
  LABORES.forEach((l, i) => (listas.getCell(i + 1, 1).value = l));
  dependencias.forEach((d, i) => (listas.getCell(i + 1, 2).value = d.nombre));

  const dep = dependencias[0];
  const ejemplo = ws.getRow(2);
  ejemplo.values = [
    "NOMBRE DE EJEMPLO (borrar esta fila)",
    "1000000000",
    dep?.nombre ?? "Facultad de Ejemplo",
    new Date(Date.UTC(2026, 9, 17)),
    "Nombre del evento",
    "Logístico",
    (14 * 60) / 1440,
    (18 * 60) / 1440,
    4,
    tarifas.Logístico,
    { formula: "I2*J2", result: 4 * tarifas.Logístico },
    dep?.centroCostos ?? "29150006-202001",
    dep?.cuenta ?? "",
    dep?.proyecto ?? "",
  ];
  ejemplo.eachCell((c) => (c.font = { name: "Arial", size: 10, italic: true, color: { argb: "FF71717A" } }));

  for (let r = 2; r <= FILAS_PLANTILLA + 1; r++) {
    const row = ws.getRow(r);
    row.getCell(2).numFmt = "@";
    row.getCell(4).numFmt = "dd/mm/yyyy";
    row.getCell(7).numFmt = "h:mm AM/PM";
    row.getCell(8).numFmt = "h:mm AM/PM";
    row.getCell(9).numFmt = "General";
    row.getCell(10).numFmt = '"$"#,##0';
    row.getCell(11).numFmt = '"$"#,##0';
    row.getCell(12).numFmt = "@";
    row.getCell(13).numFmt = "@";
    row.getCell(14).numFmt = "@";
    row.getCell(6).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: [`Listas!$A$1:$A$${LABORES.length}`],
      showErrorMessage: true,
      errorTitle: "Labor",
      error: `Elige ${LABORES.join(", ")}.`,
    };
    if (dependencias.length)
      row.getCell(3).dataValidation = {
        type: "list",
        allowBlank: true,
        formulae: [`Listas!$B$1:$B$${dependencias.length}`],
        showErrorMessage: false,
      };
    row.getCell(4).dataValidation = { type: "date", operator: "greaterThan", allowBlank: true, formulae: [new Date(Date.UTC(2020, 0, 1))] };
  }
  return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}
