import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { parseRegistroPdf } from "@/lib/registro/pdf";
import { rellenarRegistroPdf } from "@/lib/registro/relleno-pdf";

const base = { evento: "", fecha: "2026-11-05", horaCitacion: "15:30", horaEvento: "17:00", valorHora: 10000, extras: { ac: 1, c: 2 } };

describe("rellenarRegistroPdf", () => {
  it("llena solo lo vacío y devuelve un PDF válido", async () => {
    const buf = fs.readFileSync("samples/registro-vacio.pdf");
    const r = await rellenarRegistroPdf(buf, { ...base, salida: "22:00" });
    expect(r.pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(r.rellenadas).toBeGreaterThan(20);
    if (process.env.OUT) fs.writeFileSync(process.env.OUT, r.pdf);
  });

  it("no escribe nada si el registro ya viene completo", async () => {
    const buf = fs.readFileSync("samples/registro-ejemplo.pdf");
    const r = await rellenarRegistroPdf(buf, { ...base, fecha: "2026-12-01", salida: "22:00" });
    expect(r.rellenadas).toBe(0);
    expect((await parseRegistroPdf(r.pdf)).staff.length).toBeGreaterThan(0);
  });
});
