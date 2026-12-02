/** Formatos tal como se escriben a mano en las planillas OPC y SLYA (sin dependencias pesadas). */

/** "09:00" → "8:00 AM", "12:00" → "12:00 PM", "17:30" → "5:30 PM" (como se escribe en las planillas). */
export function horaOpc(hhmm: string | null | undefined): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? "");
  if (!m) return "";
  const h = Number(m[1]);
  const min = m[2];
  return `${h % 12 === 0 ? 12 : h % 12}:${min} ${h >= 12 ? "PM" : "AM"}`;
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

/**
 * Fecha escrita a mano como la reconoce Goodnotes: "07/09/2026", "7-9-2026" o "0710912026" (las barras
 * suelen leerse como "1"). Devuelve "aaaa-mm-dd" o null si no es una fecha válida.
 */
export function fechaLeida(v?: string): string | null {
  if (!v) return null;
  let d: string, m: string, a: string;
  const partes = v.match(/(\d{1,2})\D+(\d{1,2})\D+(\d{4})/);
  if (partes) [, d, m, a] = partes;
  else {
    const n = v.replace(/\D/g, "");
    if (n.length === 10) [d, m, a] = [n.slice(0, 2), n.slice(3, 5), n.slice(6)];
    else if (n.length === 8)
      [d, m, a] = [n.slice(0, 2), n.slice(2, 4), n.slice(4)];
    else return null;
  }
  const dia = Number(d);
  const mes = Number(m);
  const anio = Number(a);
  if (!(
    dia >= 1 &&
    dia <= 31 &&
    mes >= 1 &&
    mes <= 12 &&
    anio >= 2020 &&
    anio <= 2100
  ))
    return null;
  return `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

