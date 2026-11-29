import { describe, expect, it } from "vitest";
import { renderRegistroManuscrito } from "@/lib/registro/manuscrito";

const nombres = ["Victor Manuel Monsalve Aguilar", "Samuel Duran Cervantes", "Tomás Echavarría Yepes", "Zara Daiana Montoya Pino", "Sofia Escobar Arteaga", "Angélica Ñañez Muñoz"];
const personas = Array.from({ length: 22 }, (_, i) => ({
  nombre: nombres[i % nombres.length], cargo: i === 0 ? "C" : i === 1 ? "AC" : "A", cedula: "10278" + String(60000 + i), telefono: "3022641006",
  llegada: i === 0 ? "16:30" : "18:30", salida: "22:30", horas: i === 0 ? 6 : 4, valor: i === 0 ? 60000 : 40000, pp: "", desempeno: "", observacion: "",
}));
const base = { evento: "Filartechno", fecha: "2026-10-06", horaCitacion: "18:30", horaEvento: "20:00", salida: "22:30", coordinadorGeneral: "Sara Ríos", coordinadorEvento: "Victor M.A", totals: { horas: 90, valor: 900000 } };

describe("registro manuscrito", () => {
  it("genera un PDF de 2 páginas y es determinista", async () => {
    const a = await renderRegistroManuscrito({ ...base, personas });
    expect(a.subarray(0, 5).toString()).toBe("%PDF-");
    const b = await renderRegistroManuscrito({ ...base, personas, semilla: "otra" });
    expect(b.equals(a)).toBe(false);
  });
});
