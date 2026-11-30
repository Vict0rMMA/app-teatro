/** Nombre de la sección que se muestra en Administración ("Ahora en: …") según la ruta. */
export function seccionVisible(ruta: string): string | null {
  if (ruta === "/") return "Nueva planilla";
  if (ruta === "/planillas") return "Historial";
  if (ruta.startsWith("/planillas/")) return "Detalle de una planilla";
  const fijas: Record<string, string> = {
    "/horas": "Mis horas",
    "/cuenta-cobro": "Cuenta de cobro",
    "/general": "Planilla Teatro",
    "/opc": "Planilla OPC",
    "/personal": "Historial de hojas · Firmas",
    "/ajustes": "Ajustes",
    "/admin": "Administración",
  };
  return fijas[ruta] ?? null;
}

/** Cada cuánto la app repite el aviso mientras está abierta. */
export const PRESENCIA_CADA_MS = 2 * 60 * 1000;
