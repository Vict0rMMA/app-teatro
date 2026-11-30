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
