/**
 * Empareja cada fila de la hoja firmada a mano con su persona del REGISTRO (Word/PDF del coordinador).
 * El texto de la hoja sale del reconocimiento de escritura de Goodnotes y viene con errores
 * ("Mansalre Aguilan" por "Monsalve Aguilar"), así que se compara de forma aproximada, palabra por palabra.
 */
import { normalize } from "../format";

function distancia(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** 0…1: qué tan parecidas son dos palabras. */
function parecido(a: string, b: string): number {
  const m = Math.max(a.length, b.length);
  return m ? 1 - distancia(a, b) / m : 0;
}

const palabras = (s: string) =>
  normalize(s)
    .toLowerCase()
    .replace(/[^a-zñ ]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);

/**
 * 0…1: qué tan probable es que el texto escrito a mano sea esa persona. Cada palabra del nombre del
 * REGISTRO busca su mejor pareja en lo escrito; pesa más que coincida el primer nombre.
 */
export function similitud(escrito: string, registro: string): number {
  const e = palabras(escrito);
  const r = palabras(registro);
  if (!e.length || !r.length) return 0;
  const mejores = r.map((w) => Math.max(...e.map((x) => parecido(w, x))));
  const pesos = r.map((_, i) => (i === 0 ? 1.6 : 1));
  const total = mejores.reduce((a, v, i) => a + v * pesos[i], 0) / pesos.reduce((a, b) => a + b, 0);
  // El primer nombre escrito debe parecerse al primer nombre del registro: así "Lucía Ruiz Valencia"
  // no se confunde con "Valentina Henao Ruiz" aunque compartan apellidos.
  return parecido(r[0], e[0]) < 0.5 ? total * 0.7 : total;
}

/**
 * Para cada texto de la hoja, el índice de su persona en el REGISTRO (o -1). Se asignan primero las
 * parejas más seguras y cada persona del REGISTRO se usa una sola vez.
 */
export function emparejar(escritos: Array<string | null>, registro: string[], umbral = 0.62): number[] {
  const pares: Array<{ i: number; j: number; s: number }> = [];
  escritos.forEach((t, i) => {
    if (!t?.trim()) return;
    registro.forEach((r, j) => {
      const s = similitud(t, r);
      if (s >= umbral) pares.push({ i, j, s });
    });
  });
  pares.sort((a, b) => b.s - a.s);
  const out = escritos.map(() => -1);
  const usadas = new Set<number>();
  for (const p of pares) {
    if (out[p.i] !== -1 || usadas.has(p.j)) continue;
    out[p.i] = p.j;
    usadas.add(p.j);
  }
  return out;
}
