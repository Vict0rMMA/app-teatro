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


/** Nombre del evento según el nombre del archivo ("Montaje Vive Tu Futuro Fest.pdf" → "Montaje Vive Tu Futuro Fest"). */
export function eventoDelArchivo(archivo: string): string {
  return archivo
    .replace(/\.[^.]+$/, "")
    .replace(/^[0-9a-f]{8}-/i, "") // prefijo que agregan algunas apps al compartir
    .replace(/[_]+/g, " ")
    .replace(/\(\d+\)/g, " ")
    .replace(/\b(sin horas ni valor|completa|firmada|llena|opc|planilla)\b/gi, " ")
    .replace(/\s+-\s*$/, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const letras = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Parecido entre dos textos (0 a 1) por pares de letras: tolera letras cambiadas de la escritura a mano. */
function parecido(a: string, b: string): number {
  const pares = (s: string) => {
    const t = letras(s).replace(/ /g, "");
    return Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2));
  };
  const x = pares(a);
  const y = pares(b);
  if (!x.length || !y.length) return 0;
  const resto = [...y];
  let comunes = 0;
  for (const p of x) {
    const i = resto.indexOf(p);
    if (i >= 0) {
      comunes++;
      resto.splice(i, 1);
    }
  }
  return (2 * comunes) / (x.length + y.length);
}

/**
 * El nombre del evento escrito a mano lo lee Goodnotes y a veces cambia letras ("Montage vire to futuro").
 * Si el nombre del archivo dice casi lo mismo, se usa el del archivo, que está bien escrito.
 */
export function eventoLeido(leido: string, archivo: string): string {
  const deArchivo = eventoDelArchivo(archivo);
  const t = leido.trim();
  if (!t || !deArchivo || deArchivo.split(" ").length < 2) return t;
  return parecido(t, deArchivo) >= 0.55 ? deArchivo : t;
}
