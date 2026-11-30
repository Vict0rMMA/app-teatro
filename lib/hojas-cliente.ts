"use client";
import { apiFetch } from "@/lib/firebase/client";
import type { Hoja } from "./hojas";

/** Guarda la hoja en el historial al descargarla. Si falla, la descarga no se afecta. */
export function guardarEnHistorial(
  h: Partial<Hoja> & Pick<Hoja, "tipo" | "clave">,
) {
  const completa: Hoja = {
    evento: "",
    fecha: "",
    dependencia: "",
    centroCostos: "",
    area: "",
    proyecto: "",
    cuenta: "",
    coordinador: "",
    personas: [],
    eventos: [],
    totalHoras: 0,
    totalValor: 0,
    ...h,
  };
  void apiFetch("/api/hojas", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(completa),
  }).catch(() => undefined);
}
