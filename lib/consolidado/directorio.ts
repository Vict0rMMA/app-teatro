/**
 * Nombres y cédulas exactos para lo que se leyó escrito a mano (planilla OPC de Goodnotes): se buscan en
 * los otros archivos subidos (REGISTRO, Excel o consolidado), que traen el dato escrito a máquina.
 * Solo en memoria, durante el armado; no se guarda nada.
 */
import { similitud } from "../general/emparejar";
import { clave, limpiar } from "./normalizar";
import type { Fila } from "./tipos";

const PALABRAS_MINUSCULA = new Set(["de", "del", "la", "las", "los", "y"]);

/**
 * Nombre reconocido a mano → nombre presentable: separa palabras pegadas ("SaraTobonCano") y pone
 * mayúscula inicial ("laura Gil" → "Laura Gil"), sin tocar las letras de en medio.
 */
export function nombreLeido(v: string): string {
  return limpiar(v.replace(/([a-záéíóúñ])([A-ZÁÉÍÓÚÑ])/g, "$1 $2"))
    .split(" ")
    .map((w, i) => (i > 0 && PALABRAS_MINUSCULA.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

/** Cédula que no parece bien leída: muy corta o larga, o con ceros de relleno al inicio. */
export const cedulaDudosa = (c: string) => !c || c.length < 6 || c.length > 11 || /^0{2,}/.test(c);

/** Cifras distintas entre dos cédulas del mismo largo (o Infinity). */
function diferencia(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return Infinity;
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

/**
 * Corrige las filas leídas a mano con las personas de los demás archivos: si la cédula coincide (o casi)
 * o el nombre se parece mucho, se toman el nombre y la cédula de allá. Las que no aparecen se marcan.
 */
export function corregirConConocidas(leidas: Fila[], conocidas: Fila[]): { filas: Fila[]; corregidas: number } {
  const personas = new Map<string, { nombre: string; cedula: string }>();
  for (const f of conocidas) {
    const k = clave(f.nombre);
    if (!k) continue;
    const prev = personas.get(k);
    if (!prev || (!prev.cedula && f.cedula)) personas.set(k, { nombre: limpiar(f.nombre), cedula: f.cedula });
  }
  const lista = [...personas.values()];
  let corregidas = 0;
  const filas = leidas.map((f) => {
    let mejor: { p: (typeof lista)[number]; s: number } | null = null;
    for (const p of lista) {
      const s = similitud(f.nombre, p.nombre);
      const d = diferencia(f.cedula, p.cedula);
      // la cédula manda: igual o con 1–2 cifras mal leídas, y un nombre que se parezca algo
      const puntaje = d === 0 ? 2 + s : d <= 2 && s >= 0.45 ? 1.5 + s : s;
      if (!mejor || puntaje > mejor.s) mejor = { p, s: puntaje };
    }
    if (mejor && mejor.s >= 0.72) {
      const cambio = mejor.p.nombre !== f.nombre || (!!mejor.p.cedula && mejor.p.cedula !== f.cedula);
      if (cambio) corregidas++;
      const otraNota = (f.lecturaDudosa ?? "").replace(/La cédula no se leyó bien\.\s*/, "").trim();
      return { ...f, nombre: mejor.p.nombre, cedula: mejor.p.cedula || f.cedula, lecturaDudosa: otraNota || undefined, ...(cambio ? { corregida: true } : {}) };
    }
    if (!lista.length) return f;
    const nota = "No encontré a esta persona en el REGISTRO o Excel subido: revisa nombre y cédula.";
    return { ...f, lecturaDudosa: [f.lecturaDudosa, nota].filter(Boolean).join(" ") };
  });
  return { filas, corregidas };
}

/**
 * Dos lecturas de la misma hoja (Gemini y Goodnotes): para cada persona, si las cédulas no coinciden se
 * deja la primera y se marca la fila con las dos opciones. Si una lectura no trae cédula, se usa la otra.
 */
export function contrastarCedulas(filas: Fila[], otras: Fila[]): Fila[] {
  return filas.map((f) => {
    let mejor: { o: Fila; s: number } | null = null;
    for (const o of otras) {
      const s = similitud(f.nombre, o.nombre);
      if (!mejor || s > mejor.s) mejor = { o, s };
    }
    if (!mejor || mejor.s < 0.6) return f;
    const otra = mejor.o.cedula;
    if (!f.cedula && otra && !cedulaDudosa(otra)) return { ...f, cedula: otra };
    if (!otra || otra === f.cedula || cedulaDudosa(otra)) return f;
    const nota = `La cédula se lee como ${f.cedula} o ${otra}: confírmala con la planilla.`;
    return { ...f, lecturaDudosa: [f.lecturaDudosa, nota].filter(Boolean).join(" ") };
  });
}
