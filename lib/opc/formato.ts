/** Formatos tal como se escriben a mano en las planillas OPC y SLYA (sin dependencias pesadas). */

/** "09:00" → "9:00 am", "12:00" → "12:00 m", "17:30" → "5:30 pm". */
export function horaOpc(hhmm: string | null | undefined): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? "");
  if (!m) return "";
  const h = Number(m[1]);
  const min = m[2];
  if (h === 12 && min === "00") return "12:00 m";
  return `${h % 12 === 0 ? 12 : h % 12}:${min} ${h >= 12 ? "pm" : "am"}`;
}

/** "2026-10-17" → "17/10/2026". */
export function fechaOpc(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** 80000 → "80.000" (sin "$"). */
export function valorOpc(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "";
  return Math.round(n).toLocaleString("es-CO").replace(/,/g, ".").replace(/\s/g, ".");
}

/** 8 → "8", 2.5 → "2,5". */
export function horasOpc(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n <= 0) return "";
  return String(Math.round(n * 100) / 100).replace(".", ",");
}

export const totalValor = (filas: Array<{ valor: number | null }>) => filas.reduce((a, f) => a + (f.valor ?? 0), 0);
