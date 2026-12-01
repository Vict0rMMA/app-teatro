import { describe, expect, it } from "vitest";
import { hojaSchema, idHoja } from "@/lib/hojas";

const base = {
  tipo: "opc",
  clave: "Montaje prueba",
  evento: "Muestra",
  fecha: "2026-10-17",
  dependencia: "Facultad de Diseño",
  centroCostos: "35010001",
  area: "",
  proyecto: "",
  cuenta: "",
  coordinador: "Coordinadora Prueba",
  personas: [{ nombre: "Lucía Ruiz Valencia", cargo: "A", llegada: "08:00", salida: "12:00", horas: 4, valor: 40000, cedula: "1000000000", telefono: "3000000000" }],
  eventos: [],
  totalHoras: 4,
  totalValor: 40000,
  cedulaCoordinador: "1000000001",
};

describe("Historial de hojas", () => {
  it("nunca guarda cédulas ni teléfonos aunque vengan en los datos", () => {
    const r = hojaSchema.parse(base);
    const texto = JSON.stringify(r);
    expect(texto.includes("1000000000")).toBe(false);
    expect(texto.includes("3000000000")).toBe(false);
    expect(texto.includes("1000000001")).toBe(false);
    expect(r.personas[0]).toEqual({ nombre: "Lucía Ruiz Valencia", cargo: "A", llegada: "08:00", salida: "12:00", horas: 4, valor: 40000 });
  });

  it("la misma hoja descargada otra vez es el mismo registro", () => {
    expect(idHoja("u1", "opc", "Montaje prueba")).toBe(idHoja("u1", "opc", "Montaje prueba"));
    expect(idHoja("u1", "opc", "Montaje prueba")).not.toBe(idHoja("u1", "slya", "Montaje prueba"));
    expect(idHoja("u1", "opc", "Montaje prueba")).not.toBe(idHoja("u2", "opc", "Montaje prueba"));
  });
});

describe("Firmas hechas en el equipo (por hoja)", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).toString("base64");

  it("solo acepta PNG reales", async () => {
    const { esPng } = await import("@/lib/hojas");
    expect(esPng(new Uint8Array(Buffer.from(png, "base64")))).toBe(true);
    expect(esPng(new Uint8Array(Buffer.from("no es una imagen")))).toBe(false);
  });

  it("guarda fila, nombre y firma de esa hoja; nunca cédula ni teléfono", () => {
    const r = hojaSchema.parse({ ...base, firmas: [{ fila: 3, nombre: "Lucía Ruiz Valencia", png, cedula: "1000000000", telefono: "3000000000" }] });
    expect(r.firmas).toEqual([{ fila: 3, nombre: "Lucía Ruiz Valencia", png }]);
    expect(JSON.stringify(r).includes("1000000000")).toBe(false);
  });

  it("rechaza una firma demasiado grande con un mensaje claro", () => {
    const r = hojaSchema.safeParse({ ...base, firmas: [{ fila: 1, nombre: "X", png: "A".repeat(220_000) }] });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toMatch(/demasiado grande/);
  });
});
