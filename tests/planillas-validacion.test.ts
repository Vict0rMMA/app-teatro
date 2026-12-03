import { describe, expect, it } from "vitest";
import { validarCamposPlanilla, type ValidacionPlanillaInput } from "@/lib/planillas-validacion";

const datosValidos: ValidacionPlanillaInput = {
  evento: "Concierto",
  fecha: "2026-12-03",
  horaCitacion: "18:00",
  horaEvento: "19:00",
  salida: "22:00",
  baseValida: true,
  aforo: "500",
  nombres: ["Ana Pérez"],
  guardarHoras: false,
  lugarId: "",
};

describe("validarCamposPlanilla", () => {
  it("marca el aforo vacío como pendiente", () => {
    expect(validarCamposPlanilla({ ...datosValidos, aforo: "" })).toMatchObject({ aforo: "Escribe el aforo." });
  });

  it("acepta cero como aforo informado", () => {
    expect(validarCamposPlanilla({ ...datosValidos, aforo: "0" })).not.toHaveProperty("aforo");
  });

  it("separa el error de horas base del error de salida", () => {
    expect(validarCamposPlanilla({ ...datosValidos, baseValida: false })).toMatchObject({
      base: "Las horas base deben estar entre 1 y 16.",
    });
    expect(validarCamposPlanilla({ ...datosValidos, baseValida: false })).not.toHaveProperty("salida");
  });
});
